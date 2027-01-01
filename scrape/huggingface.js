const { editImageWithMagicEraser } = require('./autoImg2Img');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHUTES_API_URL = 'https://llm.chutes.ai/v1/chat/completions';
const VENICE_API_URL = 'https://api.venice.ai/api/v1/chat/completions';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

const CHUTES_DEFAULT_MODELS = [
    'dealignai/DeepSeek-V4.1-Flash-1214-UNCENSORED-TEE',
    'dealignai/GLM-5.3-Flash-UNCENSORED-TEE',
    'orcarouter/Qwen3.8-27B-Uncensored-TEE',
    'deepseek-ai/DeepSeek-V4.1-Flash-1214-TEE',
    'zai-org/GLM-5.4-TEE'
];

const VENICE_DEFAULT_MODELS = [
    'venice-uncensored-1-2',
    'olafangensan-glm-4.7-flash-heretic',
    'z-ai-glm-5-3-flash',
    'qwen-4-35b-a3b'
];

const OPENROUTER_DEFAULT_MODELS = [
    'z-ai/glm-5.3:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'prime-intellect/intellect-4:free',
    'google/gemma-4-31b-it:free',
    'openrouter/free'
];

const CHUTES_MODEL_ALIASES = {
    deepseek: 'dealignai/DeepSeek-V4.1-Flash-1214-UNCENSORED-TEE',
    ds: 'dealignai/DeepSeek-V4.1-Flash-1214-UNCENSORED-TEE',
    glm: 'dealignai/GLM-5.3-Flash-UNCENSORED-TEE',
    qwen: 'orcarouter/Qwen3.8-27B-Uncensored-TEE'
};

const HF_IMAGE_SIZES = {
    '1:1': { width: 1024, height: 1024, label: '1:1 (1024x1024)' },
    'square': { width: 1024, height: 1024, label: '1:1 (1024x1024)' },
    'kotak': { width: 1024, height: 1024, label: '1:1 (1024x1024)' },
    '16:9': { width: 1280, height: 768, label: '16:9 (1280x768)' },
    'landscape': { width: 1280, height: 768, label: '16:9 (1280x768)' },
    'horizontal': { width: 1280, height: 768, label: '16:9 (1280x768)' },
    '9:16': { width: 768, height: 1280, label: '9:16 (768x1280)' },
    'portrait': { width: 768, height: 1280, label: '9:16 (768x1280)' },
    'vertical': { width: 768, height: 1280, label: '9:16 (768x1280)' },
    '4:3': { width: 1152, height: 896, label: '4:3 (1152x896)' },
    '3:4': { width: 896, height: 1152, label: '3:4 (896x1152)' }
};

