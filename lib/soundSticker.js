'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFile } = require('child_process')
const { modul } = require('../module')
const { webp } = modul
const {
  proto,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  getMediaKeys,
  generateMessageID
} = require('lilys-baileys')

// Resolve the exact protobufjs/minimal instance bundled with lilys-baileys
const baileysEntry = require.resolve('lilys-baileys')
const protobuf = require(
  require.resolve('protobufjs/minimal', {
    paths: [path.dirname(baileysEntry), path.resolve(path.dirname(baileysEntry), '..')]
  })
)

// Resolve FFmpeg binary (matches lib/exif.js and works on Windows + Pterodactyl Linux)
function resolveFfmpegBin() {
  try {
    const installerPath = require('@ffmpeg-installer/ffmpeg').path
    if (installerPath && fs.existsSync(installerPath)) return installerPath
  } catch {}
  try {
    const staticPath = require('ffmpeg-static')
    if (staticPath && fs.existsSync(staticPath)) return staticPath
  } catch {}
  return 'ffmpeg'
}

const FFMPEG_BIN = resolveFfmpegBin()

// Sound Sticker Protobuf Wire Constants (WhatsApp field 134 > 1 > 26 > 26)
const SOUND_STICKER_FIELD_ID = 134
const SOUND_STICKER_TAG = (SOUND_STICKER_FIELD_ID << 3) | 2 // 1074 = [0xb2, 0x08]
const FUTURE_PROOF_MESSAGE_TAG = (1 << 3) | 2 // 10
const STICKER_MESSAGE_TAG = (26 << 3) | 2 // 210
const AUDIO_IN_STICKER_TAG = (26 << 3) | 2 // 210

const SOUND_STICKER_BYTES = Symbol.for('paymira.soundStickerWrapper')
const STICKER_AUDIO = Symbol.for('paymira.soundStickerAudio')

const MAX_STICKER_BYTES = 485 * 1024 // WhatsApp cap ~500 KB
const MAX_AUDIO_BYTES = 920 * 1024 // WhatsApp cap ~950 KB
const SIDECAR_CHUNK_SIZE = 65536 // 64 KiB

let encoderInstalled = false
let decoderInstalled = false

// ============================================================================
// PROTOBUF CODEC (Sound Sticker field 134 > 1 > 26 > 26)
// ============================================================================

function findLengthDelimitedField(bytes, targetFieldNumber) {
  const reader = protobuf.Reader.create(bytes)
  while (reader.pos < reader.len) {
    const tag = reader.uint32()
    const fieldNumber = tag >>> 3
    const wireType = tag & 7
    if (fieldNumber === targetFieldNumber && wireType === 2) {
      return Buffer.from(reader.bytes())
    }
    reader.skipType(wireType)
  }
  return null
}

function buildSoundStickerWrapper(stickerMessage, audioMessage) {
  const stickerBytes = proto.Message.StickerMessage.encode(stickerMessage).finish()
  const audioBytes = proto.Message.AudioMessage.encode(audioMessage).finish()

  const combinedSticker = Buffer.concat([
    Buffer.from(stickerBytes),
    Buffer.from(protobuf.Writer.create().uint32(AUDIO_IN_STICKER_TAG).bytes(audioBytes).finish())
  ])

  const innerMessage = protobuf.Writer.create()
    .uint32(STICKER_MESSAGE_TAG)
    .bytes(combinedSticker)
    .finish()

  const futureProof = protobuf.Writer.create()
    .uint32(FUTURE_PROOF_MESSAGE_TAG)
    .bytes(innerMessage)
    .finish()

  return Buffer.from(futureProof)
}

