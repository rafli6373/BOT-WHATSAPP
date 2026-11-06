const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(PROJECT_ROOT, '.env') });

const CONFIG_PATH = path.join(PROJECT_ROOT, 'chathpt_config.json');

// Konfigurasi bawaan dari hasil tangkapan cURL DevTools
const defaultConfig = {
  sessionId: 'c8535fa1-b90e-4f44-9a96-4f20a7f5aba1',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'
};
// Penyimpanan sementara riwayat chat & daftar sumber per nomor WA
const userHistory = new Map();
const userLastSources = new Map();

function getConfig() {
  let savedConfig = {};
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      savedConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    }
  } catch (_) {
    savedConfig = {};
  }
  return {
    ...defaultConfig,
    ...savedConfig,
    cookie: process.env['cookie-chathpt']?.trim() || savedConfig.cookie
  };
}

function updateCookie(newCookie, newUserAgent = null) {
  const cfg = getConfig();
  cfg.cookie = newCookie.trim();
  if (newUserAgent) cfg.userAgent = newUserAgent.trim();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  return cfg;
}

function buildHeaders(cfg) {
  return {
    'accept': '*/*',
    'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'cookie': cfg.cookie,
    'origin': 'https://hpt.muhammadiyah.or.id',
    'priority': 'u=1, i',
    'sec-ch-ua': '"Not:A-Brand";v="8", "Chromium";v="156", "Google Chrome";v="156"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    'user-agent': cfg.userAgent
  };
}

