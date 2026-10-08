const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas')
const fs = require('fs')
const path = require('path')

const EMOJI_REGEX = /(\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|\p{Emoji_Presentation}\uFE0F?|\p{Emoji}\uFE0F|[\u{1F1E0}-\u{1F1FF}]{2}|\p{Extended_Pictographic}\uFE0F?)/gu

async function getbufer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!res.ok) throw new Error(`Gagal mengambil foto profil (${res.status})`)
  const arrayBuffer = await res.arrayBuffer()
  return Buffer.from(arrayBuffer)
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

function loadAssets() {
  const fontPath = path.join(__dirname, '..', 'src', 'font', 'Roboto-Bold.ttf')
  if (fs.existsSync(fontPath)) GlobalFonts.registerFromPath(fontPath, 'InstagramBold')
}

function measureTextCustom(ctx, text, fontSize) {
  const parts = text.split(EMOJI_REGEX)
  let totalWidth = 0
  for (const part of parts) {
    if (!part) continue
    EMOJI_REGEX.lastIndex = 0
    if (EMOJI_REGEX.test(part)) {
      totalWidth += 0
    } else {
      totalWidth += ctx.measureText(part).width
    }
    EMOJI_REGEX.lastIndex = 0
  }
  return totalWidth
}

function drawTextWithEmojis(ctx, text, x, y, fontSize) {
  const parts = text.split(EMOJI_REGEX)
  let currentX = x
  for (const part of parts) {
    if (!part) continue
    EMOJI_REGEX.lastIndex = 0
    if (EMOJI_REGEX.test(part)) {
      continue
    } else {
      ctx.fillText(part, currentX, y)
      currentX += ctx.measureText(part).width
    }
    EMOJI_REGEX.lastIndex = 0
  }
}

function wrapText(ctx, text, maxWidth, fontSize) {
  ctx.font = `${fontSize}px InstagramBold`
  const words = text.split(" ")
  const lines = []
  let cur = ""
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (word.includes('\n')) {
      const parts = word.split('\n')
      for (let j = 0; j < parts.length; j++) {
        const test = cur + (cur ? " " : "") + parts[j]
        if (measureTextCustom(ctx, test, fontSize) > maxWidth && cur) {
          lines.push(cur); cur = parts[j]
        } else { cur = test }
        if (j < parts.length - 1) { lines.push(cur); cur = "" }
      }
      continue
    }
    const test = cur + (cur ? " " : "") + word
    if (measureTextCustom(ctx, test, fontSize) > maxWidth && i > 0) {
      lines.push(cur); cur = word
    } else { cur = test }
  }
  if (cur) lines.push(cur)
  return lines
}

