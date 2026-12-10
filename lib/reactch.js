const BASIC_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const REMOVE_KEYWORDS = new Set(['hapus', 'remove', 'unreact', 'clear', 'del', 'delete', 'off', '-']);

function normalizeEmoji(str) {
    return String(str || '').replace(/\uFE0F/g, '').trim();
}

const BASIC_REACTIONS_NORMALIZED = new Set(BASIC_REACTIONS.map(normalizeEmoji));

function isRemoveKeyword(token) {
    return REMOVE_KEYWORDS.has(String(token || '').trim().toLowerCase());
}

function isLikelyEmoji(str) {
    const s = String(str || '').trim();
    if (!s || s.length > 32) return false;
    return /[\p{Extended_Pictographic}\p{Regional_Indicator}]|^[#*0-9]\uFE0F?\u20E3$/u.test(s);
}

function extractEmojis(rawInput) {
    const raw = Array.isArray(rawInput) ? rawInput.join(' ') : String(rawInput || '');
    const trimmed = raw.trim();
    if (!trimmed) return { isRemove: false, emojis: [] };
    if (isRemoveKeyword(trimmed)) return { isRemove: true, emojis: [] };

    const parts = trimmed.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    if (parts.length === 1 && isRemoveKeyword(parts[0])) {
        return { isRemove: true, emojis: [] };
    }

    const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
        ? new Intl.Segmenter('en', { granularity: 'grapheme' })
        : null;

    const emojis = [];
    for (const part of parts) {
        if (segmenter) {
            const clusters = [...segmenter.segment(part)].map(x => x.segment);
            const emojiClusters = clusters.filter(isLikelyEmoji);
            if (emojiClusters.length > 0) {
                emojis.push(...emojiClusters);
                continue;
            }
        }
        if (isLikelyEmoji(part)) {
            emojis.push(part);
        }
    }

    return { isRemove: false, emojis };
}

function parseChannelTarget(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    const jidMatch = raw.match(/^(\d+@newsletter)(?:\/(\d+))?$/i);
    if (jidMatch) {
        return {
            type: 'jid',
            jid: jidMatch[1].toLowerCase(),
            inviteCode: null,
            serverId: jidMatch[2] || null
        };
    }

    let parsedUrl;
    try {
        parsedUrl = new URL(raw);
    } catch {
        return null;
    }

    if (!['https:', 'http:'].includes(parsedUrl.protocol)) return null;
    const host = parsedUrl.hostname.toLowerCase();
    if (!['whatsapp.com', 'www.whatsapp.com'].includes(host)) return null;

    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    if (segments[0]?.toLowerCase() !== 'channel' || !segments[1]) return null;

    const inviteCode = segments[1].trim();
    if (!/^[A-Za-z0-9_-]{8,}$/.test(inviteCode)) return null;

    const serverId = segments[2] && /^\d+$/.test(segments[2]) ? segments[2] : null;
    return {
        type: 'invite',
        jid: null,
        inviteCode,
        serverId
    };
}

function collectServerIdsFromNode(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (node.tag === 'message' && node.attrs && /^\d+$/.test(String(node.attrs.server_id || ''))) {
        const isRevoked = String(node.attrs.type || '').toLowerCase() === 'revoked';
        out.push({ id: String(node.attrs.server_id), isRevoked });
    }
    if (Array.isArray(node.content)) {
        for (const child of node.content) {
            collectServerIdsFromNode(child, out);
        }
    }
    return out;
}

async function fetchLatestServerId(sock, channelJid, inviteCode) {
    if (!sock || typeof sock.query !== 'function' || typeof sock.generateMessageTag !== 'function') {
        return null;
    }

    const attempts = [];
    if (channelJid) {
        attempts.push({
            to: 's.whatsapp.net',
            content: [{ tag: 'messages', attrs: { type: 'jid', jid: channelJid, count: '5' } }]
        });
    }
    if (inviteCode) {
        attempts.push({
            to: 's.whatsapp.net',
            content: [{ tag: 'messages', attrs: { type: 'invite', key: inviteCode, count: '5' } }]
        });
    }
    if (channelJid) {
        attempts.push({
            to: channelJid,
            content: [{ tag: 'message_updates', attrs: { count: '5', since: '0' } }]
        });
    }

    for (const attempt of attempts) {
        try {
            const iq = await sock.query({
                tag: 'iq',
                attrs: {
                    id: sock.generateMessageTag(),
                    type: 'get',
                    xmlns: 'newsletter',
                    to: attempt.to
                },
                content: attempt.content
            });

            const items = collectServerIdsFromNode(iq);
            const active = items.filter(item => !item.isRevoked);
            const pool = active.length > 0 ? active : items;
            if (pool.length > 0) {
                pool.sort((a, b) => {
                    const diff = BigInt(b.id) - BigInt(a.id);
                    return diff > 0n ? 1 : diff < 0n ? -1 : 0;
                });
                return pool[0].id;
            }
        } catch {
            // Fallback ke metode berikutnya
        }
    }

    return null;
}

async function reactChannel(sock, link, emojiInput, explicitServerId = null) {
    try {
        if (!sock || typeof sock.newsletterReactMessage !== 'function' || typeof sock.newsletterMetadata !== 'function') {
            return {
                success: false,
                status: false,
                message: 'Socket Baileys saat ini tidak mendukung fitur reaction channel (newsletterReactMessage).'
            };
        }

        const target = parseChannelTarget(link);
        if (!target) {
            return {
                success: false,
                status: false,
                message: 'Link Channel WhatsApp tidak valid.\nContoh: https://whatsapp.com/channel/0029Va.../123'
            };
        }

        const { isRemove, emojis } = extractEmojis(emojiInput);
        if (!isRemove && emojis.length === 0) {
            return {
                success: false,
                status: false,
                message: 'Masukkan minimal 1 emoji yang valid (atau ketik `hapus` untuk menghapus reaction).'
            };
        }

        let metadata;
        try {
            metadata = target.type === 'jid'
                ? await sock.newsletterMetadata('jid', target.jid)
                : await sock.newsletterMetadata('invite', target.inviteCode);
        } catch (metaErr) {
            return {
                success: false,
                status: false,
                message: `Gagal mengambil data channel WhatsApp: ${metaErr?.message || 'Channel tidak ditemukan.'}`
            };
        }

        const channelJid = metadata?.id || target.jid;
        if (!channelJid) {
            return {
                success: false,
                status: false,
                message: 'Channel WhatsApp tidak ditemukan atau link sudah tidak aktif.'
            };
        }

        const reactionMode = String(metadata?.reaction_codes || '').toUpperCase();
        const chosenEmoji = isRemove ? '' : emojis[0];

        if (!isRemove && reactionMode === 'NONE') {
            return {
                success: false,
                status: false,
                message: `Channel *${metadata?.name || channelJid}* menonaktifkan fitur reaction.`
            };
        }

        if (!isRemove && reactionMode === 'BASIC' && !BASIC_REACTIONS_NORMALIZED.has(normalizeEmoji(chosenEmoji))) {
            return {
                success: false,
                status: false,
                message: `Channel *${metadata?.name || channelJid}* hanya mengizinkan emoji dasar: ${BASIC_REACTIONS.join(' ')}`
            };
        }

        let serverId = explicitServerId && /^\d+$/.test(String(explicitServerId).trim())
            ? String(explicitServerId).trim()
            : target.serverId;
        let usedLatestFallback = false;

        if (!serverId) {
            serverId = await fetchLatestServerId(sock, channelJid, target.inviteCode);
            usedLatestFallback = Boolean(serverId);
        }

        if (!serverId) {
            return {
                success: false,
                status: false,
                message:
                    'ID postingan channel tidak ditemukan.\n' +
                    'Salin langsung *link postingan* di saluran (tekan lama postingan → *Salin tautan*), contoh:\n' +
                    '`https://whatsapp.com/channel/0029Va.../123`'
            };
        }

        await sock.newsletterReactMessage(channelJid, String(serverId), isRemove ? undefined : chosenEmoji);

        const targetLink = target.inviteCode
            ? `https://whatsapp.com/channel/${target.inviteCode}/${serverId}`
            : `${channelJid}/${serverId}`;

        return {
            success: true,
            status: true,
            removed: isRemove,
            link: targetLink,
            channelJid,
            channelName: metadata?.name || channelJid,
            serverId: String(serverId),
            usedLatestFallback,
            emoji: chosenEmoji,
            emojis: chosenEmoji,
            extraEmojiCount: isRemove ? 0 : Math.max(0, emojis.length - 1)
        };
    } catch (err) {
        const errMsg = err?.message || String(err);
        let friendly = errMsg;
        if (/404|item-not-found/i.test(errMsg)) {
            friendly = 'Postingan channel dengan ID tersebut tidak ditemukan atau sudah dihapus.';
        } else if (/401|403|not-authorized|forbidden/i.test(errMsg)) {
            friendly = 'WhatsApp menolak reaction pada channel/postingan ini (izin dibatasi).';
        } else if (/400|bad-request/i.test(errMsg)) {
            friendly = 'Permintaan reaction ditolak WhatsApp. Pastikan link mengarah ke postingan channel yang valid dan emoji didukung.';
        }

        return {
            success: false,
            status: false,
            message: friendly,
            error: errMsg
        };
    }
}

module.exports = {
    reactChannel,
    parseChannelTarget,
    extractEmojis,
    BASIC_REACTIONS
};