function parseTokensValue(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
        return raw.map(v => String(v || '').trim()).filter(v => v.length >= 10);
    }
    const str = String(raw).trim();
    if (!str || str === '-' || str === '[' || str === '[]') return [];
    if (str.startsWith('[')) {
        try {
            const parsed = JSON.parse(str.includes('\\"') ? str.replace(/\\"/g, '"') : str);
            if (Array.isArray(parsed)) {
                return parsed.map(v => String(v || '').trim()).filter(v => v.length >= 10);
            }
        } catch {
            return str.replace(/^\[|\]$/g, '')
                .split(/[\r\n,]+/)
                .map(v => v.replace(/^["'`\s]+|["'`\s]+$/g, '').trim())
                .filter(v => v.length >= 10);
        }
        return [];
    }
    return str
        .split(/[\r\n,]+/)
        .map(v => v.replace(/^["'`\s]+|["'`\s]+$/g, '').trim())
        .filter(v => v.length >= 10);
}

function getHfTokens() {
    const candidates = [
        process.env.HF_TOKENS,
        process.env.HF_TOKEN,
        process.env.HUGGINGFACE_TOKEN,
        process.env.HF_API_KEY
    ];
    for (const [k, v] of Object.entries(process.env)) {
        if (/^HF_TOKEN_\d+$/i.test(k) && v) candidates.push(v);
    }
    return [...new Set(candidates.flatMap(parseTokensValue))];
}

function shuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

function parseHfImagePrompt(rawInput) {
    const trimmed = String(rawInput || '').trim();
    const def = { prompt: trimmed, ...HF_IMAGE_SIZES['1:1'], explicit: false };
    if (!trimmed) return def;

    const tok = '(1:1|16:9|9:16|4:3|3:4|square|kotak|landscape|horizontal|portrait|vertical)';
    const onlyRatio = trimmed.match(new RegExp(`^(?:--?ar\\s+|ukuran\\s+|rasio\\s+)?${tok}$`, 'i'));
    if (onlyRatio) {
        return { prompt: '', ...HF_IMAGE_SIZES[onlyRatio[1].toLowerCase()], explicit: true };
    }
    const leading = trimmed.match(new RegExp(`^(?:--?ar\\s+|ukuran\\s+|rasio\\s+)?${tok}(?:\\s*[:|\\-,]\\s*|\\s+)(.+)$`, 'is'));
    if (leading) {
        return { prompt: leading[2].trim(), ...HF_IMAGE_SIZES[leading[1].toLowerCase()], explicit: true };
    }
    const trailingPipe = trimmed.match(new RegExp(`^(.+?)\\s*\\|\\s*(?:ukuran\\s+|rasio\\s+)?${tok}\\s*$`, 'is'));
    if (trailingPipe) {
        return { prompt: trailingPipe[1].trim(), ...HF_IMAGE_SIZES[trailingPipe[2].toLowerCase()], explicit: true };
    }
    return def;
}

async function translateToEnglish(text) {
    const clean = String(text || '').trim();
    if (!clean) return clean;
    try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(clean)}`;
        const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8000) });
        if (!res.ok) return clean;
        const data = await res.json();
        const translated = Array.isArray(data?.[0])
            ? data[0].map((s) => (Array.isArray(s) ? s[0] : '')).join('').trim()
            : '';
        return translated || clean;
    } catch {
        return clean;
    }
}

async function callGradioTextToImage({ baseUrl, data, token = '', timeoutMs = 100000 }) {
    const headers = {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
    };

    const callRes = await fetch(`${baseUrl}/gradio_api/call/infer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ data }),
        signal: AbortSignal.timeout(25000)
    });
    if (!callRes.ok) throw new Error(`HTTP ${callRes.status}`);
    const callJson = await callRes.json();
    const eventId = callJson?.event_id;
    if (!eventId) throw new Error('event_id tidak ditemukan.');

    const sseRes = await fetch(`${baseUrl}/gradio_api/call/infer/${eventId}`, {
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/event-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!sseRes.ok) throw new Error(`SSE HTTP ${sseRes.status}`);
    const sseText = await sseRes.text();

    let currentEvent = '';
    let errDetail = '';
    for (const line of sseText.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
            continue;
        }
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (currentEvent === 'error') {
            errDetail = payload && payload !== 'null' ? payload : 'Kuota ZeroGPU sementara penuh.';
            break;
        }
        if (currentEvent === 'complete') {
            const parsed = JSON.parse(payload);
            const first = Array.isArray(parsed) ? parsed[0] : parsed;
            const imgObj = Array.isArray(first) ? (first[0]?.image || first[0]) : first;
            const outUrl = imgObj?.url || (imgObj?.path ? `${baseUrl}/gradio_api/file=${imgObj.path}` : null);
            if (!outUrl) throw new Error('URL gambar tidak ditemukan.');

            const imgRes = await fetch(outUrl, {
                headers: { 'User-Agent': USER_AGENT, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                signal: AbortSignal.timeout(30000)
            });
            if (!imgRes.ok) throw new Error(`Download gagal (HTTP ${imgRes.status}).`);
            const rawBuf = Buffer.from(await imgRes.arrayBuffer());
            if (rawBuf.length < 1000) throw new Error('Gambar hasil terlalu kecil.');

            let finalBuf = rawBuf;
            try {
                const sharp = require('sharp');
                finalBuf = await sharp(rawBuf).jpeg({ quality: 92 }).toBuffer();
            } catch {}
            return { buffer: finalBuf, url: outUrl };
        }
    }
    throw new Error(errDetail || 'Space tidak mengembalikan gambar.');
}

async function hfGenerateImage(rawPrompt) {
    const parsed = parseHfImagePrompt(rawPrompt);
    if (!parsed.prompt) {
        throw new Error('Prompt gambar kosong.');
    }

    const englishPrompt = await translateToEnglish(parsed.prompt);
    const tokens = shuffle(getHfTokens());
    const tokenList = tokens.length ? tokens : [''];

    const spaces = [
        {
            name: 'FLUX.1-schnell',
            baseUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
            data: [englishPrompt, 0, true, parsed.width, parsed.height, 4]
        },
        {
            name: 'FLUX.1-dev',
            baseUrl: 'https://black-forest-labs-flux-1-dev.hf.space',
            data: [englishPrompt, 0, true, parsed.width, parsed.height, 3.5, 24]
        }
    ];

    const errors = [];
    for (const space of spaces) {
        for (const token of tokenList) {
            try {
                const res = await callGradioTextToImage({ baseUrl: space.baseUrl, data: space.data, token });
                return {
                    ok: true,
                    buffer: res.buffer,
                    model: space.name,
                    ratioLabel: parsed.label,
                    prompt: parsed.prompt,
                    translatedPrompt: englishPrompt
                };
            } catch (err) {
                errors.push(`${space.name}: ${err?.message || err}`);
            }
        }
    }

    throw new Error(`Gagal membuat gambar HuggingFace (${errors.slice(0, 3).join(' | ')}).`);
}

async function hfEditImage(imageBuffer, prompt) {
    return await editImageWithMagicEraser(imageBuffer, prompt);
}

async function braveSearchSnippets(query, count = 5) {
    const apiKey = (process.env.APIKEY_BRAVE || process.env.BRAVE_API_KEY || '').trim();
    if (!apiKey) return [];

    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`;
    try {
        const res = await fetch(url, {
            headers: {
                Accept: 'application/json',
                'Accept-Encoding': 'gzip',
                'X-Subscription-Token': apiKey
            },
            signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) return [];
        const data = await res.json();
        return (data?.web?.results || []).map((item) => ({
            title: String(item.title || '').replace(/<[^>]+>/g, '').trim(),
            url: String(item.url || '').trim(),
            snippet: String(item.description || item.extra_snippets?.[0] || '').replace(/<[^>]+>/g, '').trim()
        })).filter((x) => x.url && x.title);
    } catch {
        return [];
    }
}

async function gatherDeepResearchSources(topic) {
    const cleanTopic = String(topic || '').trim();
    const queries = [
        cleanTopic,
        `${cleanTopic} analisis lengkap fakta terbaru`,
        `${cleanTopic} penjelasan detail perbandingan`
    ];

    const batches = await Promise.all(queries.map((q) => braveSearchSnippets(q, 5)));
    const seen = new Set();
    const sources = [];
    for (const batch of batches) {
        for (const item of batch) {
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            sources.push(item);
            if (sources.length >= 10) break;
        }
        if (sources.length >= 10) break;
    }
    return sources;
}

function stripThinkBlocks(text) {
    return String(text || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim();
}

function getChutesApiKeys() {
    const candidates = [
        process.env.CHUTES_API_KEYS,
        process.env.CHUTES_API_KEY,
        process.env['CHUTES_API-KEY'],
        process.env.CHUTES_KEY,
        process.env.CHUTES_TOKEN
    ];
    for (const [k, v] of Object.entries(process.env)) {
        if (/^CHUTES_(?:API_)?KEY_\d+$/i.test(k) && v) candidates.push(v);
    }
    return [...new Set(candidates.flatMap(parseTokensValue))];
}

function getVeniceApiKeys() {
    const candidates = [
        process.env.VENICE_API_KEYS,
        process.env.VENICE_API_KEY,
        process.env['VENICE_API-KEY'],
        process.env.VENICE_KEY,
        process.env.VENICE_TOKEN
    ];
    for (const [k, v] of Object.entries(process.env)) {
        if (/^VENICE_(?:API_)?KEY_\d+$/i.test(k) && v) candidates.push(v);
    }
    return [...new Set(candidates.flatMap(parseTokensValue))];
}

function getOpenRouterApiKeys() {
    const candidates = [
        process.env.OPENROUTER_API_KEYS,
        process.env.OPENROUTER_API_KEY,
        process.env['OPENROUTER_API-KEY'],
        process.env.OPENROUTER_KEY
    ];
    for (const [k, v] of Object.entries(process.env)) {
        if (/^OPENROUTER_(?:API_)?KEY_\d+$/i.test(k) && v) candidates.push(v);
    }
    return [...new Set(candidates.flatMap(parseTokensValue))];
}

async function synthesizeViaOpenAICompat({ url, apiKey, models, systemPrompt, userPrompt, extraHeaders = {} }) {
    let lastErr = null;
    for (const model of models) {
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                    'User-Agent': USER_AGENT,
                    ...extraHeaders
                },
                body: JSON.stringify({
                    model,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userPrompt }
                    ],
                    temperature: 0.5,
                    max_tokens: 2048
                }),
                signal: AbortSignal.timeout(45000)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const errMsg = data?.error?.message || data?.message || `HTTP ${res.status}`;
                lastErr = new Error(`${model}: ${errMsg}`);
                if ([401, 402, 429].includes(res.status)) break;
                continue;
            }
            const answer = stripThinkBlocks(data?.choices?.[0]?.message?.content || '');
            if (answer) return { answer, model: data?.model || model };
            lastErr = new Error(`${model}: respons kosong`);
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr || new Error('Endpoint gagal merespons.');
}

async function hfDeepResearch(topic) {
    let cleanTopic = String(topic || '').trim();
    if (!cleanTopic) throw new Error('Topik riset tidak boleh kosong.');

    let preferredProvider = null;
    let preferredChutesModel = null;
    const flagMatch = cleanTopic.match(/^-(venice|chutes|openrouter|or|deepseek|ds|glm|qwen)\s+([\s\S]+)$/i);
    if (flagMatch) {
        const flag = flagMatch[1].toLowerCase();
        if (flag === 'venice') {
            preferredProvider = 'venice';
        } else if (flag === 'openrouter' || flag === 'or') {
            preferredProvider = 'openrouter';
        } else if (flag === 'chutes') {
            preferredProvider = 'chutes';
        } else {
            preferredProvider = 'chutes';
            preferredChutesModel = CHUTES_MODEL_ALIASES[flag] || null;
        }
        cleanTopic = flagMatch[2].trim();
    }

    const chutesKeys = shuffle(getChutesApiKeys());
    const veniceKeys = shuffle(getVeniceApiKeys());
    const openRouterKeys = shuffle(getOpenRouterApiKeys());
    if (!chutesKeys.length && !veniceKeys.length && !openRouterKeys.length) {
        throw new Error(
            'Belum ada API key Chutes, Venice, atau OpenRouter di `.env`.\n' +
            'Isi minimal salah satu di `.env`:\n' +
            '• `CHUTES_API_KEY=cpk_...`\n' +
            '• `VENICE_API_KEY=...`\n' +
            '• `OPENROUTER_API_KEY=sk-or-...`'
        );
    }

    const sources = await gatherDeepResearchSources(cleanTopic);
    const contextBlock = sources.length
        ? sources.map((s, i) => `[${i + 1}] ${s.title}\nURL: ${s.url}\nRingkasan: ${s.snippet}`).join('\n\n')
        : 'Tidak ada hasil pencarian web tambahan; gunakan pengetahuan mendalam yang akurat.';

    const customChutesModel = (process.env.CHUTES_MODEL || '').trim();
    const chutesModels = [...new Set([preferredChutesModel, customChutesModel, ...CHUTES_DEFAULT_MODELS].filter(Boolean))];

    const customVeniceModel = (process.env.VENICE_MODEL || '').trim();
    const veniceModels = [...new Set([customVeniceModel, ...VENICE_DEFAULT_MODELS].filter(Boolean))];

    const customOrModel = (process.env.OPENROUTER_MODEL || '').trim();
    const openRouterModels = [...new Set([customOrModel, ...OPENROUTER_DEFAULT_MODELS].filter(Boolean))];

    const systemPrompt =
        'Kamu adalah asisten Deep Research profesional. ' +
        'Berikan analisis yang mendalam, objektif, jujur, lugas, dan langsung pada inti tanpa bertele-tele. ' +
        'Susun jawaban dalam bahasa Indonesia yang rapi dengan format WhatsApp (*tebal*, poin-poin):\n' +
        '1. *Ringkasan Utama*\n' +
        '2. *Analisis Mendalam & Fakta Kunci*\n' +
        '3. *Kesimpulan / Rekomendasi*\n' +
        'Rujuk nomor sumber [1], [2], dst. jika menggunakan data dari konteks web.';

    const userPrompt =
        `Topik Deep Research:\n${cleanTopic}\n\n` +
        `Data Referensi Web Real-Time (${sources.length} sumber):\n${contextBlock}`;

    const errors = [];

    const tryChutes = async () => {
        for (const cKey of chutesKeys) {
            try {
                const res = await synthesizeViaOpenAICompat({
                    url: CHUTES_API_URL,
                    apiKey: cKey,
                    models: chutesModels,
                    systemPrompt,
                    userPrompt
                });
                return { ok: true, model: `${res.model} (Chutes)`, answer: res.answer, sources };
            } catch (err) {
                errors.push(`Chutes: ${err?.message || err}`);
            }
        }
        return null;
    };

    const tryVenice = async () => {
        for (const vKey of veniceKeys) {
            try {
                const res = await synthesizeViaOpenAICompat({
                    url: VENICE_API_URL,
                    apiKey: vKey,
                    models: veniceModels,
                    systemPrompt,
                    userPrompt
                });
                return { ok: true, model: `${res.model} (Venice)`, answer: res.answer, sources };
            } catch (err) {
                errors.push(`Venice: ${err?.message || err}`);
            }
        }
        return null;
    };

    const tryOpenRouter = async () => {
        for (const orKey of openRouterKeys) {
            try {
                const res = await synthesizeViaOpenAICompat({
                    url: OPENROUTER_API_URL,
                    apiKey: orKey,
                    models: openRouterModels,
                    systemPrompt,
                    userPrompt,
                    extraHeaders: {
                        'HTTP-Referer': 'https://github.com/rafli6373/BOT-WHATSAPP',
                        'X-Title': 'Paymira-MD'
                    }
                });
                return { ok: true, model: `${res.model} (OpenRouter)`, answer: res.answer, sources };
            } catch (err) {
                errors.push(`OpenRouter: ${err?.message || err}`);
            }
        }
        return null;
    };

    let order = [tryChutes, tryVenice, tryOpenRouter];
    if (preferredProvider === 'venice') order = [tryVenice, tryChutes, tryOpenRouter];
    else if (preferredProvider === 'openrouter') order = [tryOpenRouter, tryChutes, tryVenice];

    for (const runner of order) {
        const result = await runner();
        if (result) return result;
    }

    throw new Error(`Semua provider Deep Research gagal (${errors.slice(0, 3).join(' | ')})`);
}

module.exports = {
    hfGenerateImage,
    hfEditImage,
    hfDeepResearch,
    parseHfImagePrompt,
    getHfTokens
};