function readSoundSticker(rawMessageBytes) {
  try {
    const buf = Buffer.isBuffer(rawMessageBytes) ? rawMessageBytes : Buffer.from(rawMessageBytes)
    // Fast pre-check for tag 1074 ([0xb2, 0x08])
    if (buf.indexOf(Buffer.from([0xb2, 0x08])) === -1) return null

    const futureProof = findLengthDelimitedField(buf, SOUND_STICKER_FIELD_ID)
    if (!futureProof) return null

    const innerMessage = findLengthDelimitedField(futureProof, 1)
    if (!innerMessage) return null

    const stickerBytes = findLengthDelimitedField(innerMessage, 26)
    if (!stickerBytes) return null

    const audioBytes = findLengthDelimitedField(stickerBytes, 26)
    if (!audioBytes) return null

    const sticker = proto.Message.StickerMessage.decode(stickerBytes)
    const audio = proto.Message.AudioMessage.decode(audioBytes)
    return { sticker, audio }
  } catch {
    return null
  }
}

function installSoundStickerEncoder() {
  if (encoderInstalled) return
  const origEncode = proto.Message.encode
  proto.Message.encode = function patchedSoundStickerEncode(message, writer) {
    const rawWrapper = message && message[SOUND_STICKER_BYTES]
    if (!rawWrapper) {
      return origEncode.call(this, message, writer)
    }

    const rest = { ...message }
    delete rest.stickerMessage
    delete rest[SOUND_STICKER_BYTES]

    const out = origEncode.call(this, rest, writer)
    out.uint32(SOUND_STICKER_TAG).bytes(rawWrapper)
    return out
  }
  encoderInstalled = true
}

function installSoundStickerDecoder() {
  if (decoderInstalled) return
  const origDecode = proto.Message.decode
  proto.Message.decode = function patchedSoundStickerDecode(reader, length) {
    let rawSlice = null
    if (reader instanceof Uint8Array) {
      rawSlice = reader
    } else if (reader && reader.buf instanceof Uint8Array) {
      const start = reader.pos || 0
      const end = length === undefined ? reader.len : start + length
      if (end > start && end <= reader.buf.length) {
        rawSlice = reader.buf.subarray(start, end)
      }
    }

    const decoded = origDecode.call(this, reader, length)
    if (rawSlice && decoded && !decoded.stickerMessage) {
      const parsed = readSoundSticker(rawSlice)
      if (parsed) {
        decoded.stickerMessage = parsed.sticker
        decoded.stickerMessage[STICKER_AUDIO] = parsed.audio
      }
    }
    return decoded
  }
  decoderInstalled = true
}

function installSoundStickerCodec() {
  installSoundStickerEncoder()
  installSoundStickerDecoder()
}

// ============================================================================
// STREAMING SIDECAR (Required for Android, iOS, and Web audio playback)
// ============================================================================

async function createStreamingSidecar(audioBuffer, mediaKey, expectedFileEncSha256) {
  const { iv, cipherKey, macKey } = await getMediaKeys(Buffer.from(mediaKey), 'audio')

  const cipher = crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
  const encrypted = Buffer.concat([cipher.update(audioBuffer), cipher.final()])

  const fullMac = crypto
    .createHmac('sha256', macKey)
    .update(iv)
    .update(encrypted)
    .digest()
    .subarray(0, 10)

  if (expectedFileEncSha256) {
    const computedEncSha = crypto
      .createHash('sha256')
      .update(encrypted)
      .update(fullMac)
      .digest()
    const expectedBuf = Buffer.from(expectedFileEncSha256)
    if (!computedEncSha.equals(expectedBuf)) {
      throw new Error('Sound sticker streamingSidecar hash mismatch with fileEncSha256')
    }
  }

  const chunks = []
  for (let start = 0; start < encrypted.length; start += SIDECAR_CHUNK_SIZE) {
    const end = Math.min(encrypted.length, start + SIDECAR_CHUNK_SIZE)
    const slice = encrypted.subarray(start, end)
    const prevBlock = start === 0 ? iv : encrypted.subarray(start - 16, start)
    const mac = crypto
      .createHmac('sha256', macKey)
      .update(prevBlock)
      .update(slice)
      .digest()
      .subarray(0, 10)
    chunks.push(mac)
  }

  return Buffer.concat(chunks)
}

