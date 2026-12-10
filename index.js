require('./lib/patchBaileys')
require('./settings')
const { modul } = require('./module');
const moment = require('moment-timezone');
const { chat: geminiChat } = require('./scrape/gemmy');
const { baileys, boom, chalk, fs, figlet, FileType, path, pino, process, PhoneNumber, axios, yargs, _ } = modul;
const { Boom } = boom
const {
	default: makeWASocket,
	BufferJSON,
	processedMessages,
	PHONENUMBER_MCC,
	initInMemoryKeyStore,
	DisconnectReason,
	AnyMessageContent,
        makeInMemoryStore,
	useMultiFileAuthState,
	delay,
	fetchLatestBaileysVersion,
	generateForwardMessageContent,
    prepareWAMessageMedia,
    generateWAMessageFromContent,
    generateMessageID,
    downloadContentFromMessage,
    jidDecode,
    makeCacheableSignalKeyStore,
    getAggregateVotesInPollMessage,
    proto
} = require("lilys-baileys")
const crypto = require('crypto')
const cfonts = require('cfonts');
const { color, bgcolor } = require('./lib/color')
const { createEphemeralTracker } = require('./lib/ephemeral')
const { TelegraPh } = require('./lib/uploader')
const NodeCache = require("node-cache")
const { exec } = require('child_process');
const canvafy = require("canvafy")
const {
     loadModule
     } = require('./lib/functions');
const { 
  addSewaGroup, 
  checkSewaGroup, 
  getSewaPosition, 
  msToDate, 
  expiredCheck, 
  remindSewa, 
  getGcName 
} = require('./lib/sewa')
global.sewa = JSON.parse(fs.readFileSync('./database/sewa.json'))
let autoCloseDB = JSON.parse(fs.readFileSync('./database/autoco.json'));
function saveAutoClose() {
    fs.writeFileSync('./database/autoco.json', JSON.stringify(autoCloseDB, null, 2))}
const { parsePhoneNumber } = require("libphonenumber-js")
const Pino = require("pino")
const { randomBytes } = require('crypto')
const readline = require("readline")
const colors = require('colors')
const { start } = require('./lib/spinner')
const { uncache, nocache, checkVersionUpdate } = require('./lib/loader')
const { imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./lib/exif')
const { installSoundStickerCodec } = require('./lib/soundSticker')
const { fetchLatestWaVersion, clearWaVersionCache } = require('./lib/waVersion')
installSoundStickerCodec()
const { smsg, isUrl, generateMessageTag, getBuffer, getSizeMedia, fetchJson, await, sleep, reSize } = require('./lib/myfunc')

const prefix = '.'
let phoneNumber = "6283166570663"
global.db = JSON.parse(fs.readFileSync('./database/database.json'))
if (global.db) global.db = {
sticker: {},
database: {}, 
groups: {}, 
game: {},
others: {},
users: {},
chats: {},
settings: {},
...(global.db || {})
}
const pairingCode = !!phoneNumber || process.argv.includes("--pairing-code")

const useMobile = process.argv.includes("--mobile")
const owner = JSON.parse(fs.readFileSync('./database/owner.json'))

const store = makeInMemoryStore({ logger: pino().child({ level: 'silent', stream: 'store' }) })
const MAX_STORED_MESSAGES_PER_CHAT = 200

function trimStoredMessages(messages = []) {
    for (const message of messages) {
        const jid = message.key?.remoteJid
        const stored = jid && store.messages[jid]
        if (!stored || stored.array.length <= MAX_STORED_MESSAGES_PER_CHAT) continue

        let excess = stored.array.length - MAX_STORED_MESSAGES_PER_CHAT
        stored.filter(() => {
            if (excess > 0) {
                excess--
                return false
            }
            return true
        })
    }
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

const question = (text) => new Promise((resolve) => rl.question(text, resolve))
require('./Furina.js')
nocache('../Furina.js', module => console.log(color('[ CHANGE ]', 'green'), color(`'${module}'`, 'green'), 'Updated'))

let reconnectTimer = null
let reconnectDelayMs = 5000
let socketStarting = false
let activeSocket = null
let socketWatchdogTimer = null
let socketHeartbeatTimer = null

function clearSocketHealthTimers() {
    if (socketWatchdogTimer) clearInterval(socketWatchdogTimer)
    if (socketHeartbeatTimer) clearInterval(socketHeartbeatTimer)
    socketWatchdogTimer = null
    socketHeartbeatTimer = null
}

function scheduleReconnect(reason = 'unknown') {
    if (reconnectTimer) return
    const delayMs = reconnectDelayMs
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 60000)
    console.log(`[Reconnect] Menjadwalkan koneksi ulang (${reason}) dalam ${Math.round(delayMs / 1000)} detik.`)
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        if (socketStarting) {
            scheduleReconnect()
            return
        }
        DinzID().catch(error => {
            socketStarting = false
            console.error('[Reconnect] Gagal:', error)
            scheduleReconnect()
        })
    }, delayMs)
}

