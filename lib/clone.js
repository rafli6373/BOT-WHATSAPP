require('./patchBaileys')
require('../settings')
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  generateForwardMessageContent,
  generateWAMessageFromContent,
  downloadContentFromMessage,
  makeInMemoryStore,
  makeCacheableSignalKeyStore,
  jidDecode,
  proto
} = require('lilys-baileys')
const fs = require('fs')
const pino = require('pino')
const chalk = require('chalk')
const path = require('path')
const axios = require('axios')
const { randomBytes } = require('crypto')
const NodeCache = require('node-cache')
const FileType = require('file-type')
const PhoneNumber = require('awesome-phonenumber')
const {
  imageToWebp,
  videoToWebp,
  writeExifImg,
  writeExifVid,
  writeExif
} = require('../lib/exif')
const { installSoundStickerCodec } = require('./soundSticker')
const { fetchLatestWaVersion, clearWaVersionCache } = require('./waVersion')
const { createEphemeralTracker } = require('./ephemeral')
installSoundStickerCodec()
const {
  getBuffer,
  smsg
} = require('../lib/myfunc')

let usePairingCode = true
const client = {}
const intentionalStop = new Set()
const reconnectTimers = new Map()

function normalizeSessionId(jidOrNum = '') {
  return String(jidOrNum || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
}

function resolveSessionId(Furina, m) {
  let rawSender = m?.sender || m?.key?.participant || m?.key?.remoteJid || ''
  if (typeof rawSender === 'string' && rawSender.endsWith('@lid')) {
    rawSender = Furina?.findJidByLid?.(rawSender) || m?.key?.senderPn || rawSender
  }
  return normalizeSessionId(rawSender)
}

function clearReconnectTimer(sessionId) {
  const timer = reconnectTimers.get(sessionId)
  if (timer) {
    clearTimeout(timer)
    reconnectTimers.delete(sessionId)
  }
}

const jadibot = async (Furina, m, from) => {
  const sessionId = resolveSessionId(Furina, m)
  if (!sessionId) {
    return Furina.sendMessage(from, {
      text: 'Gagal membaca nomor pengirim untuk jadibot. Coba lagi.'
    }, { quoted: m })
  }

  if (client[sessionId]) {
    return Furina.sendMessage(from, {
      text: 'Kamu sudah jadibot sebelumnya!'
    }, {
      quoted: m
    })
  }

  intentionalStop.delete(sessionId)
  clearReconnectTimer(sessionId)

  const sessionPath = path.join(__dirname, '..', 'database', 'rentbot', sessionId)
  fs.mkdirSync(sessionPath, { recursive: true })
  const {
    state,
    saveCreds
  } = await useMultiFileAuthState(sessionPath)

  const sockStore = makeInMemoryStore({
    logger: pino().child({
      level: 'silent',
      stream: 'store'
    })
  })
  const msgRetryCounterCache = new NodeCache()
  const sentMessages = new Map()
  const botSentIds = new Set()
  const lidMap = new Map()
  const MAX_SENT_CACHE = 500
  const MAX_SENT_IDS = 1000
  const MAX_STORE_MSGS_PER_CHAT = 100

  function rememberBotSentId(id) {
    if (!id) return
    botSentIds.add(id)
    if (botSentIds.size > MAX_SENT_IDS) {
      const oldest = botSentIds.values().next().value
      if (oldest !== undefined) botSentIds.delete(oldest)
    }
  }

  function cacheSentMessage(id, message) {
    if (!id || !message) return
    sentMessages.set(id, message)
    if (sentMessages.size > MAX_SENT_CACHE) {
      const oldest = sentMessages.keys().next().value
      if (oldest !== undefined) sentMessages.delete(oldest)
    }
  }

  function trimStoreMessages(messages = []) {
    for (const message of messages) {
      const jid = message?.key?.remoteJid
      const stored = jid && sockStore.messages[jid]
      if (!stored || stored.array.length <= MAX_STORE_MSGS_PER_CHAT) continue
      let excess = stored.array.length - MAX_STORE_MSGS_PER_CHAT
      stored.filter(() => {
        if (excess > 0) {
          excess--
          return false
        }
        return true
      })
    }
  }

  let pairingCodeRequested = false

  try {
    async function connectToWhatsApp() {
      if (intentionalStop.has(sessionId)) return null

      const { version: waVersion, source: waVersionSource } = await fetchLatestWaVersion()
      console.log(chalk.cyan(`[JADIBOT:${sessionId}] Menggunakan WA Web v${waVersion.join('.')} (${waVersionSource})`))

      const ephemeralTracker = createEphemeralTracker()
      const sock = makeWASocket({
        version: waVersion,
        logger: pino({
          level: 'silent'
        }),
        printQRInTerminal: !usePairingCode,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' }).child({ level: 'fatal' }))
        },
        browser: ['Android', 'Chrome', '114.0.5735.196'],
        patchMessageBeforeSending: (message) => {
          const requiresPatch = !!(
            message.buttonsMessage ||
            message.templateMessage ||
            message.listMessage
          )
          if (requiresPatch) {
            message = {
              viewOnceMessage: {
                message: {
                  messageContextInfo: {
                    deviceListMetadataVersion: 2,
                    deviceListMetadata: {}
                  },
                  ...message
                }
              }
            }
          }
          return ephemeralTracker.patchOutgoingMessage(message)
        },
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        emitOwnEvents: false,
        fireInitQueries: true,
        generateHighQualityLinkPreview: false,
        syncFullHistory: false,
        markOnlineOnConnect: true,
        getMessage: async (key) => {
          if (key?.id && sentMessages.has(key.id)) {
            return sentMessages.get(key.id)
          }
          if (sockStore && key?.id) {
            if (key.remoteJid) {
              const msg = await sockStore.loadMessage(key.remoteJid, key.id)
              if (msg?.message) return msg.message
            }
            for (const list of Object.values(sockStore.messages || {})) {
              const found = list?.get?.(key.id)
              if (found?.message) return found.message
            }
          }
          return undefined
        },
        msgRetryCounterCache,
        defaultQueryTimeoutMs: 60000
      })

      ephemeralTracker.attachSocket(sock)
      sock.ephemeralTracker = ephemeralTracker
      client[sessionId] = sock
      sock.isJadibot = true
      sock.jadibotOwner = `${sessionId}@s.whatsapp.net`
      sock.lidMap = lidMap
      sock.findJidByLid = (lid) => lidMap.get(lid) || null

      // Wrap sendMessage & relayMessage agar:
      // 1) Setiap balasan jadibot tercatat di botSentIds (mencegah infinite loop saat fromMe aktif)
      // 2) Setiap balasan tersimpan di sentMessages (untuk menangani retry receipt E2E di Private Chat)
      // 3) Pesan sementara (disappearing messages) otomatis mengikuti durasi grup/chat
      const _sendMessage = sock.sendMessage.bind(sock)
      sock.sendMessage = async (jid, content, options = {}) => {
        const opts = { ...options }
        if (!opts.messageId) {
          opts.messageId = randomBytes(16).toString('hex').toUpperCase()
        }
        rememberBotSentId(opts.messageId)
        if (content && content.text && !opts.userAgent) {
          opts.userAgent = 'WhatsApp/2.23.13.76 A'
        }
        const expInfo = await ephemeralTracker.resolveExpiration(jid, opts, content)
        if (expInfo.duration > 0) {
          opts.ephemeralExpiration = expInfo.duration
        }
        const sent = await ephemeralTracker.runWithExpiration(jid, expInfo, () => _sendMessage(jid, content, opts))
        if (content && typeof content === 'object' && 'disappearingMessagesInChat' in content) {
          const val = content.disappearingMessagesInChat === true ? 604800 : Number(content.disappearingMessagesInChat || 0)
          ephemeralTracker.setChatExpiration(jid, val, Math.floor(Date.now() / 1000), true)
        }
        if (sent?.message && expInfo.duration > 0) {
          ephemeralTracker.injectExpirationIntoMessage(sent.message, expInfo.duration, expInfo.settingTimestamp)
        }
        if (sent?.key?.id) {
          rememberBotSentId(sent.key.id)
          if (sent.message) cacheSentMessage(sent.key.id, sent.message)
        }
        return sent
      }

      const _relayMessage = sock.relayMessage.bind(sock)
      sock.relayMessage = async (jid, message, options = {}) => {
        const opts = { ...options }
        if (!opts.messageId) {
          opts.messageId = randomBytes(16).toString('hex').toUpperCase()
        }
        rememberBotSentId(opts.messageId)
        const expInfo = await ephemeralTracker.resolveExpiration(jid, opts)
        if (message && expInfo.duration > 0) {
          ephemeralTracker.injectExpirationIntoMessage(message, expInfo.duration, expInfo.settingTimestamp)
        }
        cacheSentMessage(opts.messageId, message)
        const result = await ephemeralTracker.runWithExpiration(jid, expInfo, () => _relayMessage(jid, message, opts))
        if (result?.message && expInfo.duration > 0) {
          ephemeralTracker.injectExpirationIntoMessage(result.message, expInfo.duration, expInfo.settingTimestamp)
        }
        if (result?.key?.id) {
          rememberBotSentId(result.key.id)
          if (result.message) cacheSentMessage(result.key.id, result.message)
        }
        return result
      }

      if (usePairingCode && !state.creds.registered && !pairingCodeRequested) {
        pairingCodeRequested = true
        setTimeout(async () => {
          try {
            if (client[sessionId] !== sock || state.creds.registered || intentionalStop.has(sessionId)) return
            let code = await sock.requestPairingCode(sessionId)
            code = code?.match(/.{1,4}/g)?.join('-') || code
            let txt = `*[ JADIBOT - CLONE ]*\nKode: ${code}\n\nMasukan kode ke Perangkat tertaut.`
            await Furina.sendMessage(from, { text: txt }, { quoted: m })
          } catch (err) {
            console.error('[JADIBOT] Gagal meminta kode pairing:', err)
            await Furina.sendMessage(from, {
              text: 'Gagal membuat kode pairing. Silakan coba lagi.'
            }, { quoted: m })
          }
        }, 2000)
      }

      sockStore.bind(sock.ev)
      sock.ev.on('creds.update', saveCreds)
      sock.ev.on('messages.upsert', ({ messages }) => trimStoreMessages(messages))
      sock.ev.on('messaging-history.set', ({ messages }) => trimStoreMessages(messages))

      sock.decodeJid = (jid) => {
        if (!jid) return jid
        if (/:\d+@/gi.test(jid)) {
          let decode = jidDecode(jid) || {}
          return (decode.user && decode.server && decode.user + '@' + decode.server) || jid
        } else return jid
      }

      sock.ev.on('chats.phoneNumberShare', ({ lid, jid }) => {
        if (lid && jid) {
          lidMap.set(lid, sock.decodeJid(jid))
        }
      })

      const recordContacts = (contacts = []) => {
        for (let contact of contacts) {
          if (!contact) continue
          let id = sock.decodeJid(contact.id)
          if (contact.lid && id && id.endsWith('@s.whatsapp.net')) {
            lidMap.set(sock.decodeJid(contact.lid), id)
          }
          if (sockStore && sockStore.contacts && id) {
            sockStore.contacts[id] = {
              id,
              name: contact.notify || contact.name || sockStore.contacts[id]?.name
            }
          }
        }
      }
      sock.ev.on('contacts.update', recordContacts)
      sock.ev.on('contacts.upsert', recordContacts)

      sock.ev.on('messages.upsert', async chatUpdate => {
        try {
          const messages = Array.isArray(chatUpdate?.messages) ? chatUpdate.messages : []
          for (const mek of messages) {
            if (!mek || !mek.message) continue
            if (mek.key?.remoteJid === 'status@broadcast') continue

            const msgId = mek.key?.id
            // Abaikan pesan balasan yang dikirim oleh jadibot ini sendiri (cegah infinite loop),
            // tetapi tetap proses pesan manual dari HP pemilik jadibot (fromMe: true)!
            if (msgId && (botSentIds.has(msgId) || (mek.key?.fromMe && msgId.startsWith('BAE5') && msgId.length === 16))) {
              continue
            }

            // Lewati riwayat pesan offline lama saat reconnect (> 60 detik)
            const msgTs = Number(mek.messageTimestamp || 0)
            if (chatUpdate.type === 'append' && msgTs > 0 && (Math.floor(Date.now() / 1000) - msgTs) > 60) {
              continue
            }

            // Simpan mapping LID -> PN jika tersedia
            if (mek.key?.remoteJidAlt && mek.key?.remoteJid &&
              mek.key.remoteJidAlt.endsWith('@lid') && mek.key.remoteJid.endsWith('@s.whatsapp.net')) {
              lidMap.set(sock.decodeJid(mek.key.remoteJidAlt), sock.decodeJid(mek.key.remoteJid))
            }

            if (!sock.public && !mek.key?.fromMe) continue

            const serialized = smsg(sock, mek, sockStore)
            if (!serialized || !serialized.chat || !serialized.mtype) continue
            if (serialized.mtype === 'protocolMessage' || serialized.mtype === 'senderKeyDistributionMessage') continue

            if (!serialized.isGroup && serialized.body) {
              console.log(`[JADIBOT:${sessionId}] PC ${serialized.fromMe ? 'SELF->' : 'IN<-'} chat=${serialized.chat} sender=${serialized.sender} type=${serialized.mtype} text=${String(serialized.body).slice(0, 80)}`)
            }

            await require('../Furina')(sock, serialized, { ...chatUpdate, messages: [mek] }, sockStore)
          }
        } catch (err) {
          console.error(`[JADIBOT:${sessionId}] Error memproses pesan:`, err)
        }
      })

      sock.getName = (jid, withoutContact = false) => {
        const id = sock.decodeJid(jid)
        withoutContact = sock.withoutContact || withoutContact
        let v
        if (id && id.endsWith('@g.us')) return new Promise(async (resolve) => {
          v = sockStore.contacts[id] || {}
          if (!(v.name || v.subject)) v = await sock.groupMetadata(id).catch(() => ({})) || {}
          resolve(v.name || v.subject || PhoneNumber('+' + id.replace('@s.whatsapp.net', '')).getNumber('international'))
        })
        else v = id === '0@s.whatsapp.net' ? {
          id,
          name: 'WhatsApp'
        } : id === sock.decodeJid(sock.user?.id) ?
          (sock.user || {}) :
          (sockStore.contacts[id] || {})
        return (withoutContact ? '' : v.name) || v.subject || v.verifiedName || PhoneNumber('+' + String(jid || '').replace(/@.*/, '')).getNumber('international')
      }

      sock.parseMention = (text = '') => {
        return [...String(text || '').matchAll(/@([0-9]{5,16}|0)/g)].map(v => v[1] + '@s.whatsapp.net')
      }

      sock.sendContact = async (jid, kon, quoted = '', opts = {}) => {
        let list = []
        for (let i of kon) {
          list.push({
            displayName: await sock.getName(i + '@s.whatsapp.net'),
            vcard: `BEGIN:VCARD\nVERSION:3.0\nN:${await sock.getName(i + '@s.whatsapp.net')}\nFN:${await sock.getName(i + '@s.whatsapp.net')}\nitem1.TEL;waid=${i}:${i}\nitem1.X-ABLabel:Ponsel\nitem2.EMAIL;type=INTERNET:paymira@gmail.com\nitem2.X-ABLabel:Email\nitem3.URL:https://bit.ly/420u6GX\nitem3.X-ABLabel:Instagram\nitem4.ADR:;;Indonesia;;;;\nitem4.X-ABLabel:Region\nEND:VCARD`
          })
        }
        return sock.sendMessage(jid, {
          contacts: {
            displayName: `${list.length} Kontak`,
            contacts: list
          },
          ...opts
        }, {
          quoted
        })
      }

      sock.setStatus = (status) => {
        sock.query({
          tag: 'iq',
          attrs: {
            to: '@s.whatsapp.net',
            type: 'set',
            xmlns: 'status'
          },
          content: [{
            tag: 'status',
            attrs: {},
            content: Buffer.from(status, 'utf-8')
          }]
        })
        return status
      }

      sock.public = true
      sock.serializeM = (msg) => smsg(sock, msg, sockStore)

      sock.sendFile = async (jid, filePath, filename = '', caption = '', quoted, ptt = false, options = {}) => {
        let type = await sock.getFile(filePath, true)
        let {
          res,
          data: file,
          filename: pathFile
        } = type
        if ((res && res.status !== 200) || file.length <= 65536) {
          try {
            throw {
              json: JSON.parse(file.toString())
            }
          } catch (e) {
            if (e.json) throw e.json
          }
        }
        let opt = {
          filename
        }
        if (quoted) opt.quoted = quoted
        if (!type) options.asDocument = true
        let mtype = ''
        let mimetype = type.mime
        if (/webp/.test(type.mime) || (/image/.test(type.mime) && options.asSticker)) mtype = 'sticker'
        else if (/image/.test(type.mime) || (/webp/.test(type.mime) && options.asImage)) mtype = 'image'
        else if (/video/.test(type.mime)) mtype = 'video'
        else if (/audio/.test(type.mime)) {
          mtype = 'audio'
          mimetype = 'audio/ogg; codecs=opus'
        } else mtype = 'document'
        if (options.asDocument) mtype = 'document'

        delete options.asSticker
        delete options.asLocation
        delete options.asVideo
        delete options.asDocument
        delete options.asImage

        let message = {
          ...options,
          caption,
          ptt,
          [mtype]: {
            url: pathFile
          },
          mimetype,
          fileName: filename || (pathFile ? pathFile.split(/[\\/]/).pop() : 'file')
        }
        let sentMsg
        try {
          sentMsg = await sock.sendMessage(jid, message, {
            ...opt,
            ...options
          })
        } catch (err) {
          sentMsg = null
        } finally {
          if (!sentMsg) sentMsg = await sock.sendMessage(jid, {
            ...message,
            [mtype]: file
          }, {
            ...opt,
            ...options
          })
          file = null
          return sentMsg
        }
      }

      sock.sendFileUrl = async (jid, url, caption, quoted, options = {}) => {
        let mime = ''
        let res = await axios.head(url)
        mime = res.headers['content-type']
        if (mime.split('/')[1] === 'gif') {
          return sock.sendMessage(jid, {
            video: await getBuffer(url),
            caption: caption,
            gifPlayback: true,
            ...options
          }, {
            quoted: quoted,
            ...options
          })
        }
        if (mime === 'application/pdf') {
          return sock.sendMessage(jid, {
            document: await getBuffer(url),
            mimetype: 'application/pdf',
            caption: caption,
            ...options
          }, {
            quoted: quoted,
            ...options
          })
        }
        if (mime === 'image/webp') {
          return sock.sendMessage(jid, {
            sticker: await getBuffer(url),
            ...options
          }, {
            quoted: quoted,
            ...options
          })
        }
        if (mime.split('/')[0] === 'image') {
          return sock.sendMessage(jid, {
            image: await getBuffer(url),
            caption: caption,
            ...options
          }, {
            quoted: quoted,
            ...options
          })
        }
        if (mime.split('/')[0] === 'video') {
          return sock.sendMessage(jid, {
            video: await getBuffer(url),
            caption: caption,
            mimetype: 'video/mp4',
            ...options
          }, {
            quoted: quoted,
            ...options
          })
        }
        if (mime.split('/')[0] === 'audio') {
          return sock.sendMessage(jid, {
            audio: await getBuffer(url),
            caption: caption,
            mimetype: 'audio/mpeg',
            ...options
          }, {
            quoted: quoted,
            ...options
          })
        }
      }

      sock.sendTextWithMentions = async (jid, text, quoted, options = {}) => sock.sendMessage(jid, {
        text: text,
        mentions: [...String(text || '').matchAll(/@(\d{0,16})/g)].map(v => v[1] + '@s.whatsapp.net'),
        ...options
      }, {
        quoted
      })

      sock.getFile = async (PATH, returnAsFilename) => {
        let res, filename
        let data = Buffer.isBuffer(PATH) ? PATH :
          /^data:.*?\/.*?;base64,/i.test(PATH) ? Buffer.from(PATH.split`,`[1], 'base64') :
          /^https?:\/\//.test(PATH) ? await getBuffer(PATH) :
          fs.existsSync(PATH) ? (filename = PATH, fs.readFileSync(PATH)) :
          typeof PATH === 'string' ? Buffer.from(PATH) : Buffer.alloc(0)
        if (!Buffer.isBuffer(data)) throw new TypeError('Result is not a buffer')
        let type = await FileType.fromBuffer(data) || {
          mime: 'application/octet-stream',
          ext: 'bin'
        }
        if (data && returnAsFilename && !filename) {
          const tempDir = path.join(__dirname, '..', 'temp')
          if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true })
          filename = path.join(tempDir, `jadibot_${Date.now()}.${type.ext}`)
          await fs.promises.writeFile(filename, data)
        }
        return {
          res,
          filename,
          ...type,
          data
        }
      }

      sock.sendImage = async (jid, imgPath, caption = '', quoted = '', options) => {
        let buffer = Buffer.isBuffer(imgPath) ? imgPath :
          /^data:.*?\/.*?;base64,/i.test(imgPath) ? Buffer.from(imgPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(imgPath) ? await getBuffer(imgPath) :
          fs.existsSync(imgPath) ? fs.readFileSync(imgPath) : Buffer.alloc(0)
        return await sock.sendMessage(jid, {
          image: buffer,
          caption: caption,
          ...options
        }, {
          quoted
        })
      }

      sock.downloadAndSaveMediaMessage = async (message, filename, attachExtension = true) => {
        let quoted = message.msg ? message.msg : message
        let mime = (message.msg || message).mimetype || ''
        let messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0]
        const stream = await downloadContentFromMessage(quoted, messageType)
        let buffer = Buffer.from([])
        for await (const chunk of stream) {
          buffer = Buffer.concat([buffer, chunk])
        }
        let type = await FileType.fromBuffer(buffer)
        const mediaDir = path.join(__dirname, '../search')
        if (!fs.existsSync(mediaDir)) fs.mkdirSync(mediaDir, { recursive: true })
        const safeFilename = filename || `media_${Date.now()}`
        const extension = type?.ext || mime.split('/')[1] || 'bin'
        let trueFileName = attachExtension
          ? path.join(mediaDir, `${safeFilename}.${extension}`)
          : path.join(mediaDir, safeFilename)
        fs.writeFileSync(trueFileName, buffer)
        return trueFileName
      }

      sock.downloadMediaMessage = async (message) => {
        let msg = message.msg ? message.msg : message
        let mime = msg.mimetype || ''
        let messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0]
        if (!msg.mediaKey) return Buffer.from([])
        const stream = await downloadContentFromMessage(msg, messageType)
        let buffer = Buffer.from([])
        for await (const chunk of stream) {
          buffer = Buffer.concat([buffer, chunk])
        }
        return buffer
      }

      sock.sendAudio = async (jid, audioPath, quoted = '', ptt = false, options) => {
        let buffer = Buffer.isBuffer(audioPath) ? audioPath :
          /^data:.*?\/.*?;base64,/i.test(audioPath) ? Buffer.from(audioPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(audioPath) ? await getBuffer(audioPath) :
          fs.existsSync(audioPath) ? fs.readFileSync(audioPath) : Buffer.alloc(0)
        return await sock.sendMessage(jid, {
          audio: buffer,
          ptt: ptt,
          ...options
        }, {
          quoted
        })
      }

      sock.sendVideo = async (jid, vidPath, gif = false, caption = '', quoted = '', options) => {
        let buffer = Buffer.isBuffer(vidPath) ? vidPath :
          /^data:.*?\/.*?;base64,/i.test(vidPath) ? Buffer.from(vidPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(vidPath) ? await getBuffer(vidPath) :
          fs.existsSync(vidPath) ? fs.readFileSync(vidPath) : Buffer.alloc(0)
        return await sock.sendMessage(jid, {
          video: buffer,
          caption: caption,
          gifPlayback: gif,
          ...options
        }, {
          quoted
        })
      }

      sock.sendImageAsSticker = async (jid, imgPath, quoted, options = {}) => {
        let buff = Buffer.isBuffer(imgPath) ? imgPath :
          /^data:.*?\/.*?;base64,/i.test(imgPath) ? Buffer.from(imgPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(imgPath) ? await getBuffer(imgPath) :
          fs.existsSync(imgPath) ? fs.readFileSync(imgPath) : Buffer.alloc(0)
        let finalPath
        if (options && (options.packname || options.author)) {
          finalPath = await writeExifImg(buff, options)
        } else {
          finalPath = await imageToWebp(buff)
        }
        const stickerBuffer = fs.existsSync(finalPath) ? fs.readFileSync(finalPath) : finalPath
        await sock.sendMessage(jid, {
          sticker: stickerBuffer,
          ...options
        }, {
          quoted
        })
        if (typeof finalPath === 'string' && fs.existsSync(finalPath)) fs.unlinkSync(finalPath)
        return stickerBuffer
      }

      sock.sendVideoAsSticker = async (jid, vidPath, quoted, options = {}) => {
        let buff = Buffer.isBuffer(vidPath) ? vidPath :
          /^data:.*?\/.*?;base64,/i.test(vidPath) ? Buffer.from(vidPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(vidPath) ? await getBuffer(vidPath) :
          fs.existsSync(vidPath) ? fs.readFileSync(vidPath) : Buffer.alloc(0)
        let finalPath
        if (options && (options.packname || options.author)) {
          finalPath = await writeExifVid(buff, options)
        } else {
          finalPath = await videoToWebp(buff)
        }
        const stickerBuffer = fs.existsSync(finalPath) ? fs.readFileSync(finalPath) : finalPath
        await sock.sendMessage(jid, {
          sticker: stickerBuffer,
          ...options
        }, {
          quoted
        })
        if (typeof finalPath === 'string' && fs.existsSync(finalPath)) fs.unlinkSync(finalPath)
        return stickerBuffer
      }

      sock.sendMedia = async (jid, mediaPath, fileName = '', caption = '', quoted = '', options = {}) => {
        let types = await sock.getFile(mediaPath, true)
        let {
          mime,
          res,
          data,
          filename
        } = types
        if ((res && res.status !== 200) || data.length <= 65536) {
          try {
            throw {
              json: JSON.parse(data.toString())
            }
          } catch (e) {
            if (e.json) throw e.json
          }
        }
        let type = ''
        let mimetype = mime
        let pathFile = filename
        if (options.asDocument) type = 'document'
        if (options.asSticker || /webp/.test(mime)) {
          let media = {
            mimetype: mime,
            data
          }
          pathFile = await writeExif(media, {
            packname: options.packname ? options.packname : global.packname,
            author: options.author ? options.author : global.author,
            categories: options.categories ? options.categories : []
          })
          if (filename && fs.existsSync(filename)) await fs.promises.unlink(filename).catch(() => {})
          type = 'sticker'
          mimetype = 'image/webp'
        } else if (/image/.test(mime)) type = 'image'
        else if (/video/.test(mime)) type = 'video'
        else if (/audio/.test(mime)) type = 'audio'
        else type = 'document'
        await sock.sendMessage(jid, {
          [type]: {
            url: pathFile
          },
          caption,
          mimetype,
          fileName,
          ...options
        }, {
          quoted,
          ...options
        })
        if (pathFile && fs.existsSync(pathFile)) return fs.promises.unlink(pathFile).catch(() => {})
      }

      sock.copyNForward = async (jid, message, forceForward = false, options = {}) => {
        let vtype
        if (options.readViewOnce) {
          message.message = message.message && message.message.ephemeralMessage && message.message.ephemeralMessage.message ? message.message.ephemeralMessage.message : (message.message || undefined)
          vtype = Object.keys(message.message.viewOnceMessage.message)[0]
          delete (message.message && message.message.ignore ? message.message.ignore : (message.message || undefined))
          delete message.message.viewOnceMessage.message[vtype].viewOnce
          message.message = {
            ...message.message.viewOnceMessage.message
          }
        }

        let mtype = Object.keys(message.message)[0]
        let content = await generateForwardMessageContent(message, forceForward)
        let ctype = Object.keys(content)[0]
        let context = {}
        if (mtype != 'conversation') context = message.message[mtype].contextInfo
        content[ctype].contextInfo = {
          ...context,
          ...content[ctype].contextInfo
        }
        const waMessage = await generateWAMessageFromContent(jid, content, options ? {
          ...content[ctype],
          ...options,
          ...(options.contextInfo ? {
            contextInfo: {
              ...content[ctype].contextInfo,
              ...options.contextInfo
            }
          } : {})
        } : {})
        await sock.relayMessage(jid, waMessage.message, {
          messageId: waMessage.key.id
        })
        return waMessage
      }

      sock.imgToSticker = async (targetJid, imgPath, quoted, options = {}) => {
        let buff = Buffer.isBuffer(imgPath) ? imgPath :
          /^data:.*?\/.*?;base64,/i.test(imgPath) ? Buffer.from(imgPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(imgPath) ? await getBuffer(imgPath) :
          fs.existsSync(imgPath) ? fs.readFileSync(imgPath) : Buffer.alloc(0)
        let buffer
        if (options && (options.packname || options.author)) {
          buffer = await writeExifImg(buff, options)
        } else {
          buffer = await imageToWebp(buff)
        }
        await sock.sendMessage(targetJid, {
          sticker: {
            url: buffer
          },
          ...options
        }, {
          quoted
        })
        return buffer
      }

      sock.vidToSticker = async (targetJid, vidPath, quoted, options = {}) => {
        let buff = Buffer.isBuffer(vidPath) ? vidPath :
          /^data:.*?\/.*?;base64,/i.test(vidPath) ? Buffer.from(vidPath.split`,`[1], 'base64') :
          /^https?:\/\//.test(vidPath) ? await getBuffer(vidPath) :
          fs.existsSync(vidPath) ? fs.readFileSync(vidPath) : Buffer.alloc(0)
        let buffer
        if (options && (options.packname || options.author)) {
          buffer = await writeExifVid(buff, options)
        } else {
          buffer = await videoToWebp(buff)
        }
        await sock.sendMessage(targetJid, {
          sticker: {
            url: buffer
          },
          ...options
        }, {
          quoted
        })
        return buffer
      }

      sock.sendText = (jid, text, quoted = '', options) => sock.sendMessage(jid, {
        text: text,
        ...options
      }, {
        quoted,
        ...options
      })

      sock.sendPoll = (jid, name = '', values = [], selectableCount = 1) => {
        return sock.sendMessage(jid, { poll: { name, values, selectableCount } })
      }

      sock.cMod = (jid, copy, text = '', sender = sock.user?.id, options = {}) => {
        let mtype = Object.keys(copy.message)[0]
        let isEphemeral = mtype === 'ephemeralMessage'
        if (isEphemeral) {
          mtype = Object.keys(copy.message.ephemeralMessage.message)[0]
        }
        let msg = isEphemeral ? copy.message.ephemeralMessage.message : copy.message
        let content = msg[mtype]
        if (typeof content === 'string') msg[mtype] = text || content
        else if (content.caption) content.caption = text || content.caption
        else if (content.text) content.text = text || content.text
        if (typeof content !== 'string') msg[mtype] = {
          ...content,
          ...options
        }
        if (copy.key.participant) sender = copy.key.participant = sender || copy.key.participant
        if (copy.key.remoteJid.includes('@s.whatsapp.net')) sender = sender || copy.key.remoteJid
        else if (copy.key.remoteJid.includes('@broadcast')) sender = sender || copy.key.remoteJid
        copy.key.remoteJid = jid
        copy.key.fromMe = sender === sock.user?.id

        return proto.WebMessageInfo.fromObject(copy)
      }

      const scheduleReconnect = (label) => {
        if (intentionalStop.has(sessionId) || client[sessionId] !== sock) return
        clearReconnectTimer(sessionId)
        console.log(`[JADIBOT:${sessionId}] ${label}, menghubungkan ulang dalam 3 detik...`)
        const timer = setTimeout(() => {
          reconnectTimers.delete(sessionId)
          if (intentionalStop.has(sessionId)) return
          connectToWhatsApp().catch(err => {
            console.error(`[JADIBOT:${sessionId}] Gagal reconnect:`, err)
          })
        }, 3000)
        reconnectTimers.set(sessionId, timer)
      }

      sock.ev.on('connection.update', async (update) => {
        const {
          connection,
          lastDisconnect
        } = update
        if (connection === 'close') {
          if (intentionalStop.has(sessionId)) {
            delete client[sessionId]
            return
          }
          if (client[sessionId] !== sock) return

          let reason = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.statusCode

          if (reason === DisconnectReason.badSession) {
            console.log(`[JADIBOT:${sessionId}] Session error, menghapus dari daftar aktif.`)
            delete client[sessionId]
          } else if (reason === DisconnectReason.connectionClosed) {
            scheduleReconnect('Connection closed')
          } else if (reason === DisconnectReason.connectionLost) {
            scheduleReconnect('Connection lost')
          } else if (reason === DisconnectReason.connectionReplaced) {
            console.log(`[JADIBOT:${sessionId}] Session replaced by another connection.`)
            delete client[sessionId]
          } else if (reason === DisconnectReason.loggedOut) {
            console.log(`[JADIBOT:${sessionId}] Device logged out.`)
            delete client[sessionId]
          } else if (reason === DisconnectReason.restartRequired) {
            scheduleReconnect('Restart required')
          } else if (reason === DisconnectReason.timedOut) {
            scheduleReconnect('Connection timed out')
          } else if (reason === 405) {
            clearWaVersionCache()
            scheduleReconnect('Client outdated (405) - refresh WA version')
          } else {
            scheduleReconnect(`Disconnect (${reason || 'unknown'})`)
          }
        } else if (connection === 'open') {
          console.log(chalk.green(`[JADIBOT:${sessionId}] Terhubung ke WhatsApp sebagai ${sock.user?.id || sessionId} (lid: ${sock.user?.lid || '-'})`))
        }
      })

      return sock
    }
    return await connectToWhatsApp()
  } catch (err) {
    console.error('[JADIBOT] Gagal memulai sesi:', err)
    delete client[sessionId]
    throw err
  }
}

async function stopjadibot(Furina, m, from) {
  const sessionId = resolveSessionId(Furina, m)
  const jadibotClient = client[sessionId] || client[from]
  const activeKey = client[sessionId] ? sessionId : (client[from] ? from : null)

  if (!jadibotClient || !activeKey) {
    return Furina.sendMessage(from, {
      text: 'Kamu tidak ada di list jadibot!'
    }, {
      quoted: m
    })
  }

  intentionalStop.add(activeKey)
  clearReconnectTimer(activeKey)

  try {
    await Furina.sendMessage(from, {
      text: 'Jadibot sedang dihentikan dan sesi akan dihapus.'
    }, {
      quoted: m
    })
  } catch (err) {
    console.error('[JADIBOT] Gagal mengirim konfirmasi penghentian:', err)
  }

  try {
    await jadibotClient.logout()
  } catch (err) {
    try { jadibotClient.end?.(undefined) } catch {}
    console.error('[JADIBOT] Gagal logout dengan normal:', err?.message || err)
  } finally {
    delete client[activeKey]
    if (sessionId) {
      const sessionPath = path.join(__dirname, '..', 'database', 'rentbot', sessionId)
      fs.rmSync(sessionPath, { recursive: true, force: true })
    }
  }
}

async function listjadibot(Furina, m) {
  let from = m.key.remoteJid
  let mentions = []
  const entries = Object.entries(client)
  if (entries.length === 0) {
    return Furina.sendMessage(from, {
      text: 'Belum ada jadibot yang sedang aktif.'
    }, { quoted: m })
  }

  let text = 'List jadi bot aktif:\n'
  for (let [sessionId, sock] of entries) {
    const jid = sock.decodeJid(sock.user?.id || `${sessionId}@s.whatsapp.net`)
    mentions.push(jid)
    text += ` • @${jid.split('@')[0]}\n`
  }
  return Furina.sendMessage(from, {
    text: text.trim(),
    mentions
  }, {
    quoted: m
  })
}

module.exports = {
  jadibot,
  stopjadibot,
  listjadibot
}

let file = require.resolve(__filename)
fs.watchFile(file, () => {
  fs.unwatchFile(file)
  console.log(`Update ${__filename}`)
  delete require.cache[file]
  require(file)
})
