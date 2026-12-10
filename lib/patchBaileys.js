const fs = require('fs')
const path = require('path')

const PATCH_MARKER = '/* PAYMIRA_PC_LID_PATCH_V4 */'
const OLD_MARKERS = ['/* PAYMIRA_PC_LID_PATCH_V3 */', '/* PAYMIRA_PC_LID_PATCH_V2 */', '/* PAYMIRA_PC_LID_PATCH_V1 */']

function patchFile(filePath, transforms) {
  if (!fs.existsSync(filePath)) return false
  let content = fs.readFileSync(filePath, 'utf8')
  if (content.includes(PATCH_MARKER)) return false

  let hadOldMarker = false
  for (const oldMarker of OLD_MARKERS) {
    if (content.startsWith(`${oldMarker}\n`)) {
      content = content.slice(oldMarker.length + 1)
      hadOldMarker = true
    } else if (content.startsWith(`${oldMarker}\r\n`)) {
      content = content.slice(oldMarker.length + 2)
      hadOldMarker = true
    }
  }

  let changed = false
  let failed = 0
  for (const { from, to, label } of transforms) {
    const candidates = Array.isArray(from) ? from : [from]
    if (content.includes(to)) {
      continue
    }
    const matched = candidates.find(candidate => candidate && content.includes(candidate))
    if (matched) {
      content = content.replace(matched, to)
      changed = true
    } else {
      failed += 1
      console.warn(`[PATCH] Skip hunk (${label}) in ${path.basename(filePath)}: pattern mismatch`)
    }
  }

  if ((changed || hadOldMarker) && failed === 0) {
    content = `${PATCH_MARKER}\n${content}`
    fs.writeFileSync(filePath, content, 'utf8')
  } else if (changed) {
    fs.writeFileSync(filePath, content, 'utf8')
  }
  return changed || hadOldMarker
}