async function DinzID() {
    if (socketStarting) return
    socketStarting = true
    await delay(5000)
    await checkVersionUpdate();
	const sessionPath = path.join(__dirname, sessionName)
	const {  saveCreds, state } = await useMultiFileAuthState(sessionPath)
	const msgRetryCounterCache = new NodeCache()
	const sentMessages = new Map()
	const MAX_SENT_MESSAGES = 1000
	const cacheSentMessage = (id, message) => {
		if (!id || !message) return
		sentMessages.set(id, message)
		if (sentMessages.size > MAX_SENT_MESSAGES) {
			const oldest = sentMessages.keys().next().value
			if (oldest !== undefined) sentMessages.delete(oldest)
		}
	}
	const lookupMessageByKey = async (key) => {
		if (key?.id && sentMessages.has(key.id)) {
			return sentMessages.get(key.id)
		}
		if (store && key?.id) {
			if (key.remoteJid) {
				const msg = await store.loadMessage(key.remoteJid, key.id)
				if (msg?.message) return msg.message
			}
			// Fallback cari lintas JID (jika retry receipt pakai @lid sementara pesan tersimpan di @s.whatsapp.net)
			for (const list of Object.values(store.messages || {})) {
				const found = list?.get?.(key.id)
				if (found?.message) return found.message
			}
		}
		return undefined
	}
    const { version: waVersion, source: waVersionSource } = await fetchLatestWaVersion()
    console.log(color(`[WA VERSION] Menggunakan v${waVersion.join('.')} (${waVersionSource})`, 'cyan'))
    const ephemeralTracker = createEphemeralTracker()
    const Furina = makeWASocket({
        version: waVersion,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: !pairingCode,
        mobile: useMobile,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "silent" }).child({ level: "fatal" })),
        },
        browser: [ "Android", "Chrome", "114.0.5735.196" ],
        patchMessageBeforeSending: (message) => {
            const requiresPatch = !!(
                message.buttonsMessage ||
                message.templateMessage ||
                message.listMessage
            );
            if (requiresPatch) {
                message = {
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: {
                                deviceListMetadataVersion: 2,
                                deviceListMetadata: {},
                            },
                            ...message,
                        },
                    },
                };
            }
            return ephemeralTracker.patchOutgoingMessage(message);
        },
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        emitOwnEvents: true,
        fireInitQueries: true,
        generateHighQualityLinkPreview: true,
        syncFullHistory: false, // Matikan syncFullHistory agar hemat RAM & CPU di Pterodactyl
        markOnlineOnConnect: true,
        getMessage: async (key) => {
            return await lookupMessageByKey(key)
        },
        msgRetryCounterCache, // Resolve waiting messages
        defaultQueryTimeoutMs: 60000,
    })
    ephemeralTracker.attachSocket(Furina)
    Furina.ephemeralTracker = ephemeralTracker
    Furina.ev.on('creds.update', saveCreds)

    const { randomBytes } = require('crypto')
    const _sendMessage = Furina.sendMessage.bind(Furina)
    Furina.sendMessage = async (jid, content, options = {}) => {
        const opts = { ...options }
        if (!opts.messageId) {
             opts.messageId = randomBytes(16).toString('hex').toUpperCase()
        }
        if (content && content.text && !opts.userAgent) {
            opts.userAgent = "WhatsApp/2.23.13.76 A" 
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
        if (sent?.key?.id && sent?.message) {
            cacheSentMessage(sent.key.id, sent.message)
        }
        return sent
    }
    const _relayMessage = Furina.relayMessage.bind(Furina)
    Furina.relayMessage = async (jid, message, options = {}) => {
        const opts = { ...options }
        if (!opts.messageId) {
            opts.messageId = randomBytes(16).toString('hex').toUpperCase()
        }
        const expInfo = await ephemeralTracker.resolveExpiration(jid, opts)
        if (message && expInfo.duration > 0) {
            ephemeralTracker.injectExpirationIntoMessage(message, expInfo.duration, expInfo.settingTimestamp)
        }
        cacheSentMessage(opts.messageId, message)
        const result = await ephemeralTracker.runWithExpiration(jid, expInfo, () => _relayMessage(jid, message, opts))
        if (result?.message && expInfo.duration > 0) {
            ephemeralTracker.injectExpirationIntoMessage(result.message, expInfo.duration, expInfo.settingTimestamp)
        }
        if (result?.key?.id && result?.message) {
            cacheSentMessage(result.key.id, result.message)
        }
        return result
    }
    // =================================================
    if (!Furina.authState.creds.registered) {
        let targetPhone = global.botnumber || phoneNumber || "6289503961875";
        if (process.stdin.isTTY) {
            const inputNum = await question(`Masukan nomor bot (tekan Enter untuk memakai: ${targetPhone}):\n`);
            if (inputNum && inputNum.trim()) targetPhone = inputNum.trim();
        }
        targetPhone = String(targetPhone).replace(/[^0-9]/g, '');
        console.log(color(`[PAIRING] Meminta kode pairing untuk nomor: ${targetPhone}...`, 'cyan'));
        const pairingFurina = "LILYBAIL";
        let code = await Furina.requestPairingCode(targetPhone, pairingFurina);
        code = code?.match(/.{1,4}/g)?.join("-") || code;
        console.log(color(`\n========================================`, 'green'));
        console.log(color(`🔑 KODE PAIRING WHATSAPP: ${code}`, 'yellow'));
        console.log(color(`========================================\n`, 'green'));
    }
    store.bind(Furina.ev)
    Furina.ev.on('messages.upsert', ({ messages }) => trimStoredMessages(messages))
    Furina.ev.on('messaging-history.set', ({ messages }) => trimStoredMessages(messages))

Furina.ev.on('connection.update', async (update) => {
	const {
		connection,
		lastDisconnect
	} = update
try{
		if (connection === 'close') {
            if (activeSocket && activeSocket !== Furina) return
            socketStarting = false
            if (activeSocket === Furina) {
                clearSocketHealthTimers()
                activeSocket = null
            }
            if (global.Furina === Furina) {
                global.Furina = null
            }
			let reason = new Boom(lastDisconnect?.error)?.output.statusCode
			if (reason === DisconnectReason.badSession) {
                console.log(color(`[AUTH] Terjadi badSession / masalah handshake (${reason}). Menghubungkan ulang tanpa menghapus sesi...`, 'yellow'));
                scheduleReconnect('badSession');
			} else if (reason === DisconnectReason.connectionClosed) {
				console.log("Koneksi terputus, menghubungkan ulang..");
                scheduleReconnect('connectionClosed');
			} else if (reason === DisconnectReason.connectionLost) {
				console.log("Koneksi terputus dari server, menghubungkan ulang..");
                scheduleReconnect('connectionLost');
			} else if (reason === DisconnectReason.connectionReplaced) {
                console.log("Koneksi bertabrakan.. hentikan proses bot lain dan jalankan satu instance saja");
			} else if (reason === DisconnectReason.loggedOut) {
                if (reconnectTimer) clearTimeout(reconnectTimer)
                reconnectTimer = null
                console.log(color(`[AUTH] Sesi WhatsApp sudah logout (${reason}); koneksi ulang otomatis dihentikan.`, 'red'));
                console.log(color(`[AUTH] Hentikan bot, tautkan ulang akun WhatsApp, lalu jalankan kembali. Reset sesi hanya jika pairing ulang biasa gagal.`, 'yellow'));
			} else if (reason === DisconnectReason.restartRequired) {
				console.log("Membutuhkan restart, Merestart..");
                                scheduleReconnect('restartRequired');
			} else if (reason === DisconnectReason.timedOut) {
				console.log("Waktu habis.. Menghubungkan ulang");
                                scheduleReconnect('timedOut');
			} else if (reason === 405) {
                clearWaVersionCache();
                console.log(color('[AUTH] Error 405 (Client Outdated); menyegarkan versi WA Web terbaru lalu menghubungkan ulang...', 'yellow'));
                scheduleReconnect('code-405-refresh-version');
			} else {
			  console.log(`Kesalahan tidak diketahui: ${reason}|${connection}`)
                            scheduleReconnect(`code-${reason || 'unknown'}`);
			}
		}
		if (update.connection == "connecting" || update.receivedPendingNotifications == "false") {
			console.log(color(`\n👀Menghubungkan...`, 'yellow'))
		}
		if (connection === "open") {		
        socketStarting = false
            reconnectDelayMs = 5000
            activeSocket = Furina
            global.Furina = Furina
            clearSocketHealthTimers()
            console.log('WhatsApp terhubung; bot siap menerima pesan.')
            socketWatchdogTimer = setInterval(() => {
                const readyState = Furina.ws?.readyState
                if (activeSocket !== Furina) {
                    clearSocketHealthTimers()
                    return
                }
                if (readyState !== undefined && readyState !== 1) {
                    clearSocketHealthTimers()
                    console.error(`[Watchdog] Socket WhatsApp tidak aktif (state ${readyState}); reconnect.`)
                    activeSocket = null
                    if (global.Furina === Furina) global.Furina = null
                    try { Furina.ws.close() } catch {}
                    scheduleReconnect('socket-not-open')
                }
            }, 30000)
			socketHeartbeatTimer = setInterval(async () => {
				if (activeSocket !== Furina) return
				try {
                    await Promise.race([
                        Furina.sendPresenceUpdate('available'),
                        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 15000))
                    ])
				} catch (error) {
					clearSocketHealthTimers()
					console.error('[Watchdog] Heartbeat WhatsApp gagal:', error.message)
                    activeSocket = null
					try { Furina.ws.close() } catch {}
					scheduleReconnect('heartbeat-failed')
				}
			}, 60000)
			socketWatchdogTimer.unref?.()
			socketHeartbeatTimer.unref?.()
		    // loadModule(Furina); // Dinonaktifkan: mencegah error Connection Closed & autojoin newsletter
            await delay(2000);
        }
} catch (err) {
	  console.log('Error in Connection.update '+err)
      scheduleReconnect();
	}
	
})

