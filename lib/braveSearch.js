const axios = require('axios');
const cheerio = require('cheerio');

function cleanText(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return cheerio.load(`<span>${raw}</span>`)('span').text().replace(/\s+/g, ' ').trim();
}

const client = axios.create({
    baseURL: 'https://api.search.brave.com/res/v1',
    headers: {
        'Accept': 'application/json',
        'Accept-Encoding': 'gzip'
    },
    timeout: 15000
});

function getBraveApiHeaders() {
    const apiKey = (process.env.APIKEY_BRAVE || process.env.BRAVE_API_KEY || '').trim();
    if (!apiKey) {
        throw new Error('APIKEY_BRAVE belum dikonfigurasi di environment atau secret vault.');
    }
    return { 'X-Subscription-Token': apiKey };
}

/**
 * 1. AI Search: Merangkum web secara real-time tanpa sensor
 */
async function aiSearch(query) {
    const searchRes = await client.get('/web/search', {
        headers: getBraveApiHeaders(),
        params: {
            q: query,
            count: 5,
            summary: 1,
            safesearch: 'off'
        }
    });

    const key = searchRes.data.summarizer?.key;
    if (key) {
        const summaryRes = await client.get('/summarizer/search', {
            headers: getBraveApiHeaders(),
            params: { key }
        });

        const summary = summaryRes.data.summary;
        const rawAnswer = Array.isArray(summary)
            ? summary.map(item => item?.data || '').join('\n')
            : summary?.data || summary;
        const answer = typeof rawAnswer === 'string'
            ? rawAnswer.replace(/<[^>]*>/g, '').trim()
            : '';
        if (answer) return { answer, summarized: true };
    }

    const results = searchRes.data.web?.results || [];
    if (!results.length) {
        throw new Error('Brave tidak mengembalikan ringkasan maupun hasil web untuk kueri ini.');
    }

    const sources = results.slice(0, 5).map((item, index) => {
        const description = (item.description || item.extra_snippets?.[0] || '').trim();
        return `${index + 1}. ${item.title || 'Tanpa judul'}\n${description ? `${description}\n` : ''}${item.url || ''}`;
    });

    return {
        answer: `Ringkasan AI tidak tersedia untuk kueri ini. Berikut hasil pencarian Brave:\n\n${sources.join('\n\n')}`,
        summarized: false
    };
}

/**
 * 2. Image Search: Mengambil gambar web tanpa filter SafeSearch
 */
async function searchImage(query) {
    const res = await client.get('/images/search', {
        headers: getBraveApiHeaders(),
        params: {
            q: query,
            count: 5,
            safesearch: 'off'
        }
    });

    const images = [];
    for (const img of (res.data.results || []).slice(0, 5)) {
        const imageUrl = img.thumbnail?.src || img.properties?.url;
        if (!imageUrl) continue;

        try {
            const imageRes = await axios.get(imageUrl, {
                responseType: 'arraybuffer',
                headers: { Accept: 'image/*' },
                timeout: 15000,
                maxContentLength: 10 * 1024 * 1024,
                maxBodyLength: 10 * 1024 * 1024
            });
            const mimetype = imageRes.headers['content-type']?.split(';')[0];
            if (!mimetype?.startsWith('image/')) {
                throw new Error('URL hasil pencarian tidak mengembalikan file gambar.');
            }

            images.push({
                imageBuffer: Buffer.from(imageRes.data),
                mimetype,
                title: img.title,
                source: img.url
            });
        } catch (error) {
            console.warn(`Brave image result skipped: ${error.message}`);
        }
    }

    return images;
}

/**
 * 3. Web Search: Pencarian web reguler via Brave Search API resmi
 */
async function webSearch(query, limit = 5) {
    const count = Math.max(1, Math.min(Number(limit) || 5, 10));
    const res = await client.get('/web/search', {
        headers: getBraveApiHeaders(),
        params: {
            q: query,
            count
        }
    });

    const items = res.data?.web?.results || [];
    return items.slice(0, count).map((item) => ({
        title: cleanText(item.title) || 'Tanpa judul',
        link: item.url || '',
        snippet: cleanText(item.description || item.extra_snippets?.[0]) || 'Tidak ada ringkasan.'
    })).filter(item => item.link);
}

module.exports = { aiSearch, searchImage, webSearch };