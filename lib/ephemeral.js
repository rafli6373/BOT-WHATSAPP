const { AsyncLocalStorage } = require('async_hooks');

const CONTEXT_INFO_MESSAGE_TYPES = new Set([
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'stickerMessage',
    'documentMessage',
    'contactMessage',
    'contactsArrayMessage',
    'locationMessage',
    'liveLocationMessage',
    'buttonsMessage',
    'templateMessage',
    'listMessage',
    'interactiveMessage',
    'pollCreationMessage',
    'eventMessage',
    'orderMessage',
    'productMessage',
    'albumMessage'
]);

const WRAPPER_KEYS = [
    'deviceSentMessage',
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage'
];

const SKIP_PROTO_TYPES = new Set([
    'protocolMessage',
    'reactionMessage',
    'encReactionMessage',
    'senderKeyDistributionMessage',
    'pollUpdateMessage',
    'pinInChatMessage',
    'keepInChatMessage',
    'encEventResponseMessage',
    'groupStatusMessageV2',
    'statusMentionMessage',
    'call',
    'bcallMessage'
]);

const NON_EXPIRABLE_CONTENT_KEYS = [
    'react',
    'delete',
    'edit',
    'disappearingMessagesInChat',
    'sharePhoneNumber',
    'requestPhoneNumber',
    'pin',
    'groupStatusMessage'
];

