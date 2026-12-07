'use strict'

const axios = require('axios')

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const YTDL_TECH_BASE = 'https://ytdownloader.tech'
const YTDL_TECH_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent': UA,
  Origin: YTDL_TECH_BASE,
  Referer: `${YTDL_TECH_BASE}/`
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

function extractVideoId(inputUrl) {
  const raw = String(inputUrl || '').trim()
  if (!raw) return null
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw
  try {
    const u = new URL(raw)
    if (u.searchParams.get('v')) return u.searchParams.get('v').slice(0, 11)
    if (u.hostname.includes('youtu.be')) {
      const seg = u.pathname.replace(/^\/+/, '').split('/')[0]
      if (seg && seg.length >= 11) return seg.slice(0, 11)
    }
    const pathMatch = u.pathname.match(/\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/)
    if (pathMatch?.[1]) return pathMatch[1]
  } catch {}
  const regexMatch = raw.match(/(?:v=|youtu\.be\/|\/(?:shorts|embed|live|v)\/)([a-zA-Z0-9_-]{11})/)
  return regexMatch ? regexMatch[1] : null
}

function normalizeYoutubeUrl(url) {
  const id = extractVideoId(url)
  return id ? `https://www.youtube.com/watch?v=${id}` : String(url || '').trim()
}

function buildThumbnail(url, fallback = null) {
  const id = extractVideoId(url)
  if (!id) return fallback
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
}