socketStarting = false
await delay(5555) 
start(`🌊`)

global.Furina = Furina

    // Anti Call
   Furina.ev.on('call', async (XeonPapa) => {
    try {
    let botNumber = await Furina.decodeJid(Furina.user.id)
    let XeonBotNum = db.settings[botNumber]?.anticall
    if (!XeonBotNum) return
    console.log(XeonPapa)
    for (let XeonFucks of XeonPapa) {
    if (XeonFucks.isGroup == false) {
    if (XeonFucks.status == "offer") {
    let XeonBlokMsg = await Furina.sendTextWithMentions(XeonFucks.from, `*${Furina.user.name}* can't receive ${XeonFucks.isVideo ? `video` : `voice` } call. Sorry @${XeonFucks.from.split('@')[0]} you will be blocked. If accidentally please contact the owner to be unblocked !`)
    await Furina.sendContact(XeonFucks.from, global.owner, XeonBlokMsg)
    await sleep(8000)
    await Furina.updateBlockStatus(XeonFucks.from, "block")
    }
    }
    }
    } catch (error) {
        console.error('[CALL ERROR]', error)
    }
    })
    
if (Furina.ev && typeof Furina.ev.setMaxListeners === 'function') {
    Furina.ev.setMaxListeners(30)
}
Furina.ev.on('messages.upsert', async chatUpdate => {
        try {
            const messages = Array.isArray(chatUpdate?.messages) ? chatUpdate.messages : []
            for (const kay of messages) {
                if (!kay || !kay.message) continue
                const remoteJid = kay.key?.remoteJid
                if (remoteJid === 'status@broadcast') {
                    await Furina.readMessages([kay.key])
                    continue
                }
                if (kay.key?.remoteJidAlt && remoteJid &&
                    kay.key.remoteJidAlt.endsWith('@lid') && remoteJid.endsWith('@s.whatsapp.net')) {
                    Furina.lidMap?.set(Furina.decodeJid(kay.key.remoteJidAlt), Furina.decodeJid(remoteJid))
                }
                if (kay.key?.fromMe) continue
                if (!Furina.public && !kay.key.fromMe && chatUpdate.type === 'notify') continue
                if (kay.key.id && kay.key.id.startsWith('903D') && kay.key.id.length === 14) continue
                const m = smsg(Furina, kay, store)
                if (!m || !m.chat || !m.mtype) continue
                if (m.mtype === 'protocolMessage' || m.mtype === 'senderKeyDistributionMessage') continue
                await require('./Furina')(Furina, m, { ...chatUpdate, messages: [kay] }, store)
            }
        } catch (err) {
            console.error('[MESSAGE ERROR]', err)
        }
    })
    async function getMessage(key) {
        return await lookupMessageByKey(key)
    }
    Furina.ev.on('messages.update', async chatUpdate => {
        try {
        for(const { key, update } of chatUpdate) {
			if(update.pollUpdates && !key.fromMe) {
				const pollCreation = await getMessage(key)
				if(pollCreation) {
				    const pollUpdate = await getAggregateVotesInPollMessage({
							message: pollCreation,
							pollUpdates: update.pollUpdates,
						})
	                var toCmd = pollUpdate.filter(v => v.voters.length !== 0)[0]?.name
	                if (toCmd == undefined) return
                    var prefCmd = prefix+toCmd
	                await Furina.appenTextMessage(prefCmd, chatUpdate)
				}
			}
		}
        } catch (error) {
            console.error('[MESSAGE UPDATE ERROR]', error)
        }
    })