// ============================================================================
// FFMPEG & WEBP EXIF UTILITIES
// ============================================================================

function tempPath(ext) {
  return path.join(os.tmpdir(), `paymira_stk_${crypto.randomBytes(10).toString('hex')}.${ext}`)
}

function safeUnlink(...files) {
  for (const f of files) {
    if (!f) continue
    try {
      if (fs.existsSync(f)) fs.unlinkSync(f)
    } catch {}
  }
}

function runFfmpeg(args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    execFile(
      FFMPEG_BIN,
      args,
      { timeout: timeoutMs, maxBuffer: 25 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || 'FFmpeg error').toString().trim()
          return reject(new Error(msg.slice(-400)))
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') })
      }
    )
  })
}

async function probeMediaInfo(inputPath) {
  return new Promise((resolve) => {
    execFile(
      FFMPEG_BIN,
      ['-hide_banner', '-i', inputPath],
      { timeout: 15000, maxBuffer: 5 * 1024 * 1024 },
      (_err, _stdout, stderr) => {
        const text = String(stderr || '')
        const hasAudio = /Stream #\d+:\d+[^\n]*:\s*Audio:/i.test(text)
        const hasVideo = /Stream #\d+:\d+[^\n]*:\s*Video:/i.test(text)
        let durationSec = 0
        const durMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/)
        if (durMatch) {
          durationSec =
            Number(durMatch[1]) * 3600 +
            Number(durMatch[2]) * 60 +
            Number(durMatch[3])
        }
        resolve({ hasAudio, hasVideo, durationSec })
      }
    )
  })
}

async function hasAudioStream(mediaBuffer, ext = 'mp4') {
  if (!Buffer.isBuffer(mediaBuffer) || mediaBuffer.length === 0) return false
  const tmp = tempPath(ext)
  try {
    fs.writeFileSync(tmp, mediaBuffer)
    const info = await probeMediaInfo(tmp)
    return info.hasAudio
  } finally {
    safeUnlink(tmp)
  }
}

// IMPORTANT: Do NOT write `sound-sha256` into WebP EXIF (breaks playback on iOS)
async function injectStickerExif(webpBuffer, { packname = '', author = '', categories = [''] } = {}) {
  const inPath = tempPath('webp')
  const outPath = tempPath('webp')
  try {
    fs.writeFileSync(inPath, webpBuffer)
    const img = new webp.Image()
    const json = {
      'sticker-pack-id': 'https://github.com/Rafli6373',
      'sticker-pack-name': packname || global.packname || 'Furina',
      'sticker-pack-publisher': author || global.author || 'Furina Bot',
      emojis: Array.isArray(categories) && categories.length ? categories : ['']
    }
    const exifHeader = Buffer.from([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x16, 0x00, 0x00, 0x00
    ])
    const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8')
    exifHeader.writeUIntLE(jsonBuf.length, 14, 4)

    await img.load(inPath)
    img.exif = Buffer.concat([exifHeader, jsonBuf])
    await img.save(outPath)
    return fs.readFileSync(outPath)
  } finally {
    safeUnlink(inPath, outPath)
  }
}