async function getYoutubeTitle(url) {
  try {
    const cleanUrl = normalizeYoutubeUrl(url)
    const { data } = await axios.get(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`,
      { timeout: 10000, headers: { 'User-Agent': UA } }
    )
    return data?.title || 'YouTube Video'
  } catch {
    return 'YouTube Video'
  }
}

// ============================================================================
// PROVIDER 1: ytdownloader.tech (Proxied CDN - works on all VPS / Pterodactyl)
// ============================================================================

function extractYtdlTechFileUrl(viewObj) {
  if (!viewObj || typeof viewObj !== 'object') return null
  if (typeof viewObj.url === 'string' && /^https?:\/\//.test(viewObj.url)) return viewObj.url
  if (typeof viewObj.saveUrl === 'string' && viewObj.saveUrl) {
    return viewObj.saveUrl.startsWith('http') ? viewObj.saveUrl : `${YTDL_TECH_BASE}${viewObj.saveUrl}`
  }
  if (typeof viewObj.token === 'string' && viewObj.token) {
    return `${YTDL_TECH_BASE}/api/file?token=${encodeURIComponent(viewObj.token)}`
  }
  return null
}

async function resolveYtdlTech(watchUrl) {
  const { data } = await axios.post(
    `${YTDL_TECH_BASE}/api/resolve`,
    { url: watchUrl },
    { headers: YTDL_TECH_HEADERS, timeout: 25000 }
  )
  if (!data || !data.videoId) {
    throw new Error(data?.error || 'ytdownloader.tech resolve gagal')
  }
  return data
}

async function prepareYtdlTechJob(body, deadlineMs = 60000) {
  const { data: prep } = await axios.post(
    `${YTDL_TECH_BASE}/api/prepare`,
    body,
    { headers: YTDL_TECH_HEADERS, timeout: 25000 }
  )
  if (prep?.status === 'ready') {
    const u = extractYtdlTechFileUrl(prep)
    if (u) return u
  }
  const jobId = prep?.job
  if (!jobId) throw new Error(prep?.error || 'ytdownloader.tech tidak mengembalikan job')

  const endAt = Date.now() + deadlineMs
  while (Date.now() < endAt) {
    await delay(2500)
    const { data: poll } = await axios.get(
      `${YTDL_TECH_BASE}/api/prepare?job=${encodeURIComponent(jobId)}`,
      { headers: YTDL_TECH_HEADERS, timeout: 20000 }
    )
    if (poll?.status === 'ready') {
      const u = extractYtdlTechFileUrl(poll)
      if (u) return u
    }
    if (poll?.status === 'error' || poll?.status === 'failed') {
      throw new Error(poll?.error || 'ytdownloader.tech prepare gagal')
    }
  }
  throw new Error('ytdownloader.tech prepare timeout')
}

async function ytdownloaderTechMP4(url, quality = '720') {
  const watchUrl = normalizeYoutubeUrl(url)
  const targetH = Number(String(quality).replace(/[^0-9]/g, '')) || 720
  const data = await resolveYtdlTech(watchUrl)
  const title = data.title || (await getYoutubeTitle(watchUrl))
  const thumbnail = buildThumbnail(watchUrl)

  const videos = Array.isArray(data.video) ? data.video : []
  if (!videos.length) throw new Error('ytdownloader.tech tidak menemukan stream video')

  // Exact match -> highest <= targetH -> lowest available
  let chosen = videos.find((v) => Number(v.height) === targetH)
  if (!chosen) {
    const belowOrEq = videos.filter((v) => Number(v.height) <= targetH).sort((a, b) => Number(b.height) - Number(a.height))
    chosen = belowOrEq[0] || videos.slice().sort((a, b) => Number(a.height) - Number(b.height))[0]
  }

  const fmtId = String(chosen.formatId || chosen.height)
  const preView = data.prepared?.views?.[`video:${fmtId}`]
  let downloadUrl = preView?.status === 'ready' ? extractYtdlTechFileUrl(preView) : null

  if (!downloadUrl) {
    downloadUrl = await prepareYtdlTechJob({
      videoId: data.videoId,
      formatId: fmtId,
      media: 'video',
      title
    })
  }

  return {
    title,
    downloadUrl,
    audioUrl: null,
    audioIsM4a: false,
    thumbnail,
    quality: String(chosen.height || quality),
    source: 'ytdownloader.tech'
  }
}

async function ytdownloaderTechMP3(url) {
  const watchUrl = normalizeYoutubeUrl(url)
  const data = await resolveYtdlTech(watchUrl)
  const title = data.title || (await getYoutubeTitle(watchUrl))
  const thumbnail = buildThumbnail(watchUrl)

  const fmtId = String(data.mp3?.formatId || data.m4a?.formatId || '140')
  const preView = data.prepared?.views?.[`audio:${fmtId}`] || data.prepared?.views?.[`m4a:${fmtId}`]
  let downloadUrl = preView?.status === 'ready' ? extractYtdlTechFileUrl(preView) : null

  if (!downloadUrl) {
    downloadUrl = await prepareYtdlTechJob({
      videoId: data.videoId,
      formatId: fmtId,
      media: 'audio',
      title,
      artist: data.channel || ''
    })
  }

  return {
    title,
    downloadUrl,
    thumbnail,
    source: 'ytdownloader.tech'
  }
}

// ============================================================================
// PROVIDER 2: api-faa.my.id (Proxied fallback)
// ============================================================================

async function faaMP4(url, quality = '720') {
  const watchUrl = normalizeYoutubeUrl(url)
  const titleFallback = await getYoutubeTitle(watchUrl)
  const { data } = await axios.get(
    `https://api-faa.my.id/faa/ytmp4?url=${encodeURIComponent(watchUrl)}&quality=${encodeURIComponent(quality)}`,
    { timeout: 45000, headers: { 'User-Agent': UA } }
  )
  const dlUrl = data?.result?.download_url || data?.result?.url || data?.result?.mp4
  if (!data?.status || !dlUrl) {
    throw new Error(data?.message || 'Faa ytmp4 gagal')
  }
  const rawTitle = data.result?.title
  const cleanTitle = rawTitle && !/^Video\s+[a-zA-Z0-9_-]{11}$/.test(rawTitle) ? rawTitle : titleFallback
  return {
    title: cleanTitle,
    downloadUrl: dlUrl,
    audioUrl: null,
    audioIsM4a: false,
    thumbnail: data.result?.thumbnail || buildThumbnail(watchUrl),
    quality: String(data.result?.quality || '360'),
    source: 'faa'
  }
}

async function faaMP3(url) {
  const watchUrl = normalizeYoutubeUrl(url)
  const titleFallback = await getYoutubeTitle(watchUrl)
  const { data } = await axios.get(
    `https://api-faa.my.id/faa/ytmp3?url=${encodeURIComponent(watchUrl)}`,
    { timeout: 45000, headers: { 'User-Agent': UA } }
  )
  const dlUrl = data?.result?.mp3 || data?.result?.download_url || data?.result?.url
  if (!data?.status || !dlUrl) {
    throw new Error(data?.message || 'Faa ytmp3 gagal')
  }
  const rawTitle = data.result?.title
  const cleanTitle = rawTitle && !/^Video\s+[a-zA-Z0-9_-]{11}$/.test(rawTitle) ? rawTitle : titleFallback
  return {
    title: cleanTitle,
    downloadUrl: dlUrl,
    thumbnail: data.result?.thumbnail || buildThumbnail(watchUrl),
    source: 'faa'
  }
}

async function nexrayMP3(url) {
  const watchUrl = normalizeYoutubeUrl(url)
  const titleFallback = await getYoutubeTitle(watchUrl)
  const { data } = await axios.get(
    `https://api.nexray.eu.cc/downloader/ytmp3?url=${encodeURIComponent(watchUrl)}`,
    { timeout: 30000, headers: { 'User-Agent': UA } }
  )
  const dlUrl = data?.result?.url || data?.result?.download_url
  if (!data?.status || !dlUrl) {
    throw new Error(data?.error || 'Nexray ytmp3 gagal')
  }
  return {
    title: data.result?.title || titleFallback,
    downloadUrl: dlUrl,
    thumbnail: data.result?.thumbnail || buildThumbnail(watchUrl),
    source: 'nexray'
  }
}

// ============================================================================
// PROVIDER 3 (Last Resort): Clipto (direct googlevideo streams - may 403 on some VPS)
// ============================================================================

function parseHeight(media) {
  if (Number.isFinite(media?.height) && Number.isFinite(media?.width)) {
    return Math.min(media.width, media.height)
  }
  const label = String(media?.qualityLabel || media?.quality || media?.label || '')
  const m = label.match(/(\d{3,4})p/i)
  return m ? Number(m[1]) : 0
}

function pickBestOriginalAudio(medias) {
  const audios = medias.filter((m) => m && m.type === 'audio' && m.url)
  if (!audios.length) return null

  const scoreAudio = (m) => {
    let score = 0
    const mime = String(m.mimeType || '')
    const track = m.audioTrack || {}
    if (track.audioIsDefault === true) score += 10000
    if (track.isAutoDubbed === true) score -= 5000
    if (track.audioIsDefault === false && !track.isAutoDubbed) score -= 1000
    if (/original/i.test(String(track.displayName || ''))) score += 2000
    if (/mp4a/i.test(mime) || m.itag === 140 || m.itag === 139) score += 500
    else if (/opus/i.test(mime) || m.itag === 251) score += 200
    score += Math.min(Number(m.averageBitrate || m.bitrate || 0) / 1000, 320)
    return score
  }

  return audios.slice().sort((a, b) => scoreAudio(b) - scoreAudio(a))[0]
}

async function fetchCliptoData(watchUrl) {
  const { data } = await axios.post(
    'https://www.clipto.com/api/youtube',
    { url: watchUrl },
    {
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        Origin: 'https://www.clipto.com',
        Referer: 'https://www.clipto.com/'
      },
      timeout: 25000
    }
  )
  if (!data?.success || !Array.isArray(data.medias) || !data.medias.length) {
    throw new Error(data?.message || 'Clipto tidak mengembalikan daftar media')
  }
  return data
}

