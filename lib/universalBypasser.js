const axios = require('axios');

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
};

function parseHttpUrl(value, baseUrl) {
  if (typeof value !== 'string' || !value.trim()) return null;

  try {
    const parsed = new URL(value.trim().replace(/&amp;/g, '&'), baseUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function getRedirectedUrl(response, sourceUrl) {
  const redirectedUrl = response.request?.res?.responseUrl || response.request?.responseURL;
  const parsedRedirect = parseHttpUrl(redirectedUrl);
  if (!parsedRedirect || isSameUrl(parsedRedirect, sourceUrl)) return null;
  return parsedRedirect;
}

function isSameUrl(firstUrl, secondUrl) {
  try {
    const first = new URL(firstUrl);
    const second = new URL(secondUrl);
    first.hash = '';
    second.hash = '';
    return first.href === second.href;
  } catch {
    return firstUrl === secondUrl;
  }
}

function isLootLabsUrl(value) {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return hostname === 'lootlabs.gg' || hostname.endsWith('.lootlabs.gg');
  } catch {
    return false;
  }
}

function findDestinationInHtml(html, sourceUrl) {
  if (typeof html !== 'string') return null;
  const normalizedHtml = html
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
  const candidates = [];
  const patterns = [
    /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url\s*=\s*([^"']+)/gi,
    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/gi,
    /(?:window\.)?location\.replace\(\s*["']([^"']+)["']\s*\)/gi,
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>[^<]*(?:continue|download|destination|here|lanjut|unduh)[^<]*<\/a>/gi,
  ];

  for (const pattern of patterns) {
    for (const match of normalizedHtml.matchAll(pattern)) {
      const destination = parseHttpUrl(match[1], sourceUrl);
      if (destination && destination !== sourceUrl) candidates.push(destination);
    }
  }

  const targetParams = ['url', 'link', 'target', 'dest', 'destination', 'redirect', 'redirect_url', 'r', 'u'];
  for (const encodedUrl of normalizedHtml.match(/https?:\/\/[^\s"'<>\\]+/gi) || []) {
    const candidate = parseHttpUrl(encodedUrl, sourceUrl);
    if (!candidate || candidate === sourceUrl) continue;

    try {
      const parsedCandidate = new URL(candidate);
      for (const parameter of targetParams) {
        const value = parsedCandidate.searchParams.get(parameter);
        const destination = parseHttpUrl(value);
        if (destination && destination !== sourceUrl) candidates.push(destination);
      }
    } catch {
      continue;
    }
  }

  return candidates[0] || null;
}

function decodeDestinationValue(value, sourceUrl) {
  if (typeof value !== 'string' || !value.trim()) return null;

  const directUrl = parseHttpUrl(value);
  if (directUrl && directUrl !== sourceUrl) return directUrl;

  const normalized = value.trim().replace(/ /g, '+');
  const candidates = [];

  try {
    candidates.push(Buffer.from(normalized, 'base64').toString('utf8'));
    candidates.push(Buffer.from(normalized.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    // Buffer decoding is tolerant; validate the decoded text below.
  }

  if (/^(?:[0-9a-f]{2})+$/i.test(normalized)) {
    candidates.push(Buffer.from(normalized, 'hex').toString('utf8'));
  }

  for (const candidate of candidates) {
    const decodedUrl = parseHttpUrl(candidate);
    if (decodedUrl && decodedUrl !== sourceUrl) return decodedUrl;

    try {
      const decodedObject = JSON.parse(candidate);
      for (const key of ['url', 'link', 'target', 'destination', 'redirect', 'redirect_url']) {
        const nestedUrl = parseHttpUrl(decodedObject?.[key]);
        if (nestedUrl && nestedUrl !== sourceUrl) return nestedUrl;
      }
    } catch {
      // Encoded payload is not JSON; continue checking other encodings.
    }
  }

  return null;
}

function decodeLootLabsPublisherLink(value) {
  try {
    const payload = Buffer.from(value, 'base64');
    if (payload.length <= 5) return null;

    const key = payload.subarray(0, 5);
    const destination = Buffer.alloc(payload.length - key.length);
    for (let i = key.length; i < payload.length; i++) {
      destination[i - key.length] = payload[i] ^ key[(i - key.length) % key.length];
    }

    return parseHttpUrl(destination.toString('utf8').trim());
  } catch {
    return null;
  }
}

async function bypassLootLabsWithApi(url) {
  const apiKey = (process.env.BYPASS_TOOLS_API_KEY || global.BYPASS_TOOLS_API_KEY || '').trim();
  if (!apiKey) return null;

  let response;
  try {
    response = await axios.post(
      'https://api.bypass.tools/api/v1/bypass/direct',
      { url, refresh: false },
      {
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        timeout: 60000,
      }
    );
  } catch (error) {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    const message = error.response?.data?.message || error.message;
    throw new Error(`BypassTools API${status ? ` HTTP ${status}` : ''}${code ? ` (${code})` : ''}: ${message}`);
  }

  const resultUrl = response.data?.resultUrl || response.data?.result;
  const destination = parseHttpUrl(resultUrl);
  if (!destination || isSameUrl(destination, url) || isLootLabsUrl(destination)) {
    throw new Error('BypassTools API tidak mengembalikan URL tujuan final yang valid.');
  }

  return destination;
}

async function bypassLootLabs(url) {
  const apiDestination = await bypassLootLabsWithApi(url);
  if (apiDestination) return apiDestination;

  let response;
  try {
    response = await axios.get(url, {
      headers: DEFAULT_HEADERS,
      timeout: 15000,
      maxRedirects: 8,
      validateStatus: status => status >= 200 && status < 500,
    });
  } catch (error) {
    throw new Error(`Gagal mengambil halaman LootLabs: ${error.message}`);
  }

  const redirectedUrl = getRedirectedUrl(response, url);
  if (redirectedUrl && !isLootLabsUrl(redirectedUrl)) return redirectedUrl;

  const html = typeof response.data === 'string' ? response.data : '';
  const publisherLink = html.match(/PUBLISHER_LINK[^=]*=\s*['"]([A-Za-z0-9+/=]{8,})['"]/i);
  if (publisherLink) {
    const destination = decodeLootLabsPublisherLink(publisherLink[1]);
    if (destination && !isLootLabsUrl(destination) && !isSameUrl(destination, url)) return destination;
  }

  const scrapedDestination = findDestinationInHtml(html, url);
  if (scrapedDestination && !isLootLabsUrl(scrapedDestination) && !isSameUrl(scrapedDestination, url)) {
    return scrapedDestination;
  }

  if (response.status === 401 || response.status === 403 || response.status === 429) {
    throw new Error(`LootLabs menolak permintaan (HTTP ${response.status}); halaman mungkin memerlukan verifikasi/CAPTCHA.`);
  }

  throw new Error(
    'LootLabs tidak mengungkap URL tujuan di halaman publik. ' +
    'Scraping situs bypass.tools tidak digunakan; untuk bypass langsung, atur BYPASS_TOOLS_API_KEY dari API resmi.'
  );
}

/**
 * Resolves public redirects and extracts destinations exposed in page markup.
 * @param {string} rawUrl - Link yang ingin dibypass
 * @returns {Promise<{ success: boolean, type: 'DIRECT', result: string }>}
 */
async function universalBypass(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new TypeError('Masukkan URL yang ingin diproses.');
  }

  const url = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new TypeError('URL tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL harus menggunakan protokol http atau https.');
  }
  const host = parsed.hostname.toLowerCase();
  const urlPath = parsed.pathname;

  if (host === 'lootlabs.gg' || host.endsWith('.lootlabs.gg')) {
    const destination = await bypassLootLabs(parsed.href);
    return { success: true, type: 'DIRECT', result: destination };
  }

  // =========================================================================
  // 1. REKONISE (100% Gratis & Instan via Backend Rekonise)
  // =========================================================================
  if (host.includes('rekonise.com') || host.includes('rkns.link')) {
    const slug = urlPath.split('/').filter(Boolean).pop();
    if (!slug) throw new Error('Format link Rekonise tidak valid.');

    try {
      // Tembak endpoint resmi /unlock
      const res = await axios.get(`https://api.rekonise.com/social-unlocks/${slug}/unlock`, {
        headers: DEFAULT_HEADERS,
        timeout: 10000,
      });
      if (res.data?.url) {
        return { success: true, type: 'DIRECT', result: res.data.url };
      }
    } catch (e) {
      // Fallback ke endpoint info
      try {
        const resInfo = await axios.get(`https://api.rekonise.com/social-unlocks/${slug}`, {
          headers: DEFAULT_HEADERS,
          timeout: 10000,
        });
        if (resInfo.data?.url) {
          return { success: true, type: 'DIRECT', result: resInfo.data.url };
        }
      } catch (err) {
        throw new Error('Link Rekonise ini tidak ditemukan atau sudah dihapus.');
      }
    }
  }

  // =========================================================================
  // 2. SAFELINK BLOG, SEMAWUR, & PARAMETER ENCODED (Base64 / Hex)
  // =========================================================================
  const checkParams = ['url', 'link', 'r', 'target', 'go', 'dest', 'u', 'download', 'data'];
  for (const param of checkParams) {
    if (parsed.searchParams.has(param)) {
      const val = parsed.searchParams.get(param);
      const destination = decodeDestinationValue(val, parsed.href);
      if (destination) return { success: true, type: 'DIRECT', result: destination };
    }
  }

  // =========================================================================
  // 3. SUB2UNLOCK, SUBTOLINK, SOCIAL-UNLOCK (Regex DOM Extractor)
  // =========================================================================
  if (
    host.includes('sub2unlock') ||
    host.includes('subtolink') ||
    host.includes('sub1s') ||
    host.includes('sub2get')
  ) {
    try {
      const res = await axios.get(url, { headers: DEFAULT_HEADERS, timeout: 10000 });
      // Cari link download cloud yang disembunyikan di tombol atau script
      const bodyHtml = res.data;
      const match = bodyHtml.match(
        /https?:\/\/[^\s"'<>]*(mediafire\.com|mega\.nz|drive\.google\.com|bit\.ly|youtu)[^\s"'<>]*/i
      );
      if (match) {
        return { success: true, type: 'DIRECT', result: match[0] };
      }
    } catch (e) {}
  }

  // =========================================================================
  // 4. SHORTENER STANDAR (Bitly, TinyURL, Cuttly, Is.gd, v.gd, dll.)
  // =========================================================================
  const commonShorteners = ['bit.ly', 'tinyurl.com', 'cutt.ly', 'is.gd', 'v.gd', 'shorturl.at', 't.co', 's.id'];
  if (commonShorteners.some((s) => host.includes(s))) {
    try {
      const res = await axios.get(url, {
        maxRedirects: 8,
        headers: DEFAULT_HEADERS,
        timeout: 10000,
      });

      const finalUrl = res.request?.res?.responseUrl || res.config?.url;
      if (finalUrl && finalUrl !== url) {
        return { success: true, type: 'DIRECT', result: finalUrl };
      }
    } catch (e) {}
  }

  let pageResponse;
  try {
    pageResponse = await axios.get(url, {
      maxRedirects: 8,
      headers: DEFAULT_HEADERS,
      timeout: 15000,
      validateStatus: status => status >= 200 && status < 500,
    });
  } catch (error) {
    throw new Error(`Gagal mengambil halaman link: ${error.message}`);
  }

  const finalUrl = getRedirectedUrl(pageResponse, url);
  if (finalUrl && !isLootLabsUrl(finalUrl)) return { success: true, type: 'DIRECT', result: finalUrl };

  const pageDestination = findDestinationInHtml(pageResponse.data, url);
  if (
    pageDestination &&
    !isSameUrl(pageDestination, url) &&
    !(isLootLabsUrl(url) && isLootLabsUrl(pageDestination))
  ) {
    return { success: true, type: 'DIRECT', result: pageDestination };
  }

  if (pageResponse.status === 401 || pageResponse.status === 403 || pageResponse.status === 429) {
    throw new Error(`Server menolak permintaan (HTTP ${pageResponse.status}); halaman mungkin memerlukan verifikasi/CAPTCHA.`);
  }

  if (
    host.includes('linkvertise') ||
    host.includes('link-to.net') ||
    host.includes('lootlabs') ||
    host.includes('loot-link') ||
    host.includes('work.ink') ||
    host.includes('boost.ink')
  ) {
    throw new Error('Tujuan tidak ditemukan di halaman. Link ini kemungkinan memerlukan CAPTCHA/verifikasi atau konten yang hanya tersedia setelah interaksi.');
  }

  throw new Error(`Link tidak dikenali atau tidak mengungkap URL tujuan (HTTP ${pageResponse.status}).`);
}

async function bypassViaSolver(rawUrl) {
  const result = await universalBypass(rawUrl);
  return result.result;
}

module.exports = {
  universalBypass,
  bypassViaSolver,
};