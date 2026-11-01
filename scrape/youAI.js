// scrape/youAI.js
// Handler for You.com Research API (https://api.you.com/v1/research)
// Supports deep research, multi-source citations, and API key rotation via Railway Vault.

const fetch = global.fetch || require('node-fetch');

/**
 * Mengambil daftar API key You.com dari Railway Vault / environment variable.
 * Mendukung format:
 * - Single string: YOU_API_KEY
 * - JSON array: ["key1", "key2"] (YOU_API_KEYS)
 * - Comma-separated: key1,key2
 *
 * @returns {string[]}
 */
function getYouApiKeys() {
  const envVal = process.env.YOU_API_KEY || process.env.YOU_API_KEYS || process.env.YDC_API_KEY || process.env.YDC_API_KEYS;
  if (!envVal) return [];

  if (typeof envVal === 'string') {
    const trimmed = envVal.trim();
    let parsed = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      if (trimmed.includes('\\"')) {
        try {
          parsed = JSON.parse(trimmed.replace(/\\"/g, '"'));
        } catch {}
      }
    }

    if (Array.isArray(parsed)) {
      const list = parsed.map(k => String(k).trim()).filter(Boolean);
      if (list.length > 0) return list;
    } else if (typeof parsed === 'string') {
      try {
        const inner = JSON.parse(parsed);
        if (Array.isArray(inner)) {
          const list = inner.map(k => String(k).trim()).filter(Boolean);
          if (list.length > 0) return list;
        }
      } catch {}
    }

    const cleaned = trimmed
      .replace(/^[\[\s]+|[\]\s]+$/g, '')
      .split(/[\r\n,]+/)
      .map(k => k.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, '').trim())
      .filter(Boolean);

    if (cleaned.length > 0) return cleaned;
  } else if (Array.isArray(envVal)) {
    const list = envVal.map(k => String(k).trim()).filter(Boolean);
    if (list.length > 0) return list;
  }

  return [];
}

/**
 * Mengacak urutan array (Fisher-Yates shuffle) untuk rotasi failover.
 * @param {Array} array
 * @returns {Array}
 */
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Memformat response JSON dari You.com Research API agar rapi saat dikirim ke WhatsApp.
 * @param {object} data
 * @returns {string}
 */
function formatYouResponse(data) {
  if (!data) return 'Tidak ada respon yang diterima dari You.com AI.';

  let outputText = '';
  const content = data.output?.content || data.content || data.answer || data.result;

  if (typeof content === 'string') {
    outputText = content.trim();
  } else if (typeof content === 'object' && content !== null) {
    // Jika output berupa object (misal karena custom output_schema)
    outputText = Object.entries(content)
      .map(([k, v]) => `• *${k}:* ${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join('\n');
  } else {
    outputText = JSON.stringify(data, null, 2);
  }

  // Tambahkan daftar sumber referensi (sources) jika ada
  const sources = data.output?.sources || data.sources;
  if (Array.isArray(sources) && sources.length > 0) {
    const sourceList = sources
      .filter(s => s && s.url)
      .slice(0, 5)
      .map((s, idx) => {
        const title = s.title ? `*${s.title.trim()}*\n   ` : '';
        return `${idx + 1}. ${title}🔗 ${s.url}`;
      })
      .join('\n\n');

    if (sourceList) {
      outputText += `\n\n─────────────────\n📚 *Sumber Referensi:*\n${sourceList}`;
    }
  }

  return outputText;
}

/**
 * Memanggil REST API You.com Research (https://api.you.com/v1/research)
 *
 * @param {string} query - Pertanyaan / topik riset pengguna
 * @param {object} [options] - Pengaturan opsional (research_effort, country, output_schema)
 * @returns {Promise<string>}
 */
async function youResearch(query, options = {}) {
  let keys = getYouApiKeys();
  if (keys.length === 0 && global._loadSecretsFromVault) {
    console.log('[YouAI] Kunci belum termuat di memori, mengambil data rahasia dari Railway Vault...');
    await global._loadSecretsFromVault().catch(() => {});
    keys = getYouApiKeys();
  }

  if (keys.length === 0) {
    throw new Error('API Key You.com belum dikonfigurasi. Silakan tambahkan variabel YOU_API_KEY di .env atau Vault.');
  }

  const randomizedKeys = shuffleArray(keys);
  let lastError = null;

  for (const apiKey of randomizedKeys) {
    const url = 'https://api.you.com/v1/research';
    const payload = {
      input: `${query}\n`,
      research_effort: options.research_effort || process.env.YOU_RESEARCH_EFFORT || 'deep',
      source_control: {
        country: options.country || 'ID'
      }
    };

    // Tambahkan custom schema jika ada
    if (options.output_schema) {
      payload.output_schema = options.output_schema;
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        return formatYouResponse(data);
      }

      const errText = await response.text();
      lastError = new Error(`You.com API [${response.status}]: ${errText}`);

      // Jika error autentikasi atau rate limit, rotasi ke key berikutnya
      if ([401, 403, 429].includes(response.status)) {
        console.warn(`[YouAI] Key error (${response.status}), mencoba key berikutnya...`);
        continue;
      }
    } catch (err) {
      lastError = err;
      console.warn(`[YouAI] Fetch error: ${err.message}, mencoba key berikutnya...`);
      continue;
    }
  }

  throw lastError || new Error('Gagal memanggil API You.com dengan semua API Key yang tersedia.');
}

/**
 * Handler utama untuk fitur case youai di Furina.js
 *
 * @param {...any} args
 * @returns {Promise<string>}
 */
async function handleYou(...args) {
  let query = '';
  let Furina = null;
  let m = null;

  if (typeof args[0] === 'string') {
    query = args[0];
    Furina = args[1];
    m = args[2];
  } else {
    Furina = args[0];
    m = args[1];
    query = args[2];
  }

  const result = await youResearch(query);

  if (Furina && m && m.chat) {
    if (typeof replyFurina === 'function') {
      await replyFurina(result);
    } else {
      await Furina.sendMessage(m.chat, { text: result }, { quoted: m });
    }
  }

  return result;
}

module.exports = {
  handleYou,
  youResearch,
  getYouApiKeys
};