// === Interval Cek Sewa ===
setInterval(async () => {
    try {
        const now = Date.now()
        for (let x of sewa) {
            if (!x.id) continue
            if (x.expired === "PERMANENT") continue
            let timeLeft = x.expired - now
            if (timeLeft <= 0) {
                try {
                    await Furina.groupMetadata(x.id)
                    await Furina.sendMessage(x.id, { 
                        text: "⏳ *Masa Sewa Habis*\n\nWaktu sewa bot di grup ini telah berakhir. Bot akan keluar otomatis.\nTerima kasih telah menggunakan layanan kami! 🙏" 
                    })
                    await Furina.groupLeave(x.id)
                } catch (e) {}
            } else if (timeLeft > 3000000 && timeLeft <= 3600000) {
                 try {
                    await Furina.groupMetadata(x.id) 
                    await Furina.sendMessage(x.id, { 
                        text: "⚠️ *PERINGATAN MASA SEWA*\n\nMasa sewa bot di grup ini akan berakhir dalam waktu kurang dari *1 JAM*.\nSegera hubungi Owner jika ingin memperpanjang durasi." 
                    })
                } catch (e) {}
            }
        }
        await remindSewa(Furina, sewa)
    } catch (e) {}
}, 600000)
Furina.sendTextWithMentions = async (jid, text, quoted, options = {}) => Furina.sendMessage(jid, { text: text, contextInfo: { mentionedJid: [...text.matchAll(/@(\d{0,16})/g)].map(v => v[1] + '@s.whatsapp.net') }, ...options }, { quoted })

