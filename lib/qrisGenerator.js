'use strict'

const QRCode = require('qrcode')

function calculateCrc16(value) {
	let crc = 0xffff
	for (const byte of Buffer.from(value, 'ascii')) {
		crc ^= byte << 8
		for (let bit = 0; bit < 8; bit++) {
			crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1
			crc &= 0xffff
		}
	}
	return crc.toString(16).toUpperCase().padStart(4, '0')
}

function encodeField(id, value) {
	const text = String(value)
	if (!/^\d{2}$/.test(id) || !/^[\x20-\x7E]*$/.test(text) || text.length > 99) {
		throw new TypeError(`Invalid QRIS field ${id}`)
	}
	return `${id}${String(text.length).padStart(2, '0')}${text}`
}

function parseFields(payload) {
	const fields = []
	let offset = 0
	while (offset < payload.length) {
		if (offset + 4 > payload.length) throw new Error('QRIS payload has a truncated field header')
		const id = payload.slice(offset, offset + 2)
		const lengthText = payload.slice(offset + 2, offset + 4)
		if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(lengthText)) {
			throw new Error(`QRIS payload has an invalid field at offset ${offset}`)
		}
		const length = Number(lengthText)
		const value = payload.slice(offset + 4, offset + 4 + length)
		if (value.length !== length) throw new Error(`QRIS field ${id} is truncated`)
		fields.push({ id, value })
		offset += 4 + length
	}
	return fields
}

function generateDynamicQris(staticPayload, amount) {
	const value = String(staticPayload || '').trim()
	const numericAmount = Number(amount)
	if (!value) throw new TypeError('Static QRIS payload is required')
	if (!Number.isSafeInteger(numericAmount) || numericAmount < 1) {
		throw new TypeError('QRIS amount must be a positive safe integer')
	}

	let payload = value
	const crcMatch = payload.match(/63(04)([0-9A-Fa-f]{4})$/)
	if (crcMatch) {
		const suppliedCrc = crcMatch[2].toUpperCase()
		const calculatedCrc = calculateCrc16(payload.slice(0, -4))
		if (suppliedCrc !== calculatedCrc) throw new Error('Static QRIS checksum is invalid')
		payload = payload.slice(0, -8)
	}

	const fields = parseFields(payload).filter(field => field.id !== '54' && field.id !== '63')
	if (!fields.some(field => field.id === '00')) throw new Error('Static QRIS is missing the payload format indicator')
	if (!fields.some(field => field.id === '53')) throw new Error('Static QRIS is missing the currency code')

	const pointOfInitiation = fields.find(field => field.id === '01')
	if (pointOfInitiation) pointOfInitiation.value = '12'
	else fields.push({ id: '01', value: '12' })
	fields.push({ id: '54', value: String(numericAmount) })
	fields.sort((left, right) => Number(left.id) - Number(right.id))

	const dynamicPayload = fields.map(field => encodeField(field.id, field.value)).join('') + '6304'
	return dynamicPayload + calculateCrc16(dynamicPayload)
}

async function generateQrisImageBuffer(payload) {
	if (typeof payload !== 'string' || !payload.trim()) {
		throw new TypeError('QRIS payload is required')
	}
	return QRCode.toBuffer(payload, {
		type: 'png',
		errorCorrectionLevel: 'M',
		margin: 2,
		width: 512
	})
}

module.exports = { generateDynamicQris, generateQrisImageBuffer }
