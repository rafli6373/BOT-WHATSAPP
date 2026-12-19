const axios = require('axios');
const cheerio = require('cheerio');

/**
 * Mencari di DuckDuckGo (HTML Version)
 * @param {string} query - Kata kunci pencarian
 * @param {number} limit - Jumlah hasil (default: 5)
 */
async function searchDuckDuckGo(query, limit = 5) {
    const url = 'https://html.duckduckgo.com/html/';
    
    // Request POST ke antarmuka HTML DuckDuckGo
    const response = await axios.post(
        url, 
        new URLSearchParams({ q: query, b: '' }).toString(), 
        {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            },
            timeout: 20000
        }
    );

    const html = typeof response.data === 'string' ? response.data : '';
    if (response.status === 202 || /bots use duckduckgo|anomaly-modal|confirm this search was made by a human/i.test(html)) {
        const err = new Error('DuckDuckGo memblokir pencarian otomatis dengan CAPTCHA.');
        err.code = 'DDG_CAPTCHA';
        throw err;
    }

    const $ = cheerio.load(html);
    const results = [];

    $('.result').each((_, el) => {
        if (results.length >= limit) return false;

        const titleEl = $(el).find('.result__title .result__a');
        const title = titleEl.text().trim();
        let rawLink = titleEl.attr('href');
        const snippet = $(el).find('.result__snippet').text().trim();

        if (title && rawLink) {
            // Bersihkan format redirect DuckDuckGo (uddg) agar langsung ke link asli
            let cleanLink = rawLink;
            if (rawLink.includes('uddg=')) {
                try {
                    const match = rawLink.match(/uddg=([^&]+)/);
                    if (match && match[1]) {
                        cleanLink = decodeURIComponent(match[1]);
                    }
                } catch {
                    cleanLink = rawLink;
                }
            }

            results.push({
                title,
                link: cleanLink,
                snippet: snippet || 'Tidak ada ringkasan.'
            });
        }
    });

    return results;
}

module.exports = { searchDuckDuckGo };