function applyBaileysPatches() {
  try {
    const baileysDir = path.dirname(require.resolve('lilys-baileys/package.json'))
    const recvPath = path.join(baileysDir, 'lib', 'Socket', 'messages-recv.js')
    const sendPath = path.join(baileysDir, 'lib', 'Socket', 'messages-send.js')
    const decodePath = path.join(baileysDir, 'lib', 'Utils', 'decode-wa-message.js')

    const patchedRecv = patchFile(recvPath, [
      {
        label: 'add-badmac-reset-and-lid-map',
        from: [
          `    const retryMutex = (0, make_mutex_1.makeMutex)();
    const badMacResetCache = new Map();`,
          `    const retryMutex = (0, make_mutex_1.makeMutex)();`
        ],
        to: `    const retryMutex = (0, make_mutex_1.makeMutex)();
    const badMacResetCache = new Map();
    const pnToLidMap = (authState._pnToLidMap = authState._pnToLidMap || new Map());
    const rememberPnLid = (pnJid, lidJid) => {
        if (!pnJid || !lidJid) return;
        const pnUser = (0, WABinary_1.jidDecode)(pnJid)?.user;
        const normLid = (0, WABinary_1.jidNormalizedUser)(lidJid);
        if (pnUser && normLid && normLid.endsWith('@lid')) {
            pnToLidMap.set(pnUser, normLid);
        }
    };`
      },
      {
        label: 'skip-placeholder-delay-when-forcing-prekeys',
        from: `        if (retryCount === 1) {
            //request a resend via phone
            const msgId = await requestPlaceholderResend(msgKey);
            logger.debug(\`sendRetryRequest: requested placeholder resend for message \${msgId}\`);
        }`,
        to: `        if (retryCount === 1 && !forceIncludeKeys) {
            //request a resend via phone
            const msgId = await requestPlaceholderResend(msgKey);
            logger.debug(\`sendRetryRequest: requested placeholder resend for message \${msgId}\`);
        }`
      },
      {
        label: 'fix-sendMessagesAgain-keys-and-private-retry',
        from: [
          `    const sendMessagesAgain = async (key, ids, retryNode) => {
        var _a;
        // todo: implement a cache to store the last 256 sent messages (copy whatsmeow)
        const msgs = await Promise.all(ids.map(id => getMessage({ ...key, id })));
        const remoteJid = key.remoteJid;
        const participant = key.participant || remoteJid;
        // if it's the primary jid sending the request
        // just re-send the message to everyone
        // prevents the first message decryption failure
        const sendToAll = !((_a = (0, WABinary_1.jidDecode)(participant)) === null || _a === void 0 ? void 0 : _a.device);
        await assertSessions([participant], true);
        if ((0, WABinary_1.isJidGroup)(remoteJid)) {
            await authState.keys.set({ 'sender-key-memory': { [remoteJid]: null } });
        }
        logger.debug({ participant, sendToAll }, 'forced new session for retry recp');
        for (const [i, msg] of msgs.entries()) {
            if (msg) {
                updateSendMessageAgainCount(ids[i], participant);
                const msgRelayOpts = { messageId: ids[i] };
                if (sendToAll) {
                    msgRelayOpts.useUserDevicesCache = false;
                }
                else {
                    msgRelayOpts.participant = {
                        jid: participant,
                        count: +retryNode.attrs.count
                    };
                }
                await relayMessage(key.remoteJid, msg, msgRelayOpts);
            }
            else {
                logger.debug({ jid: key.remoteJid, id: ids[i] }, 'recv retry request, but message not available');
            }
        }
    };`
        ],
        to: `    const sendMessagesAgain = async (key, ids, retryNode, receiptNode) => {
        var _a;
        // todo: implement a cache to store the last 256 sent messages (copy whatsmeow)
        const msgs = await Promise.all(ids.map(id => getMessage({ ...key, id })));
        const remoteJid = key.remoteJid;
        const participant = key.participant || remoteJid;
        const isGroupChat = (0, WABinary_1.isJidGroup)(remoteJid);
        // Only broadcast sendToAll for groups; private chats must target the requesting device with retry count
        const sendToAll = isGroupChat && !((_a = (0, WABinary_1.jidDecode)(participant)) === null || _a === void 0 ? void 0 : _a.device);
        const retryCount = +((retryNode === null || retryNode === void 0 ? void 0 : retryNode.attrs) === null || (retryNode === null || retryNode === void 0 ? void 0 : retryNode.attrs) === void 0 ? void 0 : retryNode.attrs.count) || 1;
        let injectedFromReceipt = false;
        const keysNode = receiptNode && (0, WABinary_1.getBinaryNodeChild)(receiptNode, 'keys');
        const regNode = receiptNode && (0, WABinary_1.getBinaryNodeChild)(receiptNode, 'registration');
        if (keysNode && regNode) {
            try {
                const syntheticNode = {
                    tag: 'iq',
                    attrs: {},
                    content: [{
                        tag: 'list',
                        attrs: {},
                        content: [{
                            tag: 'user',
                            attrs: { jid: participant },
                            content: [
                                regNode,
                                ...(Array.isArray(keysNode.content) ? keysNode.content : [])
                            ]
                        }]
                    }]
                };
                await (0, Utils_1.parseAndInjectE2ESessions)(syntheticNode, signalRepository);
                injectedFromReceipt = true;
            }
            catch (err) {
                logger.warn({ err, participant }, 'failed to inject keys from retry receipt, falling back to assertSessions');
            }
        }
        if (!injectedFromReceipt) {
            try {
                const pAddr = signalRepository.jidToSignalProtocolAddress(participant);
                await authState.keys.set({ session: { [pAddr]: null } });
            }
            catch (_e) {}
            await assertSessions([participant], true);
        }
        if (isGroupChat) {
            await authState.keys.set({ 'sender-key-memory': { [remoteJid]: null } });
        }
        logger.debug({ participant, sendToAll, injectedFromReceipt }, 'forced new session for retry recp');
        for (const [i, msg] of msgs.entries()) {
            if (msg) {
                updateSendMessageAgainCount(ids[i], participant);
                const msgRelayOpts = { messageId: ids[i] };
                if (sendToAll) {
                    msgRelayOpts.useUserDevicesCache = false;
                }
                else {
                    msgRelayOpts.participant = {
                        jid: participant,
                        count: retryCount
                    };
                }
                console.log(\`[BAILEYS RETRY] Resending \${ids[i]} to \${participant} (chat=\${key.remoteJid}, count=\${retryCount}, keys=\${injectedFromReceipt})\`);
                await relayMessage(key.remoteJid, msg, msgRelayOpts);
            }
            else {
                console.log(\`[BAILEYS RETRY] Message \${ids[i]} not found in store for \${key.remoteJid} (participant=\${participant})\`);
                logger.debug({ jid: key.remoteJid, id: ids[i] }, 'recv retry request, but message not available');
            }
        }
    };`
      },
      {
        label: 'fix-handleReceipt-lid-and-retry',
        from: `        const isLid = attrs.from.includes('lid');
        const isNodeFromMe = (0, WABinary_1.areJidsSameUser)(attrs.participant || attrs.from, isLid ? (_a = authState.creds.me) === null || _a === void 0 ? void 0 : _a.lid : (_b = authState.creds.me) === null || _b === void 0 ? void 0 : _b.id);
        const remoteJid = !isNodeFromMe || (0, WABinary_1.isJidGroup)(attrs.from) ? attrs.from : attrs.recipient;
        const fromMe = !attrs.recipient || ((attrs.type === 'retry' || attrs.type === 'sender') && isNodeFromMe);`,
        to: `        const isLid = attrs.from.includes('lid');
        const myId = (_b = authState.creds.me) === null || _b === void 0 ? void 0 : _b.id;
        const myLid = (_a = authState.creds.me) === null || _a === void 0 ? void 0 : _a.lid;
        const receiptAuthor = attrs.participant || attrs.from;
        const isNodeFromMe = (!!myLid && (0, WABinary_1.areJidsSameUser)(receiptAuthor, myLid)) ||
            (!!myId && (0, WABinary_1.areJidsSameUser)(receiptAuthor, myId));
        const remoteJid = !isNodeFromMe || (0, WABinary_1.isJidGroup)(attrs.from) ? attrs.from : (attrs.recipient || attrs.from);
        const fromMe = !attrs.recipient || attrs.type === 'retry' || (attrs.type === 'sender' && isNodeFromMe);`
      },
      {
        label: 'pass-receipt-node-and-log-retry-error',
        from: [
          `                                    await sendMessagesAgain(key, ids, retryNode);
                                }
                                catch (error) {
                                    logger.error({ key, ids, trace: error.stack }, 'error in sending message again');
                                }`,
          `                                    await sendMessagesAgain(key, ids, retryNode, node);
                                }
                                catch (error) {
                                    logger.error({ key, ids, trace: error.stack }, 'error in sending message again');
                                }`
        ],
        to: `                                    await sendMessagesAgain(key, ids, retryNode, node);
                                }
                                catch (error) {
                                    console.error('[BAILEYS RETRY ERROR]', error?.message || error);
                                    logger.error({ key, ids, trace: error.stack }, 'error in sending message again');
                                }`
      },
      {
        label: 'auto-recover-bad-mac-session',
        from: `                    if (msg.messageStubType === WAProto_1.proto.WebMessageInfo.StubType.CIPHERTEXT) {
                        if (((_a = msg === null || msg === void 0 ? void 0 : msg.messageStubParameters) === null || _a === void 0 ? void 0 : _a[0]) === Utils_1.MISSING_KEYS_ERROR_TEXT) {
                            return sendMessageAck(node, Utils_1.NACK_REASONS.ParsingError);
                        }
                        retryMutex.mutex(async () => {
                            if (ws.isOpen) {
                                if ((0, WABinary_1.getBinaryNodeChild)(node, 'unavailable')) {
                                    return;
                                }
                                const encNode = (0, WABinary_1.getBinaryNodeChild)(node, 'enc');
                                await sendRetryRequest(node, !encNode);
                                if (retryRequestDelayMs) {
                                    await (0, Utils_1.delay)(retryRequestDelayMs);
                                }
                            }
                            else {
                                logger.debug({ node }, 'connection closed, ignoring retry req');
                            }
                        });
                    }`,
        to: `                    if (msg.messageStubType === WAProto_1.proto.WebMessageInfo.StubType.CIPHERTEXT) {
                        const stubErr = String(((_a = msg === null || msg === void 0 ? void 0 : msg.messageStubParameters) === null || _a === void 0 ? void 0 : _a[0]) || '');
                        if (stubErr === Utils_1.MISSING_KEYS_ERROR_TEXT) {
                            return sendMessageAck(node, Utils_1.NACK_REASONS.ParsingError);
                        }
                        const isSessionError = /no matching sessions|bad mac|no session/i.test(stubErr);
                        retryMutex.mutex(async () => {
                            if (ws.isOpen) {
                                if ((0, WABinary_1.getBinaryNodeChild)(node, 'unavailable')) {
                                    return;
                                }
                                if (isSessionError && author) {
                                    try {
                                        const authorAddr = signalRepository.jidToSignalProtocolAddress(author);
                                        const lastReset = badMacResetCache.get(authorAddr) || 0;
                                        if (Date.now() - lastReset > 15000) {
                                            badMacResetCache.set(authorAddr, Date.now());
                                            await authState.keys.set({ session: { [authorAddr]: null } });
                                            console.log(\`[BAILEYS BAD_MAC] Reset corrupted session \${authorAddr}; requesting immediate prekey retry.\`);
                                        }
                                    }
                                    catch (resetErr) {
                                        logger.warn({ resetErr, author }, 'failed to reset corrupted session');
                                    }
                                }
                                const encNode = (0, WABinary_1.getBinaryNodeChild)(node, 'enc');
                                await sendRetryRequest(node, !encNode || isSessionError);
                                if (retryRequestDelayMs) {
                                    await (0, Utils_1.delay)(retryRequestDelayMs);
                                }
                            }
                            else {
                                logger.debug({ node }, 'connection closed, ignoring retry req');
                            }
                        });
                    }`
      },
      {
        label: 'remember-group-participant-pn-lid',
        from: `                        if ((_b = msg.key.participant) === null || _b === void 0 ? void 0 : _b.endsWith('@lid')) {
                            msg.key.participant = node.attrs.participant_pn || authState.creds.me.id;
                        }`,
        to: `                        if ((_b = msg.key.participant) === null || _b === void 0 ? void 0 : _b.endsWith('@lid')) {
                            if (node.attrs.participant_pn) {
                                rememberPnLid(node.attrs.participant_pn, msg.key.participant);
                            }
                            msg.key.participant = node.attrs.participant_pn || authState.creds.me.id;
                        }`
      },
      {
        label: 'private-chat-lid-fallback-and-mapping',
        from: [
          `                        if (!(0, WABinary_1.isJidGroup)(msg.key.remoteJid) && (0, WABinary_1.isLidUser)(msg.key.remoteJid)) {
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
          `                        const receiptRemoteJid = msg.key.remoteJid;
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
        ],
        to: `                        const receiptRemoteJid = msg.key.remoteJid;
                        if (node.attrs.sender_lid && node.attrs.from && (0, WABinary_1.isJidUser)(node.attrs.from)) {
                            rememberPnLid(node.attrs.from, node.attrs.sender_lid);
                        }
                        if (node.attrs.recipient_lid && node.attrs.recipient && (0, WABinary_1.isJidUser)(node.attrs.recipient)) {
                            rememberPnLid(node.attrs.recipient, node.attrs.recipient_lid);
                        }
                        if (!(0, WABinary_1.isJidGroup)(msg.key.remoteJid) && (0, WABinary_1.isLidUser)(msg.key.remoteJid)) {
                            const originalLid = (0, WABinary_1.jidNormalizedUser)(msg.key.remoteJid);
                            const resolvedPn = msg.key.fromMe
                                ? (node.attrs.recipient_pn || node.attrs.peer_recipient_pn)
                                : (node.attrs.sender_pn || node.attrs.peer_recipient_pn);
                            if (resolvedPn) {
                                rememberPnLid(resolvedPn, originalLid);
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
      },
      {
        label: 'log-ack-errors',
        from: `        if (attrs.error) {
            logger.warn({ attrs }, 'received error in ack');`,
        to: `        if (attrs.error) {
            console.warn(\`[BAILEYS ACK ERROR] id=\${attrs.id} from=\${attrs.from} error=\${attrs.error} phash=\${attrs.phash || '-'}\`);
            logger.warn({ attrs }, 'received error in ack');`
      }
    ])

    const patchedSend = patchFile(sendPath, [
      {
        label: 'assert-sessions-identity-reason',
        from: `                        content: jidsRequiringFetch.map(jid => ({
                            tag: 'user',
                            attrs: { jid },
                        }))`,
        to: `                        content: jidsRequiringFetch.map(jid => ({
                            tag: 'user',
                            attrs: force ? { jid, reason: 'identity' } : { jid },
                        }))`
      },
      {
        label: 'send-receipt-lid-sender',
        from: `        if (type === 'sender' && WABinary_1.isJidUser(jid)) {`,
        to: `        if (type === 'sender' && (WABinary_1.isJidUser(jid) || WABinary_1.isLidUser(jid))) {`
      },
      {
        label: 'relay-default-ai-false-and-lid-upgrade',
        from: [
          `    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, cachedGroupMetadata, useCachedGroupMetadata, statusJidList, AI = true }) => {
        const meId = authState.creds.me.id;
        let shouldIncludeDeviceIdentity = false;
        let didPushAdditional = false
        const { user, server } = WABinary_1.jidDecode(jid);`,
          `    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, cachedGroupMetadata, useCachedGroupMetadata, statusJidList, AI = false }) => {
        const meId = authState.creds.me.id;
        let shouldIncludeDeviceIdentity = false;
        let didPushAdditional = false
        const { user, server } = WABinary_1.jidDecode(jid);`
        ],
        to: `    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, cachedGroupMetadata, useCachedGroupMetadata, statusJidList, AI = false }) => {
        const meId = authState.creds.me.id;
        const meLid = authState.creds?.me?.lid;
        const isRetryResend = Boolean(participant && participant.jid);
        let shouldIncludeDeviceIdentity = isRetryResend;
        let didPushAdditional = false;
        const pnToLidMap = authState._pnToLidMap;
        const origDecoded = WABinary_1.jidDecode(jid);
        const canUpgradeToLid = !isRetryResend &&
            (origDecoded === null || origDecoded === void 0 ? void 0 : origDecoded.server) === 's.whatsapp.net' &&
            (additionalAttributes === null || additionalAttributes === void 0 ? void 0 : additionalAttributes['category']) !== 'peer' &&
            !!meLid &&
            !!pnToLidMap &&
            pnToLidMap.has(origDecoded.user);
        const effectiveJid = canUpgradeToLid ? pnToLidMap.get(origDecoded.user) : jid;
        const { user, server } = WABinary_1.jidDecode(effectiveJid);`
      },
      {
        label: 'relay-meMsg-context-and-participant-count',
        from: [
          `        const meMsg = {
            deviceSentMessage: {
                destinationJid,
                message
            }
        };
        const extraAttrs = {}
        const messages = Utils_1.normalizeMessageContent(message)  
        const buttonType = getButtonType(messages);
        if (participant) {
            // when the retry request is not for a group
            // only send to the specific device that asked for a retry
            // otherwise the message is sent out to every device that should be a recipient
            if (!isGroup && !isStatus) {
                additionalAttributes = { ...additionalAttributes, 'device_fanout': 'false' };
            }
            const { user, device } = WABinary_1.jidDecode(participant.jid);
            devices.push({ user, device });
        }`,
          `        const meMsg = {
            deviceSentMessage: {
                destinationJid,
                message
            }
        };
        const extraAttrs = {}
        const messages = Utils_1.normalizeMessageContent(message)  
        const buttonType = getButtonType(messages);
        if (participant) {
            // when the retry request is not for a group
            // only send to the specific device that asked for a retry
            // otherwise the message is sent out to every device that should be a recipient
            if (!isGroup && !isStatus) {
                additionalAttributes = { ...additionalAttributes, 'device_fanout': 'false' };
            }
            if (participant.count) {
                extraAttrs['count'] = participant.count.toString();
            }
            const { user, device, server: participantServer } = WABinary_1.jidDecode(participant.jid);
            devices.push({ user, device, server: participantServer });
        }`
        ],
        to: `        const meMsg = {
            deviceSentMessage: {
                destinationJid,
                message
            },
            messageContextInfo: message === null || message === void 0 ? void 0 : message.messageContextInfo
        };
        const extraAttrs = {}
        const messages = Utils_1.normalizeMessageContent(message)  
        const buttonType = getButtonType(messages);
        if (participant) {
            // when the retry request is not for a group
            // only send to the specific device that asked for a retry
            // otherwise the message is sent out to every device that should be a recipient
            if (!isGroup && !isStatus) {
                additionalAttributes = { ...additionalAttributes, 'device_fanout': 'false' };
            }
            if (participant.count) {
                extraAttrs['count'] = participant.count.toString();
            }
            const { user, device, server: participantServer } = WABinary_1.jidDecode(participant.jid);
            devices.push({ user, device, server: participantServer });
        }`
      },
      {
        label: 'relay-private-lid-and-bare-enc-retry',
        from: [
          `                const { user: meUser } = WABinary_1.jidDecode(meId);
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
                }
                await assertSessions(allJids, false);
                const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                    createParticipantNodes(meJids, meMsg, extraAttrs),
                    createParticipantNodes(otherJids, message, extraAttrs)
                ])
                participants.push(...meNodes);
                participants.push(...otherNodes);
                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2;`,
          `                const { user: meUser, device: meDevice } = WABinary_1.jidDecode(meId);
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
                }
                await assertSessions(allJids, false);
                const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                    createParticipantNodes(meJids, meMsg, extraAttrs),
                    createParticipantNodes(otherJids, message, extraAttrs)
                ])
                participants.push(...meNodes);
                participants.push(...otherNodes);
                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2;`,
          `                const { user: meUser, device: meDevice } = WABinary_1.jidDecode(meId);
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
                for (const { user: devUser, device, server: devServer } of devices) {
                    const isMe = devUser === meUser || (!!meLidUser && devUser === meLidUser)
                    if (!participant && isMe && meDevice && device === meDevice) continue
                    const targetServer = devServer || (isLid ? 'lid' : 's.whatsapp.net')
                    const encodedUser = isMe && targetServer === 'lid' && meLidUser ? meLidUser : devUser
                    const targetJid = WABinary_1.jidEncode(encodedUser, targetServer, device)
                    if (seenJids.has(targetJid)) continue
                    seenJids.add(targetJid)

                    if (isMe) {
                        meJids.push(targetJid)
                    }

                    else {
                        otherJids.push(targetJid)
                    }

                    allJids.push(targetJid)
                }
                await assertSessions(allJids, false);
                const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                    createParticipantNodes(meJids, meMsg, extraAttrs),
                    createParticipantNodes(otherJids, message, extraAttrs)
                ])
                participants.push(...meNodes);
                participants.push(...otherNodes);
                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2;`
        ],
        to: `                const { user: meUser, device: meDevice } = WABinary_1.jidDecode(meId);
                const meLidUser = WABinary_1.jidDecode(meLid)?.user;
                if (isRetryResend) {
                    const pJid = participant.jid;
                    const isMe = WABinary_1.areJidsSameUser(pJid, meId) || (!!meLid && WABinary_1.areJidsSameUser(pJid, meLid));
                    const payloadToEncrypt = isMe ? meMsg : message;
                    const patchedRetry = await patchMessageBeforeSending(payloadToEncrypt, [pJid]);
                    const retryBytes = (0, Utils_1.encodeWAMessage)(patchedRetry);
                    const { type: retryEncType, ciphertext: retryCiphertext } = await signalRepository.encryptMessage({
                        jid: pJid,
                        data: retryBytes
                    });
                    binaryNodeContent.push({
                        tag: 'enc',
                        attrs: {
                            v: '2',
                            type: retryEncType,
                            count: String(participant.count || 1),
                            ...extraAttrs
                        },
                        content: retryCiphertext
                    });
                    shouldIncludeDeviceIdentity = true;
                }
                else {
                    const isSelfChat = isLid ? (!!meLidUser && user === meLidUser) : (user === meUser);
                    devices.push({ user });
                    if (!isSelfChat) {
                        devices.push({ user: isLid && meLidUser ? meLidUser : meUser });
                    }
                    if (additionalAttributes?.['category'] !== 'peer') {
                        const mySyncJid = isLid && meLid ? meLid : meId;
                        const additionalDevices = await getUSyncDevices([mySyncJid, effectiveJid], !!useUserDevicesCache, true);
                        devices.push(...additionalDevices);
                    }
                    const allJids = [];
                    const meJids = [];
                    const otherJids = [];
                    const seenJids = new Set();
                    for (const { user: devUser, device, server: devServer } of devices) {
                        const isMe = devUser === meUser || (!!meLidUser && devUser === meLidUser);
                        if (isMe && meDevice && device === meDevice) continue;
                        const targetServer = devServer || (isLid ? 'lid' : 's.whatsapp.net');
                        const encodedUser = isMe && targetServer === 'lid' && meLidUser ? meLidUser : devUser;
                        const targetJid = WABinary_1.jidEncode(encodedUser, targetServer, device);
                        if (seenJids.has(targetJid)) continue;
                        seenJids.add(targetJid);
                        if (isMe) {
                            meJids.push(targetJid);
                        }
                        else {
                            otherJids.push(targetJid);
                        }
                        allJids.push(targetJid);
                    }
                    await assertSessions(allJids, false);
                    const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                        createParticipantNodes(meJids, meMsg, extraAttrs),
                        createParticipantNodes(otherJids, message, extraAttrs)
                    ]);
                    participants.push(...meNodes);
                    participants.push(...otherNodes);
                    shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2;
                    if (additionalAttributes?.['category'] !== 'peer') {
                        console.log(\`[BAILEYS PC SEND] \${jid} -> \${destinationJid} (lid=\${isLid}, me=[\${meJids.join(',')}], other=[\${otherJids.join(',')}], devId=\${shouldIncludeDeviceIdentity})\`);
                    }
                }`
      },
      {
        label: 'relay-participant-self-lid-stanza-attrs',
        from: `                else if (WABinary_1.areJidsSameUser(participant.jid, meId)) {
                    stanza.attrs.to = participant.jid;
                    stanza.attrs.recipient = destinationJid;
                }`,
        to: `                else if (WABinary_1.areJidsSameUser(participant.jid, meId) || (authState.creds?.me?.lid && WABinary_1.areJidsSameUser(participant.jid, authState.creds.me.lid))) {
                    stanza.attrs.to = participant.jid;
                    stanza.attrs.recipient = destinationJid;
                }`
      },
      {
        label: 'preserve-sendMessage-ephemeralExpiration',
        from: `        sendMessage: async (jid, content, options = {}) => {
            const userJid = authState.creds.me.id;
            delete options.ephemeralExpiration
            const { filter = false, quoted } = options;`,
        to: `        sendMessage: async (jid, content, options = {}) => {
            const userJid = authState.creds.me.id;
            const { filter = false, quoted } = options;`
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
      console.log('[PATCH] lilys-baileys patched (V4: unified LID PC routing, bare-enc retry, Bad MAC auto-reset, ephemeralExpiration preserved).')
    }
  } catch (err) {
    console.warn('[PATCH] Failed to apply lilys-baileys patch:', err.message)
  }
}

applyBaileysPatches()

module.exports = { applyBaileysPatches }
