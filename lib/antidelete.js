// ===================================
// Anti Delete System (Full Rebuild)
// ===================================

const fs = require('fs')
const path = require('path')
const { downloadMediaMessage } = require('lilys-baileys')

// Ambil bot number dari settings.js
const settings = require('../settings.js')
const BOT_NUMBER = (settings.global?.botnumber || settings.botnumber || "").replace(/[^0-9]/g, '') + '@s.whatsapp.net'

// ===================================
// File Database
// ===================================
const databaseDir = path.join(__dirname, '..', 'database')
const dbPath = path.join(databaseDir, 'messagesBackup.json')
const statusPath = path.join(databaseDir, 'antidelete.json')

// ===================================
// Load Messages Backup
// ===================================
let messagesBackup = new Map()
if (fs.existsSync(dbPath)) {
  try {
    const data = JSON.parse(fs.readFileSync(dbPath, 'utf8'))
    const entries = new Map()
    const collectEntries = (value) => {
      if (Array.isArray(value)) {
        if (value.length === 2 && typeof value[0] === 'string' && value[1]?.key?.id === value[0]) {
          if (!value[1].key.remoteJid?.endsWith('@newsletter')) entries.set(value[0], value[1])
          return
        }
        for (const item of value) collectEntries(item)
        return
      }

      if (value && typeof value === 'object') {
        if (value.key?.id && value.key.id === value.id) {
          if (!value.key.remoteJid?.endsWith('@newsletter')) entries.set(value.key.id, value)
          return
        }
        for (const item of Object.values(value)) collectEntries(item)
      }
    }

    collectEntries(data)
    messagesBackup = entries
  } catch (e) {
    console.error('Error parsing messagesBackup.json:', e)
  }
}

// ===================================
// Load Anti Delete Status
// ===================================
let antideleteStatus = {}
if (fs.existsSync(statusPath)) {
  try {
    antideleteStatus = JSON.parse(fs.readFileSync(statusPath, 'utf8'))
  } catch (e) {
    console.error('Error parsing antidelete.json:', e)
  }
}

// ===================================
// Save Functions
// ===================================
let saveMessagesTimer = null
let saveMessagesWrite = Promise.resolve()

const replaceMessagesBackup = async (tempPath) => {
  const retryRename = async (from, to) => {
    let lastError
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await fs.promises.rename(from, to)
        return
      } catch (error) {
        lastError = error
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 3) {
          throw error
        }
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
      }
    }
    throw lastError
  }

  try {
    await retryRename(tempPath, dbPath)
    return
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) {
      throw error
    }
  }

  const previousPath = `${dbPath}.${process.pid}.${Date.now()}.bak`
  let previousMoved = false
  try {
    try {
      await retryRename(dbPath, previousPath)
      previousMoved = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    await retryRename(tempPath, dbPath)
  } catch (error) {
    if (previousMoved) {
      try {
        await retryRename(previousPath, dbPath)
      } catch (restoreError) {
        error.message += `; backup lama tetap tersimpan di ${previousPath}: ${restoreError.message}`
      }
    }
    throw error
  }

  if (previousMoved) {
    await fs.promises.unlink(previousPath).catch(error => {
      console.error('Tidak dapat menghapus backup sementara messagesBackup.json:', error)
    })
  }
}

