const fs = require('fs');
const path = require('path');
const { editImageWithMagicEraser } = require('./autoImg2Img');

const COLAB_CONFIG_PATH = path.join(__dirname, '..', 'database', 'colab_config.json');

function getColabBaseUrl() {
    try {
        if (fs.existsSync(COLAB_CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(COLAB_CONFIG_PATH, 'utf8'));
            const saved = String(parsed?.url || '').trim().replace(/\/+$/, '');
            if (saved) return saved;
        }
    } catch {}
    return String(process.env.COLAB_URL || '').trim().replace(/\/+$/, '');
}

function setColabBaseUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    fs.mkdirSync(path.dirname(COLAB_CONFIG_PATH), { recursive: true });
    fs.writeFileSync(COLAB_CONFIG_PATH, JSON.stringify({ url: clean, updatedAt: new Date().toISOString() }, null, 2));
    return clean;
}

async function checkColabHealth(overrideUrl = '') {
    const baseUrl = String(overrideUrl || getColabBaseUrl()).trim().replace(/\/+$/, '');
    if (!baseUrl) return { ok: false, error: 'URL Colab belum diset.' };
    try {
        const res = await fetch(`${baseUrl}/health`, {
            headers: { 'User-Agent': USER_AGENT, 'ngrok-skip-browser-warning': 'true' },
            signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        const data = await res.json().catch(() => ({}));
        return { ok: true, baseUrl, ...data };
    } catch (err) {
        return { ok: false, baseUrl, error: err?.message || String(err) };
    }
}

async function stopColabRuntime() {
    const baseUrl = getColabBaseUrl();
    if (!baseUrl) return { ok: false, error: 'URL Colab belum diset.' };
    const apiKey = (process.env.COLAB_API_KEY || '').trim();
    try {
        const res = await fetch(`${baseUrl}/shutdown`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, 'ngrok-skip-browser-warning': 'true' },
            body: JSON.stringify(apiKey ? { api_key: apiKey } : {}),
            signal: AbortSignal.timeout(12000)
        });
        const data = await res.json().catch(() => ({}));
        setColabBaseUrl('');
        return { ok: res.ok, message: data?.message || 'Perintah shutdown dikirim ke Colab.' };
    } catch (err) {
        setColabBaseUrl('');
        return { ok: false, error: err?.message || String(err) };
    }
}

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
    '1:1': { width: 1024, height: 1024, label: '1:1 (1024x1024)', animagineRatio: '1024 x 1024' },
    'square': { width: 1024, height: 1024, label: '1:1 (1024x1024)', animagineRatio: '1024 x 1024' },
    'kotak': { width: 1024, height: 1024, label: '1:1 (1024x1024)', animagineRatio: '1024 x 1024' },
    '16:9': { width: 1280, height: 768, label: '16:9 (1280x768)', animagineRatio: '1344 x 768' },
    'landscape': { width: 1280, height: 768, label: '16:9 (1280x768)', animagineRatio: '1344 x 768' },
    'horizontal': { width: 1280, height: 768, label: '16:9 (1280x768)', animagineRatio: '1344 x 768' },
    '9:16': { width: 768, height: 1280, label: '9:16 (768x1280)', animagineRatio: '768 x 1344' },
    'portrait': { width: 768, height: 1280, label: '9:16 (768x1280)', animagineRatio: '768 x 1344' },
    'vertical': { width: 768, height: 1280, label: '9:16 (768x1280)', animagineRatio: '768 x 1344' },
    '4:3': { width: 1152, height: 896, label: '4:3 (1152x896)', animagineRatio: '1152 x 896' },
    '3:4': { width: 896, height: 1152, label: '3:4 (896x1152)', animagineRatio: '896 x 1152' }
};