function toSafeNumber(val) {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
    if (typeof val === 'bigint') return val > 0n ? Number(val) : 0;
    if (typeof val === 'string') {
        const n = Number(val);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    if (typeof val === 'object' && typeof val.toNumber === 'function') {
        const n = val.toNumber();
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    if (typeof val === 'object' && typeof val.low === 'number') {
        const n = Number(val.low);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    return 0;
}

function isExpirableJid(jid) {
    if (!jid || typeof jid !== 'string') return false;
    if (jid === 'status@broadcast') return false;
    if (jid.endsWith('@newsletter') || jid.endsWith('@broadcast') || jid.endsWith('@call')) return false;
    return jid.endsWith('@g.us') || jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

function isContentExpirable(content) {
    if (!content || typeof content !== 'object') return false;
    for (const key of NON_EXPIRABLE_CONTENT_KEYS) {
        if (key in content && content[key] !== undefined && content[key] !== false) {
            return false;
        }
    }
    return true;
}

function unwrapMessageContainer(message) {
    let current = message;
    for (let i = 0; i < 6; i++) {
        if (!current || typeof current !== 'object') return null;
        let next = null;
        for (const wrapperKey of WRAPPER_KEYS) {
            if (current[wrapperKey] && typeof current[wrapperKey] === 'object' && current[wrapperKey].message) {
                next = current[wrapperKey].message;
                break;
            }
        }
        if (!next) break;
        current = next;
    }
    return current;
}

function extractExpirationFromProto(rawMsg) {
    if (!rawMsg || typeof rawMsg !== 'object') return null;

    if (rawMsg.protocolMessage && Number(rawMsg.protocolMessage.type) === 3) {
        return {
            isSettingUpdate: true,
            duration: toSafeNumber(rawMsg.protocolMessage.ephemeralExpiration),
            settingTimestamp: 0
        };
    }

    const inner = unwrapMessageContainer(rawMsg);
    if (!inner || typeof inner !== 'object') return null;

    if (inner.protocolMessage && Number(inner.protocolMessage.type) === 3) {
        return {
            isSettingUpdate: true,
            duration: toSafeNumber(inner.protocolMessage.ephemeralExpiration),
            settingTimestamp: 0
        };
    }

    const keys = Object.keys(inner).filter(k => k !== 'messageContextInfo' && inner[k] !== null && inner[k] !== undefined);
    for (const key of keys) {
        if (SKIP_PROTO_TYPES.has(key)) return null;
    }

    for (const key of keys) {
        if (CONTEXT_INFO_MESSAGE_TYPES.has(key) && typeof inner[key] === 'object') {
            const ctx = inner[key].contextInfo;
            const duration = toSafeNumber(ctx?.expiration);
            const settingTimestamp = toSafeNumber(ctx?.ephemeralSettingTimestamp);
            if (duration > 0) {
                return {
                    isSettingUpdate: false,
                    isRegularMessage: true,
                    duration,
                    settingTimestamp
                };
            }
            return {
                isSettingUpdate: false,
                isRegularMessage: true,
                duration: 0,
                settingTimestamp: 0
            };
        }
    }

    if (typeof inner.conversation === 'string' && inner.conversation.length > 0) {
        return {
            isSettingUpdate: false,
            isRegularMessage: true,
            duration: 0,
            settingTimestamp: 0
        };
    }

    return null;
}

function injectExpirationIntoMessage(message, expiration, settingTimestamp = 0) {
    const duration = toSafeNumber(expiration);
    if (!message || typeof message !== 'object' || duration <= 0) return message;

    const inner = unwrapMessageContainer(message);
    if (!inner || typeof inner !== 'object') return message;

    const keys = Object.keys(inner).filter(k => k !== 'messageContextInfo' && inner[k] !== null && inner[k] !== undefined);
    if (keys.length === 0) return message;

    for (const key of keys) {
        if (SKIP_PROTO_TYPES.has(key)) return message;
    }

    const contentKey = keys.find(k => CONTEXT_INFO_MESSAGE_TYPES.has(k) && typeof inner[k] === 'object');
    if (contentKey) {
        const payload = inner[contentKey];
        if (!payload.contextInfo || typeof payload.contextInfo !== 'object') {
            payload.contextInfo = { expiration: duration };
        } else if (!toSafeNumber(payload.contextInfo.expiration)) {
            payload.contextInfo.expiration = duration;
        }
        const safeTs = toSafeNumber(settingTimestamp);
        if (safeTs > 0 && !toSafeNumber(payload.contextInfo.ephemeralSettingTimestamp)) {
            payload.contextInfo.ephemeralSettingTimestamp = safeTs;
        }
        return message;
    }

    if (typeof inner.conversation === 'string') {
        const text = inner.conversation;
        delete inner.conversation;
        const contextInfo = { expiration: duration };
        const safeTs = toSafeNumber(settingTimestamp);
        if (safeTs > 0) contextInfo.ephemeralSettingTimestamp = safeTs;
        inner.extendedTextMessage = { text, contextInfo };
    }

    return message;
}

function createEphemeralTracker({ ttlMs = 5 * 60 * 1000, metadataTimeoutMs = 4000 } = {}) {
    const cache = new Map();
    const inflight = new Map();
    const storage = new AsyncLocalStorage();
    let sockRef = null;

    function setChatExpiration(jid, duration, settingTimestamp = 0, confirmed = true) {
        if (!isExpirableJid(jid)) return;
        const safeDuration = toSafeNumber(duration);
        const existing = cache.get(jid);
        const safeTs = toSafeNumber(settingTimestamp) || (safeDuration > 0 && existing?.duration === safeDuration ? existing.settingTimestamp : 0);
        cache.set(jid, {
            duration: safeDuration,
            settingTimestamp: safeDuration > 0 ? safeTs : 0,
            updatedAt: Date.now(),
            confirmed
        });
    }

    function invalidateChat(jid) {
        if (jid) cache.delete(jid);
    }

    function handleIncomingMessage(msg) {
        const jid = msg?.key?.remoteJid;
        if (!isExpirableJid(jid) || !msg?.message) return;

        const extracted = extractExpirationFromProto(msg.message);
        if (!extracted) return;

        if (extracted.isSettingUpdate) {
            setChatExpiration(
                jid,
                extracted.duration,
                extracted.settingTimestamp || toSafeNumber(msg.messageTimestamp),
                true
            );
            return;
        }

        // Jangan biarkan pesan bot sendiri menimpa status pesan sementara
        if (msg.key?.fromMe) return;

        if (extracted.duration > 0) {
            setChatExpiration(jid, extracted.duration, extracted.settingTimestamp, true);
        } else if (extracted.isRegularMessage) {
            if (!jid.endsWith('@g.us')) {
                setChatExpiration(jid, 0, 0, true);
            } else {
                const existing = cache.get(jid);
                if (existing && existing.duration > 0) {
                    // Refresh via groupMetadata pada pengiriman berikutnya agar tidak salah reset dari bot lain
                    invalidateChat(jid);
                }
            }
        }
    }

    function attachSocket(sock) {
        sockRef = sock;
        if (!sock?.ev?.on) return;

        sock.ev.on('messages.upsert', ({ messages }) => {
            if (!Array.isArray(messages)) return;
            for (const msg of messages) {
                try {
                    handleIncomingMessage(msg);
                } catch {}
            }
        });

        sock.ev.on('groups.update', (updates) => {
            if (!Array.isArray(updates)) return;
            for (const u of updates) {
                if (!u?.id) continue;
                if ('ephemeralDuration' in u || 'ephemeralExpiration' in u) {
                    setChatExpiration(u.id, u.ephemeralDuration ?? u.ephemeralExpiration ?? 0, 0, true);
                }
            }
        });

        sock.ev.on('groups.upsert', (groups) => {
            if (!Array.isArray(groups)) return;
            for (const g of groups) {
                if (!g?.id) continue;
                if ('ephemeralDuration' in g || 'ephemeralExpiration' in g) {
                    setChatExpiration(g.id, g.ephemeralDuration ?? g.ephemeralExpiration ?? 0, 0, true);
                }
            }
        });

        const handleChatRecords = (chats) => {
            if (!Array.isArray(chats)) return;
            for (const c of chats) {
                if (!c?.id || !isExpirableJid(c.id)) continue;
                if ('ephemeralExpiration' in c) {
                    setChatExpiration(c.id, c.ephemeralExpiration || 0, c.ephemeralSettingTimestamp || 0, true);
                }
            }
        };

        sock.ev.on('chats.update', handleChatRecords);
        sock.ev.on('chats.upsert', handleChatRecords);
        sock.ev.on('messaging-history.set', ({ chats }) => handleChatRecords(chats));
    }

    async function fetchGroupExpiration(jid) {
        if (!sockRef || typeof sockRef.groupMetadata !== 'function') {
            return { duration: 0, settingTimestamp: 0 };
        }

        if (inflight.has(jid)) {
            return inflight.get(jid);
        }

        const promise = (async () => {
            let timer;
            try {
                const meta = await Promise.race([
                    sockRef.groupMetadata(jid),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error('groupMetadata timeout')), metadataTimeoutMs);
                    })
                ]);
                const duration = toSafeNumber(meta?.ephemeralDuration ?? meta?.ephemeralExpiration);
                setChatExpiration(jid, duration, 0, true);
                return { duration, settingTimestamp: 0 };
            } catch {
                return { duration: 0, settingTimestamp: 0 };
            } finally {
                if (timer) clearTimeout(timer);
                inflight.delete(jid);
            }
        })();

        inflight.set(jid, promise);
        return promise;
    }

    async function resolveExpiration(jid, options = {}, content = null) {
        if (!isExpirableJid(jid)) return { duration: 0, settingTimestamp: 0 };
        if (content && !isContentExpirable(content)) return { duration: 0, settingTimestamp: 0 };
        if (options && (options.ephemeralExpiration === 0 || options.ephemeralExpiration === false)) {
            return { duration: 0, settingTimestamp: 0 };
        }

        if (options?.quoted?.message && (!options.quoted.key?.remoteJid || options.quoted.key.remoteJid === jid)) {
            const fromQuoted = extractExpirationFromProto(options.quoted.message);
            if (fromQuoted && fromQuoted.duration > 0) {
                setChatExpiration(jid, fromQuoted.duration, fromQuoted.settingTimestamp, true);
                return { duration: fromQuoted.duration, settingTimestamp: fromQuoted.settingTimestamp };
            }
        }

        const cached = cache.get(jid);
        if (cached && Date.now() - cached.updatedAt < ttlMs) {
            if (cached.duration > 0) {
                return { duration: cached.duration, settingTimestamp: cached.settingTimestamp };
            }
            const explicit = toSafeNumber(options?.ephemeralExpiration);
            if (explicit > 0) return { duration: explicit, settingTimestamp: 0 };
            if (cached.confirmed) return { duration: 0, settingTimestamp: 0 };
        }

        if (jid.endsWith('@g.us')) {
            const fromGroup = await fetchGroupExpiration(jid);
            if (fromGroup.duration > 0) return fromGroup;
        }

        const explicit = toSafeNumber(options?.ephemeralExpiration);
        if (explicit > 0) return { duration: explicit, settingTimestamp: 0 };
        return { duration: 0, settingTimestamp: 0 };
    }

    function runWithExpiration(jid, info, fn) {
        if (!info || !(info.duration > 0)) {
            return fn();
        }
        return storage.run({ jid, duration: info.duration, settingTimestamp: info.settingTimestamp || 0 }, fn);
    }

    function patchOutgoingMessage(message) {
        const ctx = storage.getStore();
        if (!ctx || !(ctx.duration > 0)) return message;
        return injectExpirationIntoMessage(message, ctx.duration, ctx.settingTimestamp);
    }

    return {
        attachSocket,
        setChatExpiration,
        invalidateChat,
        resolveExpiration,
        runWithExpiration,
        patchOutgoingMessage,
        injectExpirationIntoMessage
    };
}

module.exports = {
    createEphemeralTracker,
    injectExpirationIntoMessage,
    extractExpirationFromProto,
    isExpirableJid,
    isContentExpirable
};
