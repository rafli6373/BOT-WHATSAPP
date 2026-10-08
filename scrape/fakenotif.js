const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas')
const fs = require('fs')
const path = require('path')
const axios = require('axios')

const EMOJI_REGEX = /(\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|\p{Emoji_Presentation}\uFE0F?|\p{Emoji}\uFE0F|[\u{1F1E0}-\u{1F1FF}]{2}|\p{Extended_Pictographic}\uFE0F?)/gu

async function getbufer(url) {
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 10000 })
  return Buffer.from(res.data)
}

function drawcircleimg(ctx, img, x, y, size) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(img, x, y, size, size)
  ctx.restore()
}

function loadAssets() {
  const fonts = [
    { name: 'Roboto', path: path.join(__dirname, '..', 'src', 'font', 'Roboto-Regular.ttf') },
    { name: 'RobotoBold', path: path.join(__dirname, '..', 'src', 'font', 'Roboto-Bold.ttf') }
  ]

  for (const font of fonts) {
    if (fs.existsSync(font.path)) GlobalFonts.registerFromPath(font.path, font.name)
  }
}

function drawTextWithEmojis(ctx, text, x, y, fontSize, fontString) {
  ctx.font = fontString
  const parts = text.split(EMOJI_REGEX)
  let currentX = x
  for (const part of parts) {
    if (!part) continue
    EMOJI_REGEX.lastIndex = 0
    if (EMOJI_REGEX.test(part)) {
      const emojiSize = fontSize * 1.05
      ctx.fillText(part, currentX, y)
      currentX += emojiSize
    } else {
      ctx.fillText(part, currentX, y)
      currentX += ctx.measureText(part).width
    }
    EMOJI_REGEX.lastIndex = 0
  }
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + width - radius, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius)
  ctx.lineTo(x + width, y + height - radius)
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height)
  ctx.lineTo(x + radius, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function wrapText(ctx, text, maxWidth, maxLines) {
  const lines = []
  let line = ''
  for (const word of String(text || '').split(/\s+/)) {
    if (!word) continue
    const candidate = line ? `${line} ${word}` : word
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) {
    lines.length = maxLines
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -3)}...`
  }
  return lines
}

async function fakenotifwa({ ppurl, username, chat, tanggal, jam }) {
  loadAssets()

  const canvas = createCanvas(1080, 1280)
  const ctx = canvas.getContext('2d')

  const background = ctx.createLinearGradient(0, 0, 0, canvas.height)
  background.addColorStop(0, '#526a80')
  background.addColorStop(0.55, '#31465b')
  background.addColorStop(1, '#172331')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.font = '32px Roboto'
  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(tanggal || 'Senin, 6 Maret', canvas.width / 2, 245)

  ctx.font = 'bold 160px RobotoBold'
  ctx.fillStyle = '#FFFFFF'
  ctx.fillText(jam || '06.39', canvas.width / 2, 300)

  const cardX = 28
  const cardY = 760
  const cardWidth = canvas.width - cardX * 2
  const ppSize = 78
  const ppX = cardX + 28
  const ppY = cardY + 30
  const usernameX = ppX + ppSize + 22
  const usernameY = cardY + 31
  const chatX = usernameX
  const chatY = usernameY + 54
  const chatFontSize = 25
  const chatMaxWidth = cardX + cardWidth - 32 - chatX
  ctx.font = `${chatFontSize}px Roboto`
  const lines = wrapText(ctx, chat, chatMaxWidth, 4)
  const cardHeight = Math.max(ppSize + 60, chatY - cardY + lines.length * 34 + 24)

  drawRoundedRect(ctx, cardX, cardY, cardWidth, cardHeight, 30)
  ctx.fillStyle = 'rgba(24,29,37,0.88)'
  ctx.fill()

  let ppImg = null
  try {
    if (ppurl) ppImg = await loadImage(await getbufer(ppurl))
  } catch (error) {
    console.warn('Gagal memuat foto profil untuk fake notification:', error.message)
  }
  if (ppImg) {
    drawcircleimg(ctx, ppImg, ppX, ppY, ppSize)
  } else {
    ctx.beginPath()
    ctx.arc(ppX + ppSize / 2, ppY + ppSize / 2, ppSize / 2, 0, Math.PI * 2)
    ctx.fillStyle = '#6c8195'
    ctx.fill()
    ctx.font = 'bold 30px RobotoBold'
    ctx.fillStyle = '#FFFFFF'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(username || '?').trim().charAt(0).toUpperCase(), ppX + ppSize / 2, ppY + ppSize / 2)
  }

  ctx.beginPath()
  ctx.arc(ppX + ppSize - 3, ppY + ppSize - 3, 15, 0, Math.PI * 2)
  ctx.fillStyle = '#25D366'
  ctx.fill()
  ctx.font = 'bold 14px RobotoBold'
  ctx.fillStyle = '#FFFFFF'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('W', ppX + ppSize - 3, ppY + ppSize - 3)

  ctx.fillStyle = '#FFFFFF'
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  drawTextWithEmojis(ctx, username, usernameX, usernameY, 26, 'bold 26px RobotoBold')

  ctx.font = '20px Roboto'
  ctx.fillStyle = 'rgba(255,255,255,0.58)'
  ctx.textAlign = 'right'
  ctx.fillText('sekarang', cardX + cardWidth - 26, usernameY + 3)

  ctx.textAlign = 'left'
  ctx.font = `${chatFontSize}px Roboto`
  ctx.fillStyle = '#FFFFFF'
  lines.forEach((line, index) => drawTextWithEmojis(ctx, line, chatX, chatY + index * 34, chatFontSize, `${chatFontSize}px Roboto`))

  return canvas.toBuffer('image/png')
}
module.exports = { fakenotifwa }