async function audioToOpus(audioBuffer, { maxSeconds = 10, inputExt = 'bin', volumeBoost = 1.0 } = {}) {
  if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
    throw new Error('Buffer audio kosong')
  }
  const inPath = tempPath(inputExt)
  const outPath = tempPath('ogg')
  try {
    fs.writeFileSync(inPath, audioBuffer)
    const info = await probeMediaInfo(inPath)
    if (!info.hasAudio) {
      throw new Error('Media tidak memiliki track audio')
    }

    const clipSec = Math.max(0.5, Math.min(info.durationSec || maxSeconds, maxSeconds))
    const fadeOutStart = Math.max(0, clipSec - 0.12).toFixed(2)
    const afFilters = [
      // Force Ogg/Opus timestamp to start strictly at 0.000s; without this, MP4 videos with
      // non-zero AAC start PTS fail on WhatsApp Android ("Tidak bisa memutar suara stiker").
      'aresample=async=1:first_pts=0',
      'afade=t=in:d=0.02',
      `afade=t=out:st=${fadeOutStart}:d=0.12`
    ]
    if (volumeBoost && volumeBoost !== 1.0) {
      afFilters.push(`volume=${volumeBoost}`)
    }
    afFilters.push('volumedetect')
    const afChain = afFilters.join(',')

    const bitrates = ['64k', '40k', '24k']
    let finalBuf = null
    let lastStderr = ''
    for (const bitrate of bitrates) {
      const args = [
        '-y',
        '-hide_banner',
        '-i', inPath,
        '-t', String(maxSeconds),
        '-vn',
        '-map', '0:a:0',
        '-af', afChain,
        '-c:a', 'libopus',
        '-application', 'audio',
        '-ac', '1',
        '-ar', '48000',
        '-b:a', bitrate,
        '-map_metadata', '-1',
        '-f', 'ogg',
        outPath
      ]

      const { stderr } = await runFfmpeg(args)
      lastStderr = stderr
      const buf = fs.readFileSync(outPath)
      finalBuf = buf
      if (buf.length <= MAX_AUDIO_BYTES) break
    }

    const volMatch = /max_volume:\s*(-?[\d.]+|-inf)\s*dB/i.exec(lastStderr)
    if (volMatch) {
      const maxVolDb = volMatch[1].toLowerCase() === '-inf' ? -Infinity : Number(volMatch[1])
      if (Number.isFinite(maxVolDb) ? maxVolDb <= -55 : maxVolDb === -Infinity) {
        throw new Error('Track audio pada video/file ini hening (tidak ada suara)')
      }
    }

    const outInfo = await probeMediaInfo(outPath)
    const durationMs = Math.max(1000, Math.round((outInfo.durationSec || clipSec) * 1000))
    return { audio: finalBuf, durationMs }
  } finally {
    safeUnlink(inPath, outPath)
  }
}

function isGifBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 6) return false
  const hdr = buffer.subarray(0, 6).toString('ascii')
  return hdr === 'GIF87a' || hdr === 'GIF89a'
}

async function videoToAnimatedWebp512(videoBuffer, { maxSeconds = 6, packname, author } = {}) {
  if (!Buffer.isBuffer(videoBuffer) || videoBuffer.length === 0) {
    throw new Error('Buffer video kosong')
  }
  const inPath = tempPath(isGifBuffer(videoBuffer) ? 'gif' : 'mp4')
  const outPath = tempPath('webp')
  try {
    fs.writeFileSync(inPath, videoBuffer)
    const presets = [
      { fps: 15, quality: 55, dur: maxSeconds },
      { fps: 12, quality: 42, dur: Math.min(maxSeconds, 5) },
      { fps: 10, quality: 32, dur: Math.min(maxSeconds, 4.5) },
      { fps: 8, quality: 22, dur: Math.min(maxSeconds, 4) }
    ]

    let webpBuf = null
    for (const p of presets) {
      const vf = [
        'scale=512:512:force_original_aspect_ratio=decrease',
        'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
        `fps=${p.fps}`
      ].join(',')

      await runFfmpeg([
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-i', inPath,
        '-t', String(p.dur),
        '-vcodec', 'libwebp',
        '-vf', vf,
        '-loop', '0',
        '-preset', 'default',
        '-q:v', String(p.quality),
        '-compression_level', '6',
        '-an',
        '-vsync', '0',
        '-f', 'webp',
        outPath
      ])

      const raw = fs.readFileSync(outPath)
      webpBuf = await injectStickerExif(raw, { packname, author })
      if (webpBuf.length <= MAX_STICKER_BYTES) break
    }
    return webpBuf
  } finally {
    safeUnlink(inPath, outPath)
  }
}

function isAnimatedWebp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false
  const isRiffWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  return isRiffWebp && buffer.includes(Buffer.from('ANIM'))
}