Furina.decodeJid = (jid) => {
if (!jid) return jid
if (/:\d+@/gi.test(jid)) {
let decode = jidDecode(jid) || {}
return decode.user && decode.server && decode.user + '@' + decode.server || jid
} else return jid
}

Furina.lidMap = new Map()
Furina.findJidByLid = (lid) => Furina.lidMap.get(lid) || null

Furina.ev.on('chats.phoneNumberShare', ({ lid, jid }) => {
    if (lid && jid) {
        Furina.lidMap.set(Furina.decodeJid(lid), Furina.decodeJid(jid))
    }
})

const recordMainContacts = (contacts = []) => {
    for (let contact of contacts) {
        if (!contact) continue
        let id = Furina.decodeJid(contact.id)
        if (contact.lid && id && id.endsWith('@s.whatsapp.net')) {
            Furina.lidMap.set(Furina.decodeJid(contact.lid), id)
        }
        if (store && store.contacts && id) store.contacts[id] = { id, name: contact.notify || contact.name || store.contacts[id]?.name }
    }
}
Furina.ev.on('contacts.update', recordMainContacts)
Furina.ev.on('contacts.upsert', recordMainContacts)

Furina.ev.on('groups.update', async (update) => {
    try {
        for (let x of update) {
            if (x.id) {
                // kalau approval dimatikan (join langsung)
                if (x.joinApprovalMode === false) {
                    let idx = sewa.findIndex(s => s.id === x.id && s.status === 'pending');
                    if (idx !== -1) {
                        sewa[idx].status = 'active';
                        fs.writeFileSync('./database/sewa.json', JSON.stringify(sewa, null, 2));
                        await Furina.sendMessage(x.id, { text: 
                            `✅ Sewa telah aktif!\n\n` +
                            `🏷️ Nama : *${await getGcName(x.id)}*\n` +
                            `🆔 ID   : *${x.id}*\n` +
                            `⏳ Durasi : *${msToDate(sewa[idx].expired - Date.now())}*`
                        });
                    }
                }
            }
        }
    } catch (e) {
        console.error("groups.update error:", e);
    }
});

Furina.getName = (jid, withoutContact  = false) => {
id = Furina.decodeJid(jid)
withoutContact = Furina.withoutContact || withoutContact 
let v
if (id.endsWith("@g.us")) return new Promise(async (resolve) => {
v = store.contacts[id] || {}
if (!(v.name || v.subject)) v = Furina.groupMetadata(id) || {}
resolve(v.name || v.subject || PhoneNumber('+' + id.replace('@s.whatsapp.net', '')).getNumber('international'))
})
else v = id === '0@s.whatsapp.net' ? {
id,
name: 'WhatsApp'
} : id === Furina.decodeJid(Furina.user.id) ?
Furina.user :
(store.contacts[id] || {})
return (withoutContact ? '' : v.name) || v.subject || v.verifiedName || PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber('international')
}

Furina.parseMention = (text = '') => {
return [...text.matchAll(/@([0-9]{5,16}|0)/g)].map(v => v[1] + '@s.whatsapp.net')
}

Furina.sendContact = async (jid, kon, quoted = '', opts = {}) => {
	let list = []
	for (let i of kon) {
	    list.push({
	    	displayName: await Furina.getName(i),
	    	vcard: `BEGIN:VCARD\nVERSION:3.0\nN:${await Furina.getName(i)}\nFN:${await Furina.getName(i)}\nitem1.TEL;waid=${i}:${i}\nitem1.X-ABLabel:Click here to chat\nitem2.EMAIL;type=INTERNET:${ytname}\nitem2.X-ABLabel:YouTube\nitem3.URL:${socialm}\nitem3.X-ABLabel:GitHub\nitem4.ADR:;;${location};;;;\nitem4.X-ABLabel:Region\nEND:VCARD`
	    })
	}
	Furina.sendMessage(jid, { contacts: { displayName: `${list.length} Contact`, contacts: list }, ...opts }, { quoted })
    }

Furina.setStatus = (status) => {
Furina.query({
tag: 'iq',
attrs: {
to: '@s.whatsapp.net',
type: 'set',
xmlns: 'status',
},
content: [{
tag: 'status',
attrs: {},
content: Buffer.from(status, 'utf-8')
}]
})
return status
}

Furina.public = true // Mengatur seperti self <false> atau publik <true>