const HF_LORA_PRESETS = {
    realistic: 'XLabs-AI/flux-RealismLora',
    real: 'XLabs-AI/flux-RealismLora',
    anime: 'alvdansen/softserve_anime',
    comic: 'renderartist/retrocomicflux',
    retro: 'renderartist/retrocomicflux',
    vector: 'renderartist/simplevectorflux',
    '3d': 'glif/l0w-r3z',
    vhs: 'Purz/vhs-box',
    blockprint: 'glif/anime-blockprint-style'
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
    let working = String(rawInput || '').trim();
    const def = { prompt: working, ...HF_IMAGE_SIZES['1:1'], explicit: false, engine: 'sdxl', lora: null };
    if (!working) return def;

    let engine = 'sdxl';
    let lora = null;
    let engineExplicit = false;

    // Extract optional engine / LoRA flags anywhere at the start (can combine with aspect ratio in any order)
    for (let pass = 0; pass < 3; pass++) {
        const loraMatch = working.match(/^--?lora(?:\s+|=)([^\s]+)(?:\s+(.+))?$/is);
        if (loraMatch) {
            const rawLora = loraMatch[1].trim();
            lora = HF_LORA_PRESETS[rawLora.toLowerCase()] || rawLora;
            engine = 'lora';
            engineExplicit = true;
            working = (loraMatch[2] || '').trim();
            continue;
        }
        const engineMatch = working.match(/^--?(colab|sdxl|sd|anime|animagine|dev|flux)(?:\s+(.+))?$/is);
        if (engineMatch) {
            const flag = engineMatch[1].toLowerCase();
            if (flag === 'colab') engine = 'colab';
            else if (flag === 'sdxl' || flag === 'sd') engine = 'sdxl';
            else if (flag === 'anime' || flag === 'animagine') engine = 'anime';
            else engine = 'dev';
            engineExplicit = true;
            working = (engineMatch[2] || '').trim();
            continue;
        }
        break;
    }

    let sizeInfo = HF_IMAGE_SIZES['1:1'];
    let explicit = false;

    const tok = '(1:1|16:9|9:16|4:3|3:4|square|kotak|landscape|horizontal|portrait|vertical)';
    const onlyRatio = working.match(new RegExp(`^(?:--?ar\\s+|ukuran\\s+|rasio\\s+)?${tok}$`, 'i'));
    if (onlyRatio) {
        return { prompt: '', ...HF_IMAGE_SIZES[onlyRatio[1].toLowerCase()], explicit: true, engine, lora };
    }
    const leading = working.match(new RegExp(`^(?:--?ar\\s+|ukuran\\s+|rasio\\s+)?${tok}(?:\\s*[:|,]\\s*|\\s+-\\s+|\\s+)(.+)$`, 'is'));
    if (leading) {
        sizeInfo = HF_IMAGE_SIZES[leading[1].toLowerCase()];
        explicit = true;
        working = leading[2].trim();
    } else {
        const trailingPipe = working.match(new RegExp(`^(.+?)\\s*\\|\\s*(?:ukuran\\s+|rasio\\s+)?${tok}\\s*$`, 'is'));
        if (trailingPipe) {
            sizeInfo = HF_IMAGE_SIZES[trailingPipe[2].toLowerCase()];
            explicit = true;
            working = trailingPipe[1].trim();
        }
    }

    // Allow flag placed right after aspect ratio (e.g. "16:9 -anime ...")
    if (!engineExplicit) {
        const postLora = working.match(/^--?lora(?:\s+|=)([^\s]+)(?:\s+(.+))?$/is);
        if (postLora) {
            const rawLora = postLora[1].trim();
            lora = HF_LORA_PRESETS[rawLora.toLowerCase()] || rawLora;
            engine = 'lora';
            working = (postLora[2] || '').trim();
        } else {
            const postEng = working.match(/^--?(colab|sdxl|sd|anime|animagine|dev|flux)(?:\s+(.+))?$/is);
            if (postEng) {
                const flag = postEng[1].toLowerCase();
                if (flag === 'colab') engine = 'colab';
                else if (flag === 'sdxl' || flag === 'sd') engine = 'sdxl';
                else if (flag === 'anime' || flag === 'animagine') engine = 'anime';
                else engine = 'dev';
                working = (postEng[2] || '').trim();
            }
        }
    }

    return { prompt: working, ...sizeInfo, explicit, engine, lora };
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

async function downloadAndConvertImage(outUrl, token = '') {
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

function extractGradioImageUrl(parsed, baseUrl, apiPrefix = '/gradio_api') {
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    const imgObj = Array.isArray(first) ? (first[0]?.image || first[0]) : first;
    if (imgObj?.url) return imgObj.url;
    if (imgObj?.path) {
        const prefix = apiPrefix ? `${apiPrefix}/file=` : '/file=';
        return `${baseUrl}${prefix}${imgObj.path}`;
    }
    return null;
}

async function callGradioTextToImage({ baseUrl, endpoint = 'infer', data, token = '', timeoutMs = 100000 }) {
    const ep = String(endpoint || 'infer').replace(/^\/+/, '');
    const headers = {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
    };

    const callRes = await fetch(`${baseUrl}/gradio_api/call/${ep}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ data }),
        signal: AbortSignal.timeout(25000)
    });
    if (!callRes.ok) throw new Error(`HTTP ${callRes.status}`);
    const callJson = await callRes.json();
    const eventId = callJson?.event_id;
    if (!eventId) throw new Error('event_id tidak ditemukan.');

    const sseRes = await fetch(`${baseUrl}/gradio_api/call/${ep}/${eventId}`, {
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
            const outUrl = extractGradioImageUrl(parsed, baseUrl, '/gradio_api');
            if (!outUrl) throw new Error('URL gambar tidak ditemukan.');
            return await downloadAndConvertImage(outUrl, token);
        }
    }
    throw new Error(errDetail || 'Space tidak mengembalikan gambar.');
}

async function callGradioQueueStep({ baseUrl, apiPrefix = '/gradio_api', fnIndex, data, sessionHash, token = '', timeoutMs = 110000 }) {
    const prefix = apiPrefix ? String(apiPrefix).replace(/\/+$/, '') : '';
    const headers = {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
    };

    const joinRes = await fetch(`${baseUrl}${prefix}/queue/join`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ data, fn_index: fnIndex, session_hash: sessionHash }),
        signal: AbortSignal.timeout(25000)
    });
    if (!joinRes.ok) throw new Error(`Queue join HTTP ${joinRes.status}`);

    const sseRes = await fetch(`${baseUrl}${prefix}/queue/data?session_hash=${encodeURIComponent(sessionHash)}`, {
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/event-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!sseRes.ok) throw new Error(`Queue SSE HTTP ${sseRes.status}`);

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (!raw) continue;
            let msg;
            try { msg = JSON.parse(raw); } catch { continue; }
            if (msg.msg === 'process_completed') {
                try { reader.cancel(); } catch {}
                if (!msg.success) {
                    const errTxt = msg.output?.error || msg.title || 'Proses gagal (kuota ZeroGPU penuh atau input tidak valid).';
                    throw new Error(String(errTxt));
                }
                return msg.output?.data || [];
            }
        }
    }
    throw new Error('Koneksi queue Space terputus sebelum selesai.');
}

async function callGradioFluxLora({ baseUrl, loraRepo, prompt, width, height, token = '' }) {
    const sessionHash = `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    // Step 1: Load custom / preset FLUX LoRA into session (fn_index 1 = add_custom_lora)
    const addOut = await callGradioQueueStep({
        baseUrl,
        apiPrefix: '/gradio_api',
        fnIndex: 1,
        data: [loraRepo],
        sessionHash,
        token,
        timeoutMs: 45000
    });

    const loadedCustomPath = typeof addOut?.[3] === 'string' ? addOut[3].trim() : '';
    const triggerWord = typeof addOut?.[5] === 'string' ? addOut[5].trim() : '';
    if (!loadedCustomPath) {
        throw new Error(`LoRA "${loraRepo}" tidak valid atau bukan FLUX LoRA di HuggingFace.`);
    }

    const finalPrompt = triggerWord && !prompt.toLowerCase().includes(triggerWord.toLowerCase())
        ? `${triggerWord}, ${prompt}`
        : prompt;

    // Step 2: Run FLUX + LoRA (fn_index 3 = run_lora)
    // gr.State (selected_index) is stored server-side for sessionHash, so pass null in slot 5
    const runOut = await callGradioQueueStep({
        baseUrl,
        apiPrefix: '/gradio_api',
        fnIndex: 3,
        data: [finalPrompt, null, 0.75, 3.5, 24, null, true, 0, width, height, 0.95],
        sessionHash,
        token,
        timeoutMs: 120000
    });

    const outUrl = extractGradioImageUrl(runOut, baseUrl, '/gradio_api');
    if (!outUrl) throw new Error('URL gambar LoRA tidak ditemukan.');
    return await downloadAndConvertImage(outUrl, token);
}

async function pollColabJob(baseUrl, jobId, kind = 'chat', maxWaitMs = 360000) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const res = await fetch(`${baseUrl}/job/${encodeURIComponent(jobId)}`, {
            headers: { 'User-Agent': USER_AGENT, 'ngrok-skip-browser-warning': 'true' },
            signal: AbortSignal.timeout(30000)
        });
        const ct = res.headers.get('content-type') || '';
        if (kind === 'image' && ct.includes('image/')) {
            const rawBuf = Buffer.from(await res.arrayBuffer());
            if (rawBuf.length < 1000) throw new Error('Colab mengembalikan gambar kosong.');
            let finalBuf = rawBuf;
            try {
                const sharp = require('sharp');
                finalBuf = await sharp(rawBuf).jpeg({ quality: 92 }).toBuffer();
            } catch {}
            return { buffer: finalBuf };
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.status === 'error') {
            throw new Error(data?.error || `Colab job HTTP ${res.status}`);
        }
        if (data?.status === 'done') {
            return data.result;
        }
    }
    throw new Error('Colab job timeout (>6 menit).');
}

async function callCustomGpuImage({ url, apiKey = '', label = 'Colab', prompt, width, height, lora = null }) {
    if (!url) return null;
    const baseUrl = url.replace(/\/generate\/?$/i, '');
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT,
            'ngrok-skip-browser-warning': 'true',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
        },
        body: JSON.stringify({
            prompt,
            width,
            height,
            steps: 6,
            guidance_scale: 2.0,
            ...(lora ? { lora } : {}),
            ...(apiKey ? { api_key: apiKey } : {})
        }),
        signal: AbortSignal.timeout(180000)
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`${label} HTTP ${res.status}${errTxt ? `: ${errTxt.slice(0, 120)}` : ''}`);
    }
    if (ct.includes('application/json')) {
        const json = await res.json().catch(() => ({}));
        if (json?.job_id) {
            return await pollColabJob(baseUrl, json.job_id, 'image', 360000);
        }
        throw new Error(json?.error || `${label} tidak mengembalikan gambar.`);
    }
    const rawBuf = Buffer.from(await res.arrayBuffer());
    if (rawBuf.length < 1000) throw new Error(`${label} mengembalikan gambar kosong.`);

    let finalBuf = rawBuf;
    try {
        const sharp = require('sharp');
        finalBuf = await sharp(rawBuf).jpeg({ quality: 92 }).toBuffer();
    } catch {}
    return { buffer: finalBuf };
}

