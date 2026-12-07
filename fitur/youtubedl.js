'use strict'

const axios = require('axios')

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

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

function parseHeight(media) {
  if (Number.isFinite(media?.height) && Number.isFinite(media?.width)) {
    // For vertical Shorts (e.g. 720x1280 or 1080x1920), YouTube labels resolution by the shorter edge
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
    // Strongly prefer original / default audio track over YouTube auto-dubbed tracks
    if (track.audioIsDefault === true) score += 10000
    if (track.isAutoDubbed === true) score -= 5000
    if (track.audioIsDefault === false && !track.isAutoDubbed) score -= 1000
    if (/original/i.test(String(track.displayName || ''))) score += 2000
    // Prefer M4A (AAC/mp4a) so FFmpeg can stream-copy straight into MP4 container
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

  // 1. Check muxed MP4 stream (contains both video + audio, usually itag 18 = 360p or itag 22 = 720p)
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

  // 2. Pick best H.264 (avc1) adaptive MP4 video stream matching target resolution (or closest <= target, else lowest available)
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

  // 3. Fallback to any available muxed MP4 stream (e.g. 360p itag 18)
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
  return {
    title: data.result?.title || titleFallback,
    downloadUrl: dlUrl,
    audioUrl: null,
    audioIsM4a: false,
    thumbnail: data.result?.thumbnail || buildThumbnail(watchUrl),
    quality: String(data.result?.quality || quality),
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
  return {
    title: data.result?.title || titleFallback,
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

async function ytmp3(url) {
  const providers = [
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
  const providers = [
    () => cliptoMP4(url, quality),
    () => faaMP4(url, quality)
  ]
  let lastErr
  for (const fn of providers) {
    try {
      return await fn()
    } catch (e) {
      lastErr = e
      console.warn('[YTMP4 FALLBACK]', e?.message || e)
    }
  }
  throw new Error(`Semua server video gagal: ${lastErr?.message || 'unknown'}`)
}

module.exports = { ytmp3, ytmp4, extractVideoId, normalizeYoutubeUrl }