Furina.sendImage = async (jid, path, caption = '', quoted = '', options) => {
let buffer = Buffer.isBuffer(path) ? path : /^data:.*?\/.*?;base64,/i.test(path) ? Buffer.from(path.split`,`[1], 'base64') : /^https?:\/\//.test(path) ? await (await getBuffer(path)) : fs.existsSync(path) ? fs.readFileSync(path) : Buffer.alloc(0)
return await Furina.sendMessage(jid, { image: buffer, caption: caption, ...options }, { quoted })
}

Furina.sendImageAsSticker = async (jid, path, quoted, options = {}) => {
let buff = Buffer.isBuffer(path) ? path : /^data:.*?\/.*?;base64,/i.test(path) ? Buffer.from(path.split`,`[1], 'base64') : /^https?:\/\//.test(path) ? await (await getBuffer(path)) : fs.existsSync(path) ? fs.readFileSync(path) : Buffer.alloc(0)
let finalPath
if (options && (options.packname || options.author)) {
finalPath = await writeExifImg(buff, options)
} else {
finalPath = await imageToWebp(buff)
}
const stickerBuffer = fs.existsSync(finalPath) ? fs.readFileSync(finalPath) : finalPath
await Furina.sendMessage(jid, { sticker: stickerBuffer, ...options }, { quoted })
if (typeof finalPath === 'string' && fs.existsSync(finalPath)) fs.unlinkSync(finalPath)
return stickerBuffer
}

Furina.sendVideoAsSticker = async (jid, path, quoted, options = {}) => {
let buff = Buffer.isBuffer(path) ? path : /^data:.*?\/.*?;base64,/i.test(path) ? Buffer.from(path.split`,`[1], 'base64') : /^https?:\/\//.test(path) ? await (await getBuffer(path)) : fs.existsSync(path) ? fs.readFileSync(path) : Buffer.alloc(0)
let finalPath
if (options && (options.packname || options.author)) {
finalPath = await writeExifVid(buff, options)
} else {
finalPath = await videoToWebp(buff)
}
const stickerBuffer = fs.existsSync(finalPath) ? fs.readFileSync(finalPath) : finalPath
await Furina.sendMessage(jid, { sticker: stickerBuffer, ...options }, { quoted })
if (typeof finalPath === 'string' && fs.existsSync(finalPath)) fs.unlinkSync(finalPath)
return stickerBuffer
}

Furina.copyNForward = async (jid, message, forceForward = false, options = {}) => {
let vtype
if (options.readViewOnce) {
message.message = message.message && message.message.ephemeralMessage && message.message.ephemeralMessage.message ? message.message.ephemeralMessage.message : (message.message || undefined)
vtype = Object.keys(message.message.viewOnceMessage.message)[0]
delete(message.message && message.message.ignore ? message.message.ignore : (message.message || undefined))
delete message.message.viewOnceMessage.message[vtype].viewOnce
message.message = {
...message.message.viewOnceMessage.message
}
}
let mtype = Object.keys(message.message)[0]
let content = await generateForwardMessageContent(message, forceForward)
let ctype = Object.keys(content)[0]
let context = {}
if (mtype != "conversation") context = message.message[mtype].contextInfo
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
await Furina.relayMessage(jid, waMessage.message, { messageId:  waMessage.key.id })
return waMessage
}

Furina.downloadAndSaveMediaMessage = async (message, filename, attachExtension = true) => {
let quoted = message.msg ? message.msg : message
let mime = (message.msg || message).mimetype || ''
let messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0]
const stream = await downloadContentFromMessage(quoted, messageType)
const chunks = []
for await (const chunk of stream) {
    chunks.push(chunk)
}
const buffer = Buffer.concat(chunks)
if (!buffer.length) throw new Error('Media yang diunduh kosong.')
const type = await FileType.fromBuffer(buffer)
if (!type?.ext) throw new Error('Format media tidak dapat dikenali.')
const outputName = filename || path.join(__dirname, 'temp', `media_${Date.now()}`)
const outputPath = attachExtension ? `${outputName}.${type.ext}` : outputName
await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
await fs.promises.writeFile(outputPath, buffer)
return outputPath
}

Furina.downloadMediaMessage = async (message) => {
    let msg = message.msg ? message.msg : message
    let mime = msg.mimetype || ''
    let messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0]
    if (!msg.mediaKey) {
        console.log("Media Key tidak ditemukan, melewati proses download.")
        return Buffer.from([]) 
    }

    try {
        const stream = await downloadContentFromMessage(msg, messageType)
        let buffer = Buffer.from([])
        for await(const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk])
        }
        return buffer
    } catch (e) {
        console.error("Error saat download media:", e.message)
        return Buffer.from([])
    }
}

Furina.getFile = async (PATH, save) => {
let res
let data = Buffer.isBuffer(PATH) ? PATH : /^data:.*?\/.*?;base64,/i.test(PATH) ? Buffer.from(PATH.split`,`[1], 'base64') : /^https?:\/\//.test(PATH) ? await (res = await getBuffer(PATH)) : fs.existsSync(PATH) ? (filename = PATH, fs.readFileSync(PATH)) : typeof PATH === 'string' ? PATH : Buffer.alloc(0)
let type = await FileType.fromBuffer(data) || {
mime: 'application/octet-stream',
ext: '.bin'}
filename = path.join(__dirname, 'temp', `lib${Date.now()}.${type.ext}`)
if (data && save) fs.promises.writeFile(filename, data)
return {
res,
filename,
size: await getSizeMedia(data),
...type,
data}}

