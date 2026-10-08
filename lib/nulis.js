'use strict'

const path = require('path')
const { createCanvas, loadImage, registerFont } = require('./canvas')

const fontPath = path.join(process.cwd(), 'data', 'assets', 'Indie-Flower.ttf')
const folioImagePath = path.join(__dirname, '..', 'src', 'nulis', 'images', 'folio')
registerFont(fontPath, { family: 'Indie' })

const PAGE_WIDTH = 1200
const PAGE_HEIGHT = 1600
const LEFT_MARGIN = 150
const RIGHT_MARGIN = 100
const TOP_MARGIN = 135
const LINE_HEIGHT = 52
const FOLIO_FONT_SIZE = 32
const FOLIO_LINE_HEIGHT = 38
const BOTTOM_MARGIN = 120

function wrapParagraph(context, paragraph, maxWidth) {
	const words = paragraph.split(/\s+/).filter(Boolean)
	const lines = []
	let line = ''

	for (const word of words) {
		const candidate = line ? `${line} ${word}` : word
		if (line && context.measureText(candidate).width > maxWidth) {
			lines.push(line)
			line = word
		} else {
			line = candidate
		}
	}

	if (line) lines.push(line)
	return lines
}

async function drawPage(lines, pageNumber, mode) {
	const canvas = createCanvas(PAGE_WIDTH, PAGE_HEIGHT)
	const context = canvas.getContext('2d')
	if (mode === 'buku') {
		context.fillStyle = '#fff9e8'
		context.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT)
		context.strokeStyle = '#d8c9a8'
		context.lineWidth = 2
		for (let y = TOP_MARGIN + 12; y < PAGE_HEIGHT - BOTTOM_MARGIN; y += LINE_HEIGHT) {
			context.beginPath()
			context.moveTo(65, y)
			context.lineTo(PAGE_WIDTH - 55, y)
			context.stroke()
		}
		context.strokeStyle = '#e6a4a4'
		context.lineWidth = 3
		context.beginPath()
		context.moveTo(LEFT_MARGIN - 35, 70)
		context.lineTo(LEFT_MARGIN - 35, PAGE_HEIGHT - 75)
		context.stroke()
	} else {
		const folioSide = pageNumber % 2 === 1 ? 'sebelumkiri.jpg' : 'sebelumkanan.jpg'
		const paper = await loadImage(path.join(folioImagePath, folioSide))
		context.drawImage(paper, 0, 0, PAGE_WIDTH, PAGE_HEIGHT)
	}

	context.fillStyle = '#343434'
	const isBook = mode === 'buku'
	const fontSize = isBook ? 42 : FOLIO_FONT_SIZE
	const lineHeight = isBook ? LINE_HEIGHT : FOLIO_LINE_HEIGHT
	context.font = `${fontSize}px Indie, cursive`
	context.textBaseline = 'alphabetic'
	lines.forEach((line, index) => {
		context.fillText(line, LEFT_MARGIN, TOP_MARGIN + index * lineHeight)
	})

	context.fillStyle = '#8a8a8a'
	context.font = '22px sans-serif'
	context.textAlign = 'right'
	context.fillText(String(pageNumber), PAGE_WIDTH - 70, PAGE_HEIGHT - 50)

	return canvas.toBuffer('image/png')
}

async function renderNulis(text, mode = 'folio') {
	const content = String(text || '').trim()
	if (!content) throw new TypeError('Text to render is required')
	if (content.length > 12000) throw new RangeError('Text is too long to render')

	const normalizedMode = mode === 'buku' ? 'buku' : 'folio'
	const isBook = normalizedMode === 'buku'
	const fontSize = isBook ? 42 : FOLIO_FONT_SIZE
	const lineHeight = isBook ? LINE_HEIGHT : FOLIO_LINE_HEIGHT
	const measureCanvas = createCanvas(PAGE_WIDTH, PAGE_HEIGHT)
	const context = measureCanvas.getContext('2d')
	context.font = `${fontSize}px Indie, cursive`

	const availableWidth = PAGE_WIDTH - LEFT_MARGIN - RIGHT_MARGIN
	const maxLines = Math.floor((PAGE_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN) / lineHeight)
	const wrappedLines = content.split(/\r?\n/).flatMap(paragraph => {
		const lines = wrapParagraph(context, paragraph, availableWidth)
		return lines.length ? lines : ['']
	})

	const buffers = []
	for (let offset = 0; offset < wrappedLines.length; offset += maxLines) {
		buffers.push(await drawPage(wrappedLines.slice(offset, offset + maxLines), buffers.length + 1, normalizedMode))
	}

	return { buffers }
}

module.exports = { renderNulis }
