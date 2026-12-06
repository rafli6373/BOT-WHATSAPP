const fs = require('fs')
const path = require('path')

const PATCH_MARKER = '/* PAYMIRA_PC_LID_PATCH_V1 */'

function patchFile(filePath, transforms) {
  if (!fs.existsSync(filePath)) return false
  let content = fs.readFileSync(filePath, 'utf8')
  if (content.includes(PATCH_MARKER)) return false

  let changed = false
  for (const { from, to, label } of transforms) {
    if (content.includes(from)) {
      content = content.replace(from, to)
      changed = true
    } else if (!content.includes(to)) {
      console.warn(`[PATCH] Skip hunk (${label}) in ${path.basename(filePath)}: pattern mismatch`)
    }
  }

  if (changed) {
    content = `${PATCH_MARKER}\n${content}`
    fs.writeFileSync(filePath, content, 'utf8')
  }
  return changed
}

function applyBaileysPatches() {
  try {
    const baileysDir = path.dirname(require.resolve('lilys-baileys/package.json'))
    const recvPath = path.join(baileysDir, 'lib', 'Socket', 'messages-recv.js')
    const sendPath = path.join(baileysDir, 'lib', 'Socket', 'messages-send.js')
    const decodePath = path.join(baileysDir, 'lib', 'Utils', 'decode-wa-message.js')

    const patchedRecv = patchFile(recvPath, [
      {
        label: 'private-chat-lid-fallback-and-receipt',
        from: `                        if (!(0, WABinary_1.isJidGroup)(msg.key.remoteJid) && (0, WABinary_1.isLidUser)(msg.key.remoteJid)) {
                            msg.key.remoteJid = node.attrs.sender_pn || node.attrs.peer_recipient_pn;
                        }
                        let participant = msg.key.participant;
                        if (category === 'peer') { // special peer message
                            type = 'peer_msg';
                        }
                        else if (msg.key.fromMe) { // message was sent by us from a different device
                            type = 'sender';
                            // need to specially handle this case
                            if ((0, WABinary_1.isJidUser)(msg.key.remoteJid)) {
                                participant = author;
                            }
                        }
                        else if (!sendActiveReceipts) {
                            type = 'inactive';
                        }
                        await sendReceipt(msg.key.remoteJid, participant, [msg.key.id], type);`,
        to: `                        const receiptRemoteJid = msg.key.remoteJid;
                        if (!(0, WABinary_1.isJidGroup)(msg.key.remoteJid) && (0, WABinary_1.isLidUser)(msg.key.remoteJid)) {
                            const originalLid = msg.key.remoteJid;
                            const resolvedPn = msg.key.fromMe
                                ? (node.attrs.recipient_pn || node.attrs.peer_recipient_pn)
                                : (node.attrs.sender_pn || node.attrs.peer_recipient_pn);
                            if (resolvedPn) {
                                msg.key.remoteJidAlt = originalLid;
                                msg.key.remoteJid = resolvedPn;
                            }
                        }
                        let participant = msg.key.participant;
                        if (category === 'peer') { // special peer message
                            type = 'peer_msg';
                        }
                        else if (msg.key.fromMe) { // message was sent by us from a different device
                            type = 'sender';
                            // need to specially handle this case
                            if ((0, WABinary_1.isJidUser)(receiptRemoteJid) || (0, WABinary_1.isLidUser)(receiptRemoteJid)) {
                                participant = author;
                            }
                        }
                        else if (!sendActiveReceipts) {
                            type = 'inactive';
                        }
                        await sendReceipt(receiptRemoteJid, participant, [msg.key.id], type);`
      }
    ])

    const patchedSend = patchFile(sendPath, [
      {
        label: 'send-receipt-lid-sender',
        from: `        if (type === 'sender' && WABinary_1.isJidUser(jid)) {`,
        to: `        if (type === 'sender' && (WABinary_1.isJidUser(jid) || WABinary_1.isLidUser(jid))) {`
      },
      {
        label: 'relay-default-ai-false',
        from: `    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, cachedGroupMetadata, useCachedGroupMetadata, statusJidList, AI = true }) => {`,
        to: `    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, cachedGroupMetadata, useCachedGroupMetadata, statusJidList, AI = false }) => {`
      },
      {
        label: 'relay-private-lid-and-self-fanout',
        from: `                const { user: meUser } = WABinary_1.jidDecode(meId);
                if (!participant) {
                    devices.push({ user })
                    if (user !== meUser) {
                        devices.push({ user: meUser })
                    }

                    if (additionalAttributes?.['category'] !== 'peer') {
                        const additionalDevices = await getUSyncDevices([meId, jid], !!useUserDevicesCache, true)

                        devices.push(...additionalDevices)
                    }
                }
                const allJids = [];
                const meJids = [];
                const otherJids = [];
                for (const { user, device } of devices) {
                    const isMe = user === meUser
                    const jid = WABinary_1.jidEncode(isMe && isLid ? authState.creds?.me?.lid?.split(':')[0] || user : user, isLid ? 'lid' : 's.whatsapp.net', device)

                    if (isMe) {
                        meJids.push(jid)
                    }

                    else {
                        otherJids.push(jid)
                    }

                    allJids.push(jid)
                }`,
        to: `                const { user: meUser, device: meDevice } = WABinary_1.jidDecode(meId);
                const meLidUser = WABinary_1.jidDecode(authState.creds?.me?.lid)?.user;
                const isSelfChat = isLid ? (!!meLidUser && user === meLidUser) : (user === meUser);
                if (!participant) {
                    devices.push({ user })
                    if (!isSelfChat) {
                        devices.push({ user: isLid && meLidUser ? meLidUser : meUser })
                    }

                    if (additionalAttributes?.['category'] !== 'peer') {
                        const mySyncJid = isLid && authState.creds?.me?.lid ? authState.creds.me.lid : meId;
                        const additionalDevices = await getUSyncDevices([mySyncJid, jid], !!useUserDevicesCache, true)

                        devices.push(...additionalDevices)
                    }
                }
                const allJids = [];
                const meJids = [];
                const otherJids = [];
                const seenJids = new Set();
                for (const { user: devUser, device } of devices) {
                    const isMe = devUser === meUser || (!!meLidUser && devUser === meLidUser)
                    if (isMe && meDevice && device === meDevice) continue
                    const encodedUser = isMe && isLid && meLidUser ? meLidUser : devUser
                    const targetJid = WABinary_1.jidEncode(encodedUser, isLid ? 'lid' : 's.whatsapp.net', device)
                    if (seenJids.has(targetJid)) continue
                    seenJids.add(targetJid)

                    if (isMe) {
                        meJids.push(targetJid)
                    }

                    else {
                        otherJids.push(targetJid)
                    }

                    allJids.push(targetJid)
                }`
      }
    ])

    const patchedDecode = patchFile(decodePath, [
      {
        label: 'decode-me-lid-fallback',
        from: `    const isMeLid = (jid) => (0, WABinary_1.areJidsSameUser)(jid, meLid);`,
        to: `    const isMeLid = (jid) => (!!meLid && (0, WABinary_1.areJidsSameUser)(jid, meLid)) || (!!stanza.attrs.sender_pn && (0, WABinary_1.areJidsSameUser)(jid, from) && isMe(stanza.attrs.sender_pn));`
      }
    ])

    if (patchedRecv || patchedSend || patchedDecode) {
      console.log('[PATCH] lilys-baileys patched for private chat LID/self/business support.')
    }
  } catch (err) {
    console.warn('[PATCH] Failed to apply lilys-baileys patch:', err.message)
  }
}

applyBaileysPatches()

module.exports = { applyBaileysPatches }