async function hfGenerateImage(rawPrompt) {
    const parsed = parseHfImagePrompt(rawPrompt);
    if (!parsed.prompt) {
        throw new Error('Prompt gambar kosong.');
    }

    const englishPrompt = await translateToEnglish(parsed.prompt);
    const tokens = shuffle(getHfTokens());
    const tokenList = tokens.length ? tokens : [''];

    const errors = [];

    // 0. Priority #1: Google Colab GPU (.setcolab)
    const colabBaseUrl = getColabBaseUrl();
    if (colabBaseUrl && (parsed.engine === 'sdxl' || parsed.engine === 'colab' || parsed.engine === 'lora')) {
        try {
            const colabLora = parsed.engine === 'lora' && parsed.lora && parsed.lora.includes('/') ? parsed.lora : null;
            const res = await callCustomGpuImage({
                url: `${colabBaseUrl}/generate`,
                apiKey: (process.env.COLAB_API_KEY || '').trim(),
                label: 'Colab',
                prompt: englishPrompt,
                width: parsed.width,
                height: parsed.height,
                lora: colabLora
            });
            if (res?.buffer) {
                return {
                    ok: true,
                    buffer: res.buffer,
                    model: colabLora ? `Colab RealVisXL + LoRA (${colabLora})` : 'Colab RealVisXL V5.0 (Uncensored)',
                    ratioLabel: parsed.label,
                    prompt: parsed.prompt,
                    translatedPrompt: englishPrompt
                };
            }
        } catch (err) {
            console.error('[HFIMG COLAB]', err?.message || err);
            errors.push(`Colab: ${err?.message || err}`);
        }
    }

    // 1. FLUX + LoRA mode (-lora <preset|repo>)
    if (parsed.engine === 'lora') {
        const loraSpaces = [
            { name: `FLUX + LoRA (${parsed.lora})`, baseUrl: 'https://multimodalart-flux-lora-the-explorer.hf.space' },
            { name: `FLUX LoRA DLC (${parsed.lora})`, baseUrl: 'https://prithivmlmods-flux-lora-dlc.hf.space' }
        ];
        for (const space of loraSpaces) {
            for (const token of tokenList) {
                try {
                    const res = await callGradioFluxLora({
                        baseUrl: space.baseUrl,
                        loraRepo: parsed.lora,
                        prompt: englishPrompt,
                        width: parsed.width,
                        height: parsed.height,
                        token
                    });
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
        throw new Error(`Gagal membuat gambar LoRA (${errors.slice(0, 2).join(' | ')}).`);
    }

    // 2. Build Space list according to engine flag
    let spaces = [];
    if (parsed.engine === 'sdxl') {
        spaces = [
            {
                name: 'SDXL-Lightning (4-Step)',
                mode: 'queue',
                apiPrefix: '',
                fnIndex: 0,
                baseUrl: 'https://ap123-sdxl-lightning.hf.space',
                data: [englishPrompt, '4-Step']
            },
            {
                name: 'SDXL-Lightning (8-Step)',
                mode: 'queue',
                apiPrefix: '',
                fnIndex: 0,
                baseUrl: 'https://ap123-sdxl-lightning.hf.space',
                data: [englishPrompt, '8-Step']
            }
        ];
    } else if (parsed.engine === 'anime') {
        const negPrompt = 'lowres, bad anatomy, bad hands, text, error, missing finger, extra digits, fewer digits, cropped, worst quality, low quality, low score, bad score, average score, signature, watermark, username, blurry';
        spaces = [
            {
                name: 'Animagine XL 4.0 (SDXL Anime)',
                mode: 'queue',
                apiPrefix: '',
                fnIndex: 5,
                baseUrl: 'https://asahina2k-animagine-xl-4-0.hf.space',
                data: [
                    englishPrompt,
                    negPrompt,
                    0,
                    parsed.width,
                    parsed.height,
                    5,
                    28,
                    'Euler a',
                    parsed.animagineRatio || '1024 x 1024',
                    '(None)',
                    false,
                    0.55,
                    1.5,
                    true
                ]
            }
        ];
    } else if (parsed.engine === 'dev') {
        spaces = [
            {
                name: 'FLUX.1-dev',
                baseUrl: 'https://black-forest-labs-flux-1-dev.hf.space',
                endpoint: 'infer',
                data: [englishPrompt, 0, true, parsed.width, parsed.height, 3.5, 24]
            }
        ];
    } else {
        // Default: Stable Diffusion XL (SDXL-Lightning)
        spaces = [
            {
                name: 'SDXL-Lightning (4-Step)',
                mode: 'queue',
                apiPrefix: '',
                fnIndex: 0,
                baseUrl: 'https://ap123-sdxl-lightning.hf.space',
                data: [englishPrompt, '4-Step']
            },
            {
                name: 'SDXL-Lightning (8-Step)',
                mode: 'queue',
                apiPrefix: '',
                fnIndex: 0,
                baseUrl: 'https://ap123-sdxl-lightning.hf.space',
                data: [englishPrompt, '8-Step']
            }
        ];
    }

    for (const space of spaces) {
        for (const token of tokenList) {
            try {
                let res;
                if (space.mode === 'queue') {
                    const sessionHash = `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
                    const outData = await callGradioQueueStep({
                        baseUrl: space.baseUrl,
                        apiPrefix: space.apiPrefix,
                        fnIndex: space.fnIndex,
                        data: space.data,
                        sessionHash,
                        token
                    });
                    const outUrl = extractGradioImageUrl(outData, space.baseUrl, space.apiPrefix);
                    if (!outUrl) throw new Error('URL gambar tidak ditemukan.');
                    res = await downloadAndConvertImage(outUrl, token);
                } else {
                    res = await callGradioTextToImage({
                        baseUrl: space.baseUrl,
                        endpoint: space.endpoint,
                        data: space.data,
                        token
                    });
                }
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
    const flagMatch = cleanTopic.match(/^-(colab|venice|chutes|openrouter|or|deepseek|ds|glm|qwen)\s+([\s\S]+)$/i);
    if (flagMatch) {
        const flag = flagMatch[1].toLowerCase();
        if (flag === 'colab') {
            preferredProvider = 'colab';
        } else if (flag === 'venice') {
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

    const colabBaseUrl = getColabBaseUrl();
    const colabApiKey = (process.env.COLAB_API_KEY || '').trim();
    const chutesKeys = shuffle(getChutesApiKeys());
    const veniceKeys = shuffle(getVeniceApiKeys());
    const openRouterKeys = shuffle(getOpenRouterApiKeys());
    if (!colabBaseUrl && !chutesKeys.length && !veniceKeys.length && !openRouterKeys.length) {
        throw new Error(
            'Belum ada provider AI aktif.\n' +
            'Gunakan `.setcolab <url>` atau isi minimal salah satu di `.env`:\n' +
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

    const tryColab = async () => {
        if (!colabBaseUrl) return null;
        try {
            const res = await fetch(`${colabBaseUrl}/chat`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': USER_AGENT,
                    'ngrok-skip-browser-warning': 'true',
                    ...(colabApiKey ? { Authorization: `Bearer ${colabApiKey}` } : {})
                },
                body: JSON.stringify({
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userPrompt }
                    ],
                    temperature: 0.6,
                    max_tokens: 1536,
                    ...(colabApiKey ? { api_key: colabApiKey } : {})
                }),
                signal: AbortSignal.timeout(180000)
            });
            let data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data?.error?.message || data?.error || `HTTP ${res.status}`);
            }
            if (data?.job_id) {
                data = await pollColabJob(colabBaseUrl, data.job_id, 'chat', 360000);
            }
            const answer = stripThinkBlocks(data?.choices?.[0]?.message?.content || '');
            if (!answer) throw new Error('respons kosong');
            return { ok: true, model: `${data?.model || 'Dolphin3.0-Llama3.1-8B'} (Colab)`, answer, sources };
        } catch (err) {
            console.error('[HFAI COLAB]', err?.message || err);
            errors.push(`Colab: ${err?.message || err}`);
            return null;
        }
    };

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

    let order = [tryColab, tryChutes, tryVenice, tryOpenRouter];
    if (preferredProvider === 'colab') order = [tryColab, tryChutes, tryVenice, tryOpenRouter];
    else if (preferredProvider === 'chutes') order = [tryChutes, tryColab, tryVenice, tryOpenRouter];
    else if (preferredProvider === 'venice') order = [tryVenice, tryColab, tryChutes, tryOpenRouter];
    else if (preferredProvider === 'openrouter') order = [tryOpenRouter, tryColab, tryChutes, tryVenice];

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
    getHfTokens,
    getColabBaseUrl,
    setColabBaseUrl,
    checkColabHealth,
    stopColabRuntime
};
