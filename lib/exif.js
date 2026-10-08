const { modul } = require('../module');
const { crypto, fs, ffmpeg, path, os, webp } = modul;
const { tmpdir } = os

try {
    const installerPath = require('@ffmpeg-installer/ffmpeg').path
    if (installerPath && fs.existsSync(installerPath)) ffmpeg.setFfmpegPath(installerPath)
} catch {
    try {
        const staticPath = require('ffmpeg-static')
        if (staticPath && fs.existsSync(staticPath)) ffmpeg.setFfmpegPath(staticPath)
    } catch {}
}

function tempFile(extension) {
    return path.join(tmpdir(), `${crypto.randomBytes(12).toString('hex')}.${extension}`)
}

function transcodeToWebp(inputPath, outputPath, isVideo = false) {
    const filter = [
        'scale=320:320:force_original_aspect_ratio=decrease',
        'pad=320:320:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
        ...(isVideo ? ['fps=15'] : [])
    ].join(',')

    return new Promise((resolve, reject) => {
        let command = ffmpeg(inputPath)
            .on('error', reject)
            .on('end', resolve)
            .addOutputOptions(['-vcodec', 'libwebp', '-vf', filter, '-preset', 'default', '-an'])
        if (isVideo) command = command.addOutputOptions(['-loop', '0', '-t', '5', '-vsync', '0'])
        command.toFormat('webp').save(outputPath)
    })
}

async function convertToWebp(media, isVideo = false) {
    if (!Buffer.isBuffer(media) || media.length === 0) throw new TypeError('Media buffer is required')
    const inputPath = tempFile(isVideo ? 'mp4' : 'jpg')
    const outputPath = tempFile('webp')
    try {
        fs.writeFileSync(inputPath, media)
        await transcodeToWebp(inputPath, outputPath, isVideo)
        return fs.readFileSync(outputPath)
    } finally {
        for (const file of [inputPath, outputPath]) {
            try { fs.unlinkSync(file) } catch {}
        }
    }
}

async function imageToWebp(media) {
    return convertToWebp(media)
}

async function videoToWebp(media) {
    return convertToWebp(media, true)
}

async function addExif(webpBuffer, metadata = {}, returnBufferWithoutMetadata = true) {
    const hasMetadata = Boolean(metadata.packname || metadata.author)
    if (!hasMetadata && returnBufferWithoutMetadata) return webpBuffer

    const inputPath = tempFile('webp')
    const outputPath = tempFile('webp')
    let saved = false
    try {
        fs.writeFileSync(inputPath, webpBuffer)
        if (hasMetadata) {
            const image = new webp.Image()
            const json = {
                'sticker-pack-id': 'https://github.com/KirBotz',
                'sticker-pack-name': metadata.packname || '',
                'sticker-pack-publisher': metadata.author || '',
                emojis: metadata.categories || ['']
            }
            const exif = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00])
            const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
            exif.writeUIntLE(jsonBuffer.length, 14, 4)
            await image.load(inputPath)
            image.exif = Buffer.concat([exif, jsonBuffer])
            await image.save(outputPath)
        } else {
            fs.copyFileSync(inputPath, outputPath)
        }
        saved = true
        return outputPath
    } finally {
        try { fs.unlinkSync(inputPath) } catch {}
        if (!saved) {
            try { fs.unlinkSync(outputPath) } catch {}
        }
    }
}

async function writeExifImg (media, metadata) {
    return addExif(await imageToWebp(media), metadata)
}

async function writeExifVid (media, metadata) {
    return addExif(await videoToWebp(media), metadata)
}

async function writeExif (media, metadata) {
    if (!media || !Buffer.isBuffer(media.data)) throw new TypeError('Media buffer is required')
    let webpBuffer
    if (/webp/i.test(media.mimetype)) webpBuffer = media.data
    else if (/image/i.test(media.mimetype)) webpBuffer = await imageToWebp(media.data)
    else if (/video/i.test(media.mimetype)) webpBuffer = await videoToWebp(media.data)
    else throw new TypeError(`Unsupported sticker media type: ${media.mimetype}`)
    return addExif(webpBuffer, metadata, false)
}

module.exports = { imageToWebp, videoToWebp, writeExifImg, writeExifVid, writeExif }
