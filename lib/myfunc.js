const axios = require('axios')
const Jimp = require('jimp')
const moment = require('moment-timezone')
const util = require('util')
const { sizeFormatter } = require('human-readable')
const { proto, getContentType, areJidsSameUser, generateWAMessage } = require('lilys-baileys')

const formatp = sizeFormatter({
	std: 'JEDEC',
	decimalPlaces: 2,
	keepTrailingZeroes: false,
	render: (literal, symbol) => `${literal} ${symbol}B`
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function unwrapMessage(message) {
	let content = message || {}
	while (content && typeof content === 'object') {
		if (content.editedMessage?.message?.protocolMessage?.editedMessage) {
			content = content.editedMessage.message.protocolMessage.editedMessage
			continue
		}
		const wrapper = [
			'ephemeralMessage',
			'viewOnceMessage',
			'viewOnceMessageV2',
			'viewOnceMessageV2Extension',
			'documentWithCaptionMessage',
			'deviceSentMessage',
			'editedMessage',
			'associatedChildMessage'
		].find(key => content[key]?.message)
		if (!wrapper) break
		content = content[wrapper].message
	}
	return content
}

function jidFor(conn, jid) {
	if (!jid) return ''
	try {
		return typeof conn.decodeJid === 'function' ? conn.decodeJid(jid) : jid
	} catch {
		return jid
	}
}

function smsg(conn, message, store) {
	if (!message) return message

	const key = message.key || {}
	const chat = key.remoteJid || ''
	message.id = key.id || message.id || ''
	message.chat = chat
	message.fromMe = Boolean(key.fromMe)
	message.isGroup = chat.endsWith('@g.us')
	message.isBaileys = message.id.startsWith('BAE5') && message.id.length === 16
	message.sender = jidFor(conn, message.fromMe ? conn.user?.id : key.participant || message.participant || chat)
	if (!message.fromMe && !message.isGroup && typeof message.sender === 'string' && message.sender.endsWith('@lid')) {
		const resolvedPn = key.senderPn || (typeof conn.findJidByLid === 'function' ? conn.findJidByLid(message.sender) : null)
		if (resolvedPn) message.sender = jidFor(conn, resolvedPn)
	}
	if (message.isGroup) message.participant = jidFor(conn, key.participant || message.participant || '')

	if (!message.message) return message

	message.message = unwrapMessage(message.message)
	message.mtype = getContentType(message.message) || Object.keys(message.message)[0]
	message.msg = message.message[message.mtype] || {}
	const contextInfo = message.msg.contextInfo || {}
	message.mentionedJid = contextInfo.mentionedJid || []
	message.body = message.message.conversation || message.msg.text || message.msg.caption ||
		message.msg.contentText || message.msg.selectedDisplayText || message.msg.title ||
		message.msg.singleSelectReply?.selectedRowId || message.msg.selectedButtonId || ''
	message.text = message.body

	if (contextInfo.quotedMessage) {
		const quotedMessage = unwrapMessage(contextInfo.quotedMessage)
		const quotedType = getContentType(quotedMessage) || Object.keys(quotedMessage)[0]
		const quotedPayload = quotedMessage[quotedType] || {}
		const quoted = {
			...quotedPayload,
			id: contextInfo.stanzaId || '',
			chat: contextInfo.remoteJid || chat,
			sender: jidFor(conn, contextInfo.participant || ''),
			mtype: quotedType,
			msg: quotedPayload,
			message: quotedMessage,
			mentionedJid: contextInfo.mentionedJid || []
		}
		quoted.fromMe = quoted.sender === jidFor(conn, conn.user?.id)
		quoted.isBaileys = quoted.id.startsWith('BAE5') && quoted.id.length === 16
		quoted.text = quotedPayload.text || quotedPayload.caption || quotedPayload.conversation ||
			quotedPayload.contentText || quotedPayload.selectedDisplayText || quotedPayload.title || ''
		quoted.fakeObj = proto.WebMessageInfo.fromObject({
			key: {
				remoteJid: quoted.chat,
				fromMe: quoted.fromMe,
				id: quoted.id,
				...(message.isGroup ? { participant: quoted.sender } : {})
			},
			message: contextInfo.quotedMessage
		})
		quoted.delete = () => conn.sendMessage(quoted.chat, { delete: quoted.fakeObj.key })
		quoted.copyNForward = (jid, forceForward = false, options = {}) =>
			conn.copyNForward(jid, quoted.fakeObj, forceForward, options)
		quoted.download = () => conn.downloadMediaMessage(quoted)
		message.quoted = quoted
		message.getQuotedObj = message.getQuotedMessage = async () => {
			if (!quoted.id || !store?.loadMessage) return false
			const storedMessage = await store.loadMessage(chat, quoted.id, conn)
			return smsg(conn, storedMessage, store)
		}
	} else {
		message.quoted = null
	}

	if (message.msg.url || /image|video|audio|sticker|document/i.test(message.mtype)) {
		message.download = () => conn.downloadMediaMessage(message)
	}
	message.reply = (text, chatId = chat, options = {}) => {
		if (Buffer.isBuffer(text) && typeof conn.sendMedia === 'function') {
			return conn.sendMedia(chatId, text, 'file', '', message, options)
		}
		const content = Buffer.isBuffer(text)
			? { document: text, mimetype: 'application/octet-stream', fileName: 'file.bin' }
			: { text: String(text) }
		return conn.sendMessage(chatId, content, { quoted: message, ...options })
	}
	message.copy = () => smsg(conn, proto.WebMessageInfo.fromObject(proto.WebMessageInfo.toObject(message)), store)
	message.copyNForward = (jid = chat, forceForward = false, options = {}) =>
		conn.copyNForward(jid, message, forceForward, options)

	if (typeof generateWAMessage === 'function') {
		conn.appenTextMessage = async (text, chatUpdate = {}) => {
			const generated = await generateWAMessage(chat, { text, mentions: message.mentionedJid }, {
				userJid: conn.user.id,
				quoted: message.quoted?.fakeObj
			})
			generated.key.fromMe = typeof areJidsSameUser === 'function'
				? areJidsSameUser(message.sender, conn.user.id)
				: message.sender === conn.user.id
			generated.key.id = key.id
			generated.pushName = message.pushName
			if (message.isGroup) generated.participant = message.sender
			conn.ev.emit('messages.upsert', {
				...chatUpdate,
				messages: [proto.WebMessageInfo.fromObject(generated)],
				type: 'append'
			})
		}
	}

	return message
}

async function getBuffer(url, options = {}) {
	if (Buffer.isBuffer(url)) return url
	const response = await axios({ method: 'get', url, responseType: 'arraybuffer', ...options })
	return Buffer.from(response.data)
}

async function fetchJson(url, options = {}) {
	const response = await axios({
		method: 'get',
		url,
		headers: { 'User-Agent': 'Mozilla/5.0' },
		...options
	})
	return response.data
}

function bytesToSize(bytes, decimals = 2) {
	if (!Number.isFinite(bytes) || bytes < 0) return '0 Bytes'
	if (bytes === 0) return '0 Bytes'
	const units = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB']
	const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
	return `${parseFloat((bytes / 1024 ** index).toFixed(Math.max(0, decimals)))} ${units[index]}`
}

function getSizeMedia(source) {
	if (Buffer.isBuffer(source)) return Promise.resolve(bytesToSize(source.length, 3))
	if (typeof source === 'string' && /^https?:\/\//i.test(source)) {
		return axios.head(source).then(response => bytesToSize(Number(response.headers['content-length']) || 0, 3))
	}
	return Promise.reject(new TypeError('Expected an image buffer or HTTP URL'))
}

async function generateProfilePicture(buffer) {
	const image = await Jimp.read(buffer)
	const profile = image.clone().scaleToFit(720, 720)
	const jpeg = await profile.getBufferAsync(Jimp.MIME_JPEG)
	return { img: jpeg, preview: jpeg }
}

async function reSize(buffer, width, height) {
	const image = await Jimp.read(buffer)
	return image.resize(width, height).getBufferAsync(Jimp.MIME_JPEG)
}

function clockString(milliseconds) {
	const totalSeconds = Math.max(0, Math.floor(Number(milliseconds) / 1000) || 0)
	const hours = Math.floor(totalSeconds / 3600)
	const minutes = Math.floor(totalSeconds / 60) % 60
	const seconds = totalSeconds % 60
	return [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':')
}

function runtime(seconds) {
	const total = Math.max(0, Math.floor(Number(seconds) || 0))
	const days = Math.floor(total / 86400)
	const hours = Math.floor(total % 86400 / 3600)
	const minutes = Math.floor(total % 3600 / 60)
	const remainder = total % 60
	return [days && `${days} days`, hours && `${hours} hours`, minutes && `${minutes} minutes`, `${remainder} seconds`]
		.filter(Boolean).join(' ')
}

function tanggal(value) {
	return moment(value).tz('Asia/Jakarta').locale('id').format('dddd, D - MMMM - YYYY')
}

function getTime(format, date) {
	return (date ? moment(date) : moment()).tz('Asia/Jakarta').locale('id').format(format)
}

const isUrl = value => typeof value === 'string' && /https?:\/\//i.test(value) ? value.match(/https?:\/\/[^\s]+/gi) : null
const parseMention = (text = '') => [...String(text).matchAll(/@([0-9]{5,16}|0)/g)].map(match => `${match[1]}@s.whatsapp.net`)
const getRandom = extension => `${Math.floor(Math.random() * 10000)}${extension || ''}`
const jsonformat = value => JSON.stringify(value, null, 2)
const format = (...args) => util.format(...args)
const generateMessageTag = epoch => `${Math.floor(Date.now() / 1000)}${epoch ? `.--${epoch}` : ''}`

module.exports = {
	smsg,
	isUrl,
	generateMessageTag,
	getBuffer,
	getSizeMedia,
	fetchJson,
	delay: sleep,
	sleep,
	await: sleep,
	clockString,
	parseMention,
	formatp,
	tanggal,
	getTime,
	runtime,
	jsonformat,
	format,
	reSize,
	generateProfilePicture,
	getRandom,
	bytesToSize
}