Furina.sendMedia = async (jid, path, fileName = '', caption = '', quoted = '', options = {}) => {
let types = await Furina.getFile(path, true)
let { mime, ext, res, data, filename } = types
if (res && res.status !== 200 || file.length <= 65536) {
try { throw { json: JSON.parse(file.toString()) } }
catch (e) { if (e.json) throw e.json }}
let type = '', mimetype = mime, pathFile = filename
if (options.asDocument) type = 'document'
if (options.asSticker || /webp/.test(mime)) {
let { writeExif } = require('./lib/exif')
let media = { mimetype: mime, data }
pathFile = await writeExif(media, { packname: options.packname ? options.packname : global.packname, author: options.author ? options.author : global.author, categories: options.categories ? options.categories : [] })
await fs.promises.unlink(filename)
type = 'sticker'
mimetype = 'image/webp'}
else if (/image/.test(mime)) type = 'image'
else if (/video/.test(mime)) type = 'video'
else if (/audio/.test(mime)) type = 'audio'
else type = 'document'
await Furina.sendMessage(jid, { [type]: { url: pathFile }, caption, mimetype, fileName, ...options }, { quoted, ...options })
return fs.promises.unlink(pathFile)}

Furina.sendText = (jid, text, quoted = '', options) => Furina.sendMessage(jid, { text: text, ...options }, { quoted })

Furina.serializeM = (m) => smsg(Furina, m, store)

Furina.before = (teks) => smsg(Furina, m, store)

Furina.sendButtonText = (jid, buttons = [], text, footer, quoted = '', options = {}) => {
let buttonMessage = {
text,
footer,
buttons,
headerType: 2,
...options
}
Furina.sendMessage(jid, buttonMessage, { quoted, ...options })
}

Furina.sendKatalog = async (jid , title = '' , desc = '', gam , options = {}) =>{
let message = await prepareWAMessageMedia({ image: gam }, { upload: Furina.waUploadToServer })
const tod = generateWAMessageFromContent(jid,
{"productMessage": {
"product": {
"productImage": message.imageMessage,
"productId": "9999",
"title": title,
"description": desc,
"currencyCode": "INR",
"priceAmount1000": "100000",
"url": `${websitex}`,
"productImageCount": 1,
"salePriceAmount1000": "0"
},
"businessOwnerJid": `${ownernumber}@s.whatsapp.net`
}
}, options)
return Furina.relayMessage(jid, tod.message, {messageId: tod.key.id})
} 

Furina.send5ButLoc = async (jid , text = '' , footer = '', img, but = [], options = {}) =>{
var template = generateWAMessageFromContent(jid, proto.Message.fromObject({
templateMessage: {
hydratedTemplate: {
"hydratedContentText": text,
"locationMessage": {
"jpegThumbnail": img },
"hydratedFooterText": footer,
"hydratedButtons": but
}
}
}), options)
Furina.relayMessage(jid, template.message, { messageId: template.key.id })
}
global.API = (name, path = '/', query = {}, apikeyqueryname) => (name in global.APIs ? global.APIs[name]: name) + path + (query || apikeyqueryname ? '?' + new URLSearchParams(Object.entries({
    ...query, ...(apikeyqueryname ? {
        [apikeyqueryname]: global.APIKeys[name in global.APIs ? global.APIs[name]: name]
    }: {})
})): '')

Furina.sendButImg = async (jid, path, teks, fke, but) => {
let img = Buffer.isBuffer(path) ? path : /^data:.*?\/.*?;base64,/i.test(path) ? Buffer.from(path.split`,`[1], 'base64') : /^https?:\/\//.test(path) ? await (await getBuffer(path)) : fs.existsSync(path) ? fs.readFileSync(path) : Buffer.alloc(0)
let fjejfjjjer = {
image: img, 
jpegThumbnail: img,
caption: teks,
fileLength: "1",
footer: fke,
buttons: but,
headerType: 4,
}
Furina.sendMessage(jid, fjejfjjjer, { quoted: m })
}

            /**
             * Send Media/File with Automatic Type Specifier
             * @param {String} jid
             * @param {String|Buffer} path
             * @param {String} filename
             * @param {String} caption
             * @param {import('@adiwajshing/baileys').proto.WebMessageInfo} quoted
             * @param {Boolean} ptt
             * @param {Object} options
             */