async function fakeigprofile({ pengikut, mengikuti, postingan, username, bio, ppurl }) {
  loadAssets()

  const canvas = createCanvas(1080, 1120)
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = '#101114'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.fillStyle = '#FFFFFF'
  ctx.font = 'bold 40px InstagramBold'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('Instagram', 48, 54)
  ctx.font = '38px InstagramBold'
  ctx.textAlign = 'right'
  ctx.fillText('+', 1000, 54)
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = 4
  for (const y of [42, 54, 66]) {
    ctx.beginPath()
    ctx.moveTo(1022, y)
    ctx.lineTo(1052, y)
    ctx.stroke()
  }
  ctx.strokeStyle = '#292a2e'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(0, 100)
  ctx.lineTo(canvas.width, 100)
  ctx.stroke()

  const safeUsername = String(username || 'Instagram User')
  const ppSize = 170
  const ppX = 58
  const ppY = 150
  const ring = ctx.createLinearGradient(ppX, ppY, ppX + ppSize, ppY + ppSize)
  ring.addColorStop(0, '#feda75')
  ring.addColorStop(0.5, '#fa7e1e')
  ring.addColorStop(1, '#d62976')
  ctx.beginPath()
  ctx.arc(ppX + ppSize / 2, ppY + ppSize / 2, ppSize / 2 + 8, 0, Math.PI * 2)
  ctx.strokeStyle = ring
  ctx.lineWidth = 8
  ctx.stroke()

  let ppImg = null
  try {
    if (ppurl) ppImg = await loadImage(await getbufer(ppurl))
  } catch (error) {
    console.warn('Gagal memuat foto profil fake IG:', error.message)
  }
  if (ppImg) {
    drawcircleimg(ctx, ppImg, ppX, ppY, ppSize)
  } else {
    ctx.beginPath()
    ctx.arc(ppX + ppSize / 2, ppY + ppSize / 2, ppSize / 2, 0, Math.PI * 2)
    ctx.fillStyle = '#58616d'
    ctx.fill()
    ctx.fillStyle = '#FFFFFF'
    ctx.font = 'bold 64px InstagramBold'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(safeUsername.trim().charAt(0).toUpperCase(), ppX + ppSize / 2, ppY + ppSize / 2)
  }

  const stats = [
    { value: postingan, label: 'Postingan' },
    { value: pengikut, label: 'Pengikut' },
    { value: mengikuti, label: 'Mengikuti' }
  ]
  const statCenters = [385, 640, 895]
  stats.forEach((stat, index) => {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#FFFFFF'
    ctx.font = 'bold 31px InstagramBold'
    ctx.fillText(String(stat.value ?? '0'), statCenters[index], 214)
    ctx.fillStyle = '#e5e5e7'
    ctx.font = '23px InstagramBold'
    ctx.fillText(stat.label, statCenters[index], 263)
  })

  const bioX = 58
  const bioNameY = 365
  ctx.fillStyle = '#FFFFFF'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 25px InstagramBold'
  drawTextWithEmojis(ctx, safeUsername, bioX, bioNameY, 25)

  const bioY = bioNameY + 38
  const bioFontSize = 22
  ctx.font = `${bioFontSize}px InstagramBold`
  const bioLines = wrapText(ctx, String(bio || ''), 960, bioFontSize).slice(0, 3)
  bioLines.forEach((line, index) => {
    drawTextWithEmojis(ctx, line.trim(), bioX, bioY + index * 30, bioFontSize)
  })

  const buttonsY = bioY + Math.max(1, bioLines.length) * 34 + 18
  const buttonHeight = 58
  const buttonGap = 14
  const buttonWidth = 430
  const buttons = [
    { x: bioX, width: buttonWidth, label: 'Edit profil' },
    { x: bioX + buttonWidth + buttonGap, width: buttonWidth, label: 'Bagikan profil' }
  ]
  buttons.forEach(button => {
    drawRoundedRect(ctx, button.x, buttonsY, button.width, buttonHeight, 12)
    ctx.fillStyle = '#24262b'
    ctx.fill()
    ctx.fillStyle = '#FFFFFF'
    ctx.font = 'bold 22px InstagramBold'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(button.label, button.x + button.width / 2, buttonsY + buttonHeight / 2)
  })

  const storiesY = buttonsY + 105
  const storyLabels = ['Baru', 'Favorit', 'Teman', 'Lainnya']
  storyLabels.forEach((label, index) => {
    const centerX = 110 + index * 190
    ctx.beginPath()
    ctx.arc(centerX, storiesY + 48, 47, 0, Math.PI * 2)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#5c5e63'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(centerX, storiesY + 48, 40, 0, Math.PI * 2)
    ctx.fillStyle = index === 0 ? '#292b32' : '#1d2026'
    ctx.fill()
    ctx.fillStyle = '#FFFFFF'
    ctx.strokeStyle = '#FFFFFF'
    ctx.lineWidth = 4
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (index === 0) {
      ctx.font = '32px InstagramBold'
      ctx.fillText('+', centerX, storiesY + 48)
    } else if (index === 1) {
      const heartY = storiesY + 43
      ctx.beginPath()
      ctx.moveTo(centerX, heartY + 20)
      ctx.bezierCurveTo(centerX - 34, heartY - 2, centerX - 20, heartY - 24, centerX, heartY - 8)
      ctx.bezierCurveTo(centerX + 20, heartY - 24, centerX + 34, heartY - 2, centerX, heartY + 20)
      ctx.fill()
    } else if (index === 2) {
      ctx.beginPath()
      ctx.arc(centerX, storiesY + 37, 10, 0, Math.PI * 2)
      ctx.arc(centerX - 19, storiesY + 43, 7, 0, Math.PI * 2)
      ctx.arc(centerX + 19, storiesY + 43, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(centerX, storiesY + 72, 20, Math.PI, 0)
      ctx.stroke()
    } else {
      for (const offset of [-13, 0, 13]) {
        ctx.beginPath()
        ctx.arc(centerX + offset, storiesY + 48, 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.font = '18px InstagramBold'
    ctx.fillText(label, centerX, storiesY + 112)
  })

  const gridY = storiesY + 150
  ctx.strokeStyle = '#292a2e'
  ctx.beginPath()
  ctx.moveTo(0, gridY)
  ctx.lineTo(canvas.width, gridY)
  ctx.stroke()
  const tileSize = (canvas.width - 8) / 3
  const tileColors = [
    ['#8c5b48', '#d8a36b'],
    ['#455b72', '#8ca8b5'],
    ['#655b78', '#c29cbe']
  ]
  tileColors.forEach((colors, index) => {
    const x = index * (tileSize + 4)
    const tile = ctx.createLinearGradient(x, gridY, x + tileSize, gridY + tileSize)
    tile.addColorStop(0, colors[0])
    tile.addColorStop(1, colors[1])
    ctx.fillStyle = tile
    ctx.fillRect(x, gridY + 4, tileSize, tileSize)
    ctx.fillStyle = 'rgba(255,255,255,0.16)'
    ctx.beginPath()
    ctx.arc(x + tileSize / 2, gridY + tileSize / 2, tileSize * 0.22, 0, Math.PI * 2)
    ctx.fill()
  })

  return canvas.toBuffer('image/png')
}
module.exports = { fakeigprofile }