async function cliptoMP4(url, quality = '720') {
  const watchUrl = normalizeYoutubeUrl(url)
  const targetH = Number(String(quality).replace(/[^0-9]/g, '')) || 720
  const data = await fetchCliptoData(watchUrl)
  const medias = data.medias
  const title = data.title || (await getYoutubeTitle(watchUrl))
  const thumbnail = data.thumbnail || buildThumbnail(watchUrl)

  const muxedStreams = medias.filter(
    (m) =>
      m &&
      m.url &&
      m.type === 'video' &&
      (m.is_audio === true || m.itag === 18 || m.itag === 22 || /avc1.*mp4a/i.test(String(m.mimeType || '')))
  )

  const exactMuxed = muxedStreams.find((m) => parseHeight(m) === targetH)
  if (exactMuxed) {
    return {
      title,
      downloadUrl: exactMuxed.url,
      audioUrl: null,
      audioIsM4a: false,
      thumbnail,
      quality: String(parseHeight(exactMuxed) || targetH),
      source: 'clipto-muxed'
    }
  }

  const h264Streams = medias
    .filter(
      (m) =>
        m &&
        m.url &&
        m.type === 'video' &&
        !m.is_audio &&
        /video\/mp4/i.test(String(m.mimeType || '')) &&
        /avc1/i.test(String(m.mimeType || ''))
    )
    .map((m) => ({ media: m, height: parseHeight(m) }))
    .filter((x) => x.height > 0)

  const audioTrack = pickBestOriginalAudio(medias)

  if (h264Streams.length && audioTrack) {
    h264Streams.sort((a, b) => Math.abs(a.height - targetH) - Math.abs(b.height - targetH) || (b.media.fps || 0) - (a.media.fps || 0))
    const chosen = h264Streams[0]
    const audioMime = String(audioTrack.mimeType || '')
    return {
      title,
      downloadUrl: chosen.media.url,
      audioUrl: audioTrack.url,
      audioIsM4a: /mp4a/i.test(audioMime) || audioTrack.itag === 140 || audioTrack.itag === 139,
      thumbnail,
      quality: String(chosen.height || targetH),
      source: 'clipto-hd'
    }
  }

  if (muxedStreams.length) {
    const chosen = muxedStreams[0]
    return {
      title,
      downloadUrl: chosen.url,
      audioUrl: null,
      audioIsM4a: false,
      thumbnail,
      quality: String(parseHeight(chosen) || quality),
      source: 'clipto-muxed-fallback'
    }
  }

  throw new Error('Tidak ada stream MP4 valid di Clipto')
}