// Converts static image (PNG/JPG/WebP) into a smooth 512x512 animated WebP with alpha transparency
async function imageToAnimatedWebp512(
  imageBuffer,
  { motion = 'float', packname, author, cropBottomRatio = 0 } = {}
) {
  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    throw new Error('Buffer gambar kosong')
  }
  // If already an animated WebP (e.g. replying to an animated sticker), preserve its native animation
  if (isAnimatedWebp(imageBuffer) && imageBuffer.length <= MAX_STICKER_BYTES) {
    return await injectStickerExif(imageBuffer, { packname, author })
  }
  const inPath = tempPath('png')
  const outPath = tempPath('webp')
  try {
    fs.writeFileSync(inPath, imageBuffer)

    const cropStep =
      cropBottomRatio > 0 && cropBottomRatio < 0.3
        ? `crop=iw:ih*${(1 - cropBottomRatio).toFixed(3)}:0:0,`
        : ''

    const durationSec = 2.0
    const presets = [
      { fps: 14, quality: 65 },
      { fps: 12, quality: 48 },
      { fps: 10, quality: 34 }
    ]

    const mode = String(motion || 'float').toLowerCase()
    let webpBuf = null

    for (const p of presets) {
      let fgChain = ''
      let overlayExpr = ''

      if (mode === 'bounce' || mode === 'lompat') {
        fgChain = `${cropStep}format=rgba,scale=430:430:force_original_aspect_ratio=decrease`
        overlayExpr = `x='(W-w)/2':y='(H-h)/2 + 12 - 30*abs(sin(2*PI*t/${durationSec}))'`
      } else if (mode === 'goyang' || mode === 'wobble' || mode === 'shake') {
        fgChain = `${cropStep}format=rgba,scale=420:420:force_original_aspect_ratio=decrease,rotate='0.14*sin(2*PI*t/${durationSec})':ow=480:oh=480:c=none`
        overlayExpr = `x='(W-w)/2':y='(H-h)/2'`
      } else if (mode === 'putar' || mode === 'spin') {
        fgChain = `${cropStep}format=rgba,scale=410:410:force_original_aspect_ratio=decrease,rotate='2*PI*t/${durationSec}':ow=490:oh=490:c=none`
        overlayExpr = `x='(W-w)/2':y='(H-h)/2'`
      } else if (mode === 'zoom' || mode === 'pulse') {
        // Gentle zoom + subtle float
        fgChain = `${cropStep}format=rgba,scale=440:440:force_original_aspect_ratio=decrease,rotate='0.05*sin(2*PI*t/${durationSec})':ow=480:oh=480:c=none`
        overlayExpr = `x='(W-w)/2 + 10*sin(2*PI*t/${durationSec})':y='(H-h)/2 + 10*cos(2*PI*t/${durationSec})'`
      } else {
        // Default "float": smooth floating bob + subtle charming sway
        fgChain = `${cropStep}format=rgba,scale=435:435:force_original_aspect_ratio=decrease,rotate='0.065*sin(2*PI*t/${durationSec})':ow=480:oh=480:c=none`
        overlayExpr = `x='(W-w)/2 + 6*sin(2*PI*t/${durationSec})':y='(H-h)/2 + 14*sin(2*PI*t/${durationSec})'`
      }

      const filterComplex = [
        `color=c=black@0.0:s=512x512:r=${p.fps}:d=${durationSec},format=rgba[bg]`,
        `[0:v]loop=loop=-1:size=1:start=0,fps=${p.fps},trim=duration=${durationSec},setpts=PTS-STARTPTS,${fgChain}[fg]`,
        `[bg][fg]overlay=${overlayExpr}:format=auto:shortest=1,format=yuva420p[out]`
      ].join(';')

      await runFfmpeg([
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-i', inPath,
        '-filter_complex', filterComplex,
        '-map', '[out]',
        '-vcodec', 'libwebp',
        '-loop', '0',
        '-preset', 'default',
        '-q:v', String(p.quality),
        '-compression_level', '6',
        '-an',
        '-vsync', '0',
        '-f', 'webp',
        outPath
      ])

      const raw = fs.readFileSync(outPath)
      webpBuf = await injectStickerExif(raw, { packname, author })
      if (webpBuf.length <= MAX_STICKER_BYTES) break
    }

    return webpBuf
  } finally {
    safeUnlink(inPath, outPath)
  }
}