Furina.sendFile = async (jid, path, filename = '', caption = '', quoted, ptt = false, options = {}) => {
  let type = await Furina.getFile(path, true);
  let { res, data: file, filename: pathFile } = type;

  if (res && res.status !== 200 || file.length <= 65536) {
    try {
      throw {
        json: JSON.parse(file.toString())
      };
    } catch (e) {
      if (e.json) throw e.json;
    }
  }

  let opt = {
    filename
  };

  if (quoted) opt.quoted = quoted;
  if (!type) options.asDocument = true;

  let mtype = '',
    mimetype = type.mime,
    convert;

  if (/webp/.test(type.mime) || (/image/.test(type.mime) && options.asSticker)) mtype = 'sticker';
  else if (/image/.test(type.mime) || (/webp/.test(type.mime) && options.asImage)) mtype = 'image';
  else if (/video/.test(type.mime)) mtype = 'video';
  else if (/audio/.test(type.mime)) {
    convert = await (ptt ? toPTT : toAudio)(file, type.ext);
    file = convert.data;
    pathFile = convert.filename;
    mtype = 'audio';
    mimetype = 'audio/ogg; codecs=opus';
  } else mtype = 'document';

  if (options.asDocument) mtype = 'document';

  delete options.asSticker;
  delete options.asLocation;
  delete options.asVideo;
  delete options.asDocument;
  delete options.asImage;

  let message = { ...options, caption, ptt, [mtype]: { url: pathFile }, mimetype };
  let m;

  try {
    m = await Furina.sendMessage(jid, message, { ...opt, ...options });
  } catch (e) {
    //console.error(e)
    m = null;
  } finally {
    if (!m) m = await Furina.sendMessage(jid, { ...message, [mtype]: file }, { ...opt, ...options });
    file = null;
    return m;
  }
}
Furina.ev.on('group-participants.update', async (anu) => {
    try {
        const { welcome } = require('./lib/welcome')
        const welcomeGroups = JSON.parse(fs.readFileSync('./database/welcome.json', 'utf8'))
        const goodbyeGroups = JSON.parse(fs.readFileSync('./database/left.json', 'utf8'))
        if (!Array.isArray(welcomeGroups) || !Array.isArray(goodbyeGroups)) {
            throw new TypeError('Database welcome/left harus berupa array.')
        }

        const isWelcomeEnabled = welcomeGroups.includes(anu.id)
        const isGoodbyeEnabled = goodbyeGroups.includes(anu.id)
        await welcome(isWelcomeEnabled, isGoodbyeEnabled, Furina, anu)
    } catch (error) {
        console.error('[WELCOME] Gagal memproses perubahan anggota grup:', error?.message || error)
    }
})
const antidelete = require('./lib/antidelete')
antidelete.registerListener(Furina)
Furina.sendFileUrl = async (jid, url, caption, quoted, options = {}) => {
      let mime = '';
      let res = await axios.head(url)
      mime = res.headers['content-type']
      if (mime.split("/")[1] === "gif") {
     return Furina.sendMessage(jid, { video: await getBuffer(url), caption: caption, gifPlayback: true, ...options}, { quoted: quoted, ...options})
      }
      let type = mime.split("/")[0]+"Message"
      if(mime === "application/pdf"){
     return Furina.sendMessage(jid, { document: await getBuffer(url), mimetype: 'application/pdf', caption: caption, ...options}, { quoted: quoted, ...options })
      }
      if(mime === "image/webp"){
     return Furina.sendMessage(jid, { sticker: await getBuffer(url), ...options}, { quoted: quoted, ...options })
      }
      if(mime.split("/")[0] === "image"){
     return Furina.sendMessage(jid, { image: await getBuffer(url), caption: caption, ...options}, { quoted: quoted, ...options})
      }
      if(mime.split("/")[0] === "video"){
     return Furina.sendMessage(jid, { video: await getBuffer(url), caption: caption, mimetype: 'video/mp4', ...options}, { quoted: quoted, ...options })
      }
      if(mime.split("/")[0] === "audio"){
     return Furina.sendMessage(jid, { audio: await getBuffer(url), caption: caption, mimetype: 'audio/mpeg', ...options}, { quoted: quoted, ...options })
      }
      }
      
      /**
     * 
     * @param {*} jid 
     * @param {*} name 
     * @param [*] values 
     * @returns 
     */
    Furina.sendPoll = (jid, name = '', values = [], selectableCount = 1) => { return Furina.sendMessage(jid, { poll: { name, values, selectableCount }}) }

return Furina

}
async function main() {
    if (global._loadSecretsFromVault) {
        await global._loadSecretsFromVault()
    }
    DinzID().catch(error => {
        socketStarting = false
        console.error('[Startup] Gagal menjalankan bot:', error)
        scheduleReconnect('startup')
    })
}

main().catch(err => {
    console.error('[FATAL] Gagal startup:', err)
    process.exit(1)
})

process.on('uncaughtException', (err) => {
    console.error('[FATAL] Uncaught exception; exiting for supervisor restart:', err)
    process.exit(1)
})

process.on('unhandledRejection', (reason) => {
    throw reason instanceof Error ? reason : new Error(String(reason))
})