function parseChatResponse(rawData) {
  let answer = '';
  let sources = [];

  if (typeof rawData === 'object' && rawData !== null) {
    if (rawData.type === 'text') {
      answer = rawData.delta || rawData.text || rawData.content || '';
    } else if (rawData.type !== 'citations') {
      answer = rawData.content || rawData.answer || rawData.text || rawData.message || rawData.response || '';
    }
    const rawSources = rawData.items || rawData.sources || rawData.references || rawData.citations || rawData.documents || [];
    if (Array.isArray(rawSources)) {
      sources = rawSources;
    }
  } else {
    const strData = String(rawData).trim();
    try {
      const parsed = JSON.parse(strData);
      return parseChatResponse(parsed);
    } catch (_) {
      const lines = strData.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) continue;

        if (trimmed.startsWith('data:')) {
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const obj = JSON.parse(payload);
            const token = obj.type === 'text'
              ? obj.delta || obj.text || obj.content || ''
              : obj.type && obj.type !== 'citations'
                ? ''
                : obj.token || obj.content || obj.answer || obj.delta?.content || obj.choices?.[0]?.delta?.content || '';
            if (typeof token === 'string') answer += token;

            const srcList = obj.items || obj.sources || obj.references || obj.citations || obj.data?.sources;
            if (Array.isArray(srcList)) sources.push(...srcList);
          } catch (_) {
            answer += payload;
          }
        } else if (/^\d+:/.test(trimmed)) {
          const sepIndex = trimmed.indexOf(':');
          const prefix = trimmed.slice(0, sepIndex);
          const content = trimmed.slice(sepIndex + 1);
          try {
            const parsed = JSON.parse(content);
            if (prefix === '0' && typeof parsed === 'string') {
              answer += parsed;
            } else if (Array.isArray(parsed)) {
              sources.push(...parsed);
            } else if (parsed && typeof parsed === 'object' && parsed.sources) {
              sources.push(...parsed.sources);
            }
          } catch (_) {}
        }
      }

      if (!answer && strData && !strData.includes('data:')) answer = strData;

      // Ekstrak tautan /wiki/sources/ yang ada di dalam respons
      const rawSlugRegex = /\/wiki\/sources\/([a-z0-9/_-]+)/gi;
      let match;
      while ((match = rawSlugRegex.exec(strData)) !== null) {
        sources.push({ slug: match[1] });
      }
    }
  }

  // Normalisasi dan hapus duplikat sumber
  const uniqueSources = [];
  const seen = new Set();

  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    const slug = s.slug || (s.url ? s.url.split('/wiki/sources/')[1]?.split(/[?#]/)[0] : null);
    const title =
      s.title ||
      s.name ||
      s.judul ||
      (slug ? slug.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Sumber Rujukan');
    const key = slug || title;

    if (!seen.has(key)) {
      seen.add(key);
      uniqueSources.push({
        number: uniqueSources.length + 1,
        title,
        slug,
        url: slug ? `https://hpt.muhammadiyah.or.id/wiki/sources/${slug}` : (s.url || '-')
      });
    }
  }

  return { answer: answer.trim(), sources: uniqueSources };
}

function splitAnswerForWhatsApp(answer) {
  const text = String(answer || '').trim();
  const supportingHeading = /^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:CATATAN|KESIMPULAN)(?:\*\*)?[ \t]*:?[^\r\n]*$/gim;
  const match = supportingHeading.exec(text);

  if (!match || match.index === 0) {
    return { answer: text, supportingInfo: '' };
  }

  return {
    answer: text.slice(0, match.index).trim(),
    supportingInfo: text.slice(match.index).trim()
  };
}

async function askChatHPT(jid, prompt) {
  const cfg = getConfig();
  if (!cfg.cookie) {
    throw new Error('ChatHPT cookie tidak ditemukan. Atur environment variable cookie-chathpt.');
  }

  const history = userHistory.get(jid) || [];
  const formattedPrompt = `${prompt}\n\nSusun respons dalam dua bagian: tulis jawaban lengkap terlebih dahulu, lalu bagian CATATAN bila diperlukan dan bagian KESIMPULAN dengan judul tersebut pada baris tersendiri. Jangan menambahkan daftar sumber sendiri; sumber akan ditampilkan terpisah dari rujukan layanan.`;
  const messages = [...history, { role: 'user', content: formattedPrompt }];

  const response = await axios.post(
    'https://hpt.muhammadiyah.or.id/api/chat',
    {
      sessionId: cfg.sessionId,
      messages,
      turnstileToken: null
    },
    {
      headers: {
        ...buildHeaders(cfg),
        'content-type': 'application/json',
        'referer': `https://hpt.muhammadiyah.or.id/chat/${cfg.sessionId}`
      },
      responseType: 'text',
      timeout: 60000
    }
  );

  const result = parseChatResponse(response.data);
  if (!result.answer) {
    throw new Error('ChatHPT tidak mengembalikan jawaban yang dapat dibaca.');
  }

  // Simpan maks 6 pesan terakhir per user agar konteks terjaga
  if (result.answer) {
    const updatedHistory = [...messages, { role: 'assistant', content: result.answer }].slice(-6);
    userHistory.set(jid, updatedHistory);
  }

  if (result.sources.length > 0) {
    userLastSources.set(jid, result.sources);
  } else {
    userLastSources.delete(jid);
  }

  return result;
}

async function scrapeSourceDetail(slugOrNumber, jid = null) {
  let slug = String(slugOrNumber).trim();

  // Jika user mengetik nomor urut (misal: .hptsumber 1), ambil dari daftar sumber terakhirnya
  if (/^\d+$/.test(slug) && jid && userLastSources.has(jid)) {
    const idx = parseInt(slug, 10) - 1;
    const savedSources = userLastSources.get(jid);
    if (savedSources[idx] && savedSources[idx].slug) {
      slug = savedSources[idx].slug;
    } else {
      throw new Error(`Sumber nomor ${slug} tidak ditemukan pada pencarian terakhir Anda.`);
    }
  }

  // Bersihkan jika user mengirim URL lengkap
  if (slug.includes('/wiki/sources/')) {
    slug = slug.split('/wiki/sources/')[1].split('?')[0].trim();
  }

  const cfg = getConfig();
  const url = `https://hpt.muhammadiyah.or.id/wiki/sources/${slug}`;

  const { data: html } = await axios.get(url, {
    headers: {
      ...buildHeaders(cfg),
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    },
    timeout: 20000
  });

  const $ = cheerio.load(html);
  $('script, style, nav, footer, header').remove();

  const title = $('h1').first().text().trim() || $('title').text().trim() || slug;
  const content = ($('main').text() || $('article').text() || $('body').text())
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, slug, url, content };
}

function resetUserSession(jid) {
  userHistory.delete(jid);
  userLastSources.delete(jid);
}

module.exports = {
  askChatHPT,
  splitAnswerForWhatsApp,
  scrapeSourceDetail,
  updateCookie,
  resetUserSession
};