async function videoToSoundStickerAssets(videoBuffer, { maxSeconds = 10, packname, author } = {}) {
  const [sticker, audioResult] = await Promise.all([
    videoToAnimatedWebp512(videoBuffer, { maxSeconds: Math.min(maxSeconds, 6), packname, author }),
    audioToOpus(videoBuffer, { maxSeconds, inputExt: 'mp4' })
  ])
  return {
    sticker,
    audio: audioResult.audio,
    durationMs: audioResult.durationMs
  }
}

// ============================================================================
// SENDER (Sound Sticker via relayMessage)
// ============================================================================

async function sendSoundSticker(sock, jid, { sticker, audio, durationMs = 3000, quoted } = {}) {
  installSoundStickerCodec()

  if (!Buffer.isBuffer(sticker) || sticker.length === 0) {
    throw new Error('Sticker WebP buffer kosong')
  }
  if (!Buffer.isBuffer(audio) || audio.length === 0) {
    throw new Error('Audio Ogg/Opus buffer kosong')
  }

  const seconds = Math.max(1, Math.ceil(durationMs / 1000))
  const uploadFn = sock.waUploadToServer

  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia(
      { sticker, isAnimated: true, width: 512, height: 512 },
      { upload: uploadFn }
    ),
    // Pass 'audio/ogg' (without 'opus') so lilys-baileys does NOT trigger forceOpus re-encoding,
    // keeping our exact FFmpeg Ogg/Opus bytes intact for streamingSidecar & fileEncSha256 parity.
    prepareWAMessageMedia(
      { audio, mimetype: 'audio/ogg', seconds },
      { upload: uploadFn }
    )
  ])

  const stickerMessage = stickerMedia.stickerMessage
  const audioMessage = audioMedia.audioMessage
  if (!stickerMessage || !audioMessage) {
    throw new Error('Gagal mengunggah media stiker atau audio ke server WhatsApp')
  }

  // Enforce exact cross-platform (iOS + Android + Web) metadata
  stickerMessage.isAnimated = true
  stickerMessage.width = 512
  stickerMessage.height = 512
  audioMessage.mimetype = 'audio/ogg; codecs=opus'
  audioMessage.seconds = seconds
  delete audioMessage.ptt
  audioMessage.streamingSidecar = await createStreamingSidecar(
    audio,
    audioMessage.mediaKey,
    audioMessage.fileEncSha256
  )

  const waMessage = generateWAMessageFromContent(
    jid,
    { stickerMessage },
    {
      quoted,
      userJid: sock.user?.id
    }
  )

  const content = waMessage.message
  if (content?.stickerMessage) {
    content.stickerMessage.isAnimated = true
    content.stickerMessage.width = 512
    content.stickerMessage.height = 512
  }

  // Attach serialized field-134 FutureProofMessage wrapper for our patched proto.Message.encode
  content[SOUND_STICKER_BYTES] = buildSoundStickerWrapper(content.stickerMessage, audioMessage)

  const messageId = waMessage.key?.id || generateMessageID()
  await sock.relayMessage(jid, content, { messageId })
  return waMessage
}

module.exports = {
  SOUND_STICKER_BYTES,
  STICKER_AUDIO,
  installSoundStickerEncoder,
  installSoundStickerDecoder,
  installSoundStickerCodec,
  buildSoundStickerWrapper,
  readSoundSticker,
  createStreamingSidecar,
  hasAudioStream,
  isAnimatedWebp,
  probeMediaInfo,
  injectStickerExif,
  audioToOpus,
  videoToAnimatedWebp512,
  imageToAnimatedWebp512,
  videoToSoundStickerAssets,
  sendSoundSticker
}
