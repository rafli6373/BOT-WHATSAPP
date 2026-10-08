const fetch = require('node-fetch');

async function reactChannel(link, emojiList = [], apiKey) {
    try {
        const configuredKeys = global.api && global.api.reactch;
        const apiKeys = Array.isArray(configuredKeys)
            ? configuredKeys
            : [configuredKeys];
        const availableKeys = apiKeys
            .filter(key => typeof key === 'string' && key.trim())
            .map(key => key.trim());
        const resolvedApiKey = typeof apiKey === 'string' && apiKey.trim()
            ? apiKey.trim()
            : availableKeys[Math.floor(Math.random() * availableKeys.length)];

        if (!resolvedApiKey) {
            throw new Error('API key reactch belum dikonfigurasi di global.api.reactch.');
        }

        const emoji = emojiList.join(",");

        const url = `https://react.whyux-xec.my.id/api/rch?link=${encodeURIComponent(link)}&emoji=${encodeURIComponent(emoji)}`;

        const res = await fetch(url, {
            method: "GET",
            headers: {
                "x-api-key": resolvedApiKey
            }
        });

        const body = await res.text();
        let json;
        try {
            json = JSON.parse(body);
        } catch {
            throw new Error(`API reactch mengembalikan respons tidak valid (HTTP ${res.status}).`);
        }
        if (!res.ok) {
            return {
                ...json,
                status: false,
                message: json.error || json.message || `API reactch gagal (HTTP ${res.status}).`
            };
        }
        return json;

    } catch (err) {
        return {
            status: false,
            message: err.message
        };
    }
}

module.exports = { reactChannel };