const saveMessages = () => {
  if (saveMessagesTimer) return

  saveMessagesTimer = setTimeout(() => {
    saveMessagesTimer = null

    let data
    try {
      data = JSON.stringify([...messagesBackup], null, 2)
    } catch (error) {
      console.error('Error serializing messagesBackup.json:', error)
      return
    }

    saveMessagesWrite = saveMessagesWrite
      .then(async () => {
        await fs.promises.mkdir(databaseDir, { recursive: true })
        const tempPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`
        await fs.promises.writeFile(tempPath, data)
        await replaceMessagesBackup(tempPath)
      })
      .catch((error) => {
        console.error('Error saving messagesBackup.json:', error)
      })
  }, 1000)
}

const saveStatus = () => {
  fs.mkdirSync(databaseDir, { recursive: true })
  fs.writeFileSync(statusPath, JSON.stringify(antideleteStatus, null, 2))
}

// ===================================
// Enable / Disable Anti Delete
// ===================================
const toggle = (chatId, status) => {
  antideleteStatus[chatId] = status
  saveStatus()
}

// ===================================
// Register Listener
// ===================================
const registerListener = (alya) => {
  alya.ev.on('messages.upsert', async ({ messages }) => {

    for (let m of messages) {
      if (!m.message) continue

      const chatId = m.key.remoteJid
      if (chatId?.endsWith('@newsletter')) continue

      // ===================================
      // HANDLE DELETED MESSAGE
      // ===================================
      if (m.message.protocolMessage?.type === 0) {

        const deletedKey = m.message.protocolMessage.key
        const msgId = deletedKey.id
        const deleter = deletedKey.participant || chatId

        // IGNORE: bot sendiri
        if (deleter === alya.user.id) continue

        // IGNORE: nomor bot dari settings.js
        if (deleter === BOT_NUMBER) continue

        // Check anti delete ON / OFF
        if (!antideleteStatus[chatId]) continue

        // Pesan tidak ditemukan di backup
        if (!messagesBackup.has(msgId)) continue

        const originalMsg = messagesBackup.get(msgId)

        const pushname =
          originalMsg.pushName ||
          originalMsg.key.participant ||
          'Unknown'

        let msgContent = ''
        let isMedia = false
        let mediaType = null
        let mediaBuffer = null

        // ===== Text =====
        if (originalMsg.message.conversation) {
          msgContent = originalMsg.message.conversation
        } else if (originalMsg.message.extendedTextMessage?.text) {
          msgContent = originalMsg.message.extendedTextMessage.text
        }

        // ===== Sticker =====
        else if (originalMsg.message.stickerMessage) {
          isMedia = true
          msgContent = '[Stiker]'
          mediaType = 'sticker'
        }

        // ===== Image =====
        else if (originalMsg.message.imageMessage) {
          isMedia = true
          msgContent = '[Gambar]'
          mediaType = 'image'
          mediaBuffer = await downloadMediaMessage(originalMsg, 'buffer')
        }

        // ===== Video =====
        else if (originalMsg.message.videoMessage) {
          isMedia = true
          msgContent = '[Video]'
          mediaType = 'video'
          mediaBuffer = await downloadMediaMessage(originalMsg, 'buffer')
        }

        // ===== Audio =====
        else if (originalMsg.message.audioMessage) {
          isMedia = true
          msgContent = '[Audio]'
          mediaType = 'audio'
          mediaBuffer = await downloadMediaMessage(originalMsg, 'buffer')
        }

        // ===== Document =====
        else if (originalMsg.message.documentMessage) {
          isMedia = true
          msgContent = '[Dokumen]'
          mediaType = 'document'
          mediaBuffer = await downloadMediaMessage(originalMsg, 'buffer')
        }

        // ===================================
        // SEND DETECTION MESSAGE
        // ===================================
        if (isMedia && mediaBuffer) {
          await alya.sendMessage(chatId, {
            text:
              `⚠️ *Pesan Terhapus!*\n` +
              `👤 User: *${pushname}*\n` +
              `📌 Jenis: *${msgContent}*`
          })

          await alya.sendMessage(chatId, {
            [mediaType]: mediaBuffer
          })
        } else {
          await alya.sendMessage(chatId, {
            text:
              `⚠️ *Pesan Terhapus!*\n` +
              `👤 User: *${pushname}*\n` +
              `📝 Isi: *${msgContent || '[Unknown]'}*`,
            quoted: originalMsg
          })
        }

        continue
      }

      // ===================================
      // SAVE NEW MESSAGE
      // ===================================
      if (!messagesBackup.has(m.key.id)) {
        messagesBackup.set(m.key.id, m)
        saveMessages()
      }

    }
  })
}

// ===================================
module.exports = {
  toggle,
  registerListener,
  messagesBackup
}