async function cliptoMP3(url) {
  const watchUrl = normalizeYoutubeUrl(url)
  const data = await fetchCliptoData(watchUrl)
  const audio = pickBestOriginalAudio(data.medias)
  if (!audio?.url) throw new Error('Audio stream tidak ditemukan di Clipto')
  return {
    title: data.title || (await getYoutubeTitle(watchUrl)),
    downloadUrl: audio.url,
    thumbnail: data.thumbnail || buildThumbnail(watchUrl),
    source: 'clipto'
  }
}

/* =========================
   MAIN FUNCTIONS
========================= */

function getYtmp4Providers(url, quality = '720') {
  return [
    { name: 'ytdownloader.tech', fetch: () => ytdownloaderTechMP4(url, quality) },
    { name: 'faa', fetch: () => faaMP4(url, quality) },
    { name: 'clipto', fetch: () => cliptoMP4(url, quality) }
  ]
}

async function ytmp3(url) {
  const providers = [
    () => ytdownloaderTechMP3(url),
    () => faaMP3(url),
    () => nexrayMP3(url),
    () => cliptoMP3(url)
  ]
  let lastErr
  for (const fn of providers) {
    try {
      return await fn()
    } catch (e) {
      lastErr = e
      console.warn('[YTMP3 FALLBACK]', e?.message || e)
    }
  }
  throw new Error(`Semua server audio gagal: ${lastErr?.message || 'unknown'}`)
}

async function ytmp4(url, quality = '720') {
  let lastErr
  for (const p of getYtmp4Providers(url, quality)) {
    try {
      return await p.fetch()
    } catch (e) {
      lastErr = e
      console.warn(`[YTMP4 FALLBACK ${p.name}]`, e?.message || e)
    }
  }
  throw new Error(`Semua server video gagal: ${lastErr?.message || 'unknown'}`)
}

module.exports = { ytmp3, ytmp4, getYtmp4Providers, extractVideoId, normalizeYoutubeUrl }
