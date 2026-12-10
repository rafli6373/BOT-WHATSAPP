const { reactChannel } = require('./reactch');

module.exports = async function reactChannelHandler(
    m,
    sock,
    prefix,
    command,
    args,
    pushname,
    botname,
    replyFn
) {
    if (args.length < 2) {
        return replyFn(
            `❌ *Format Salah!*\n\n` +
            `📌 *Format:*\n` +
            `${prefix + command} <link_post_channel> <emoji>\n\n` +
            `📖 *Contoh:*\n` +
            `${prefix + command} https://whatsapp.com/channel/0029Va.../123 ❤️`
        );
    }

    const link = args[0];
    const hasSeparateServerId = args.length >= 3 && /^\d+$/.test(args[1]);
    const explicitServerId = hasSeparateServerId ? args[1] : null;
    const emojiInput = hasSeparateServerId ? args.slice(2) : args.slice(1);

    try {
        await sock.sendMessage(m.chat, { react: { text: '⏳', key: m.key } });

        const result = await reactChannel(sock, link, emojiInput, explicitServerId);
        if (!result.success) {
            await sock.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
            return replyFn(`❌ *Gagal Mengirim React!*\n\n📝 *Pesan:* ${result.message}`);
        }

        await sock.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
        const actionLine = result.removed
            ? '🗑️ *Status:* Reaction bot berhasil dihapus'
            : `😄 *Emoji:* ${result.emoji}`;
        return replyFn(
            `✅ *React Channel Berhasil!*\n\n` +
            `📢 *Channel:* ${result.channelName}\n` +
            `🔗 *Target:* ${result.link}\n` +
            `${actionLine}\n` +
            `👤 *Request By:* ${pushname}\n` +
            `🚀 *Powered by ${botname}*`
        );
    } catch (err) {
        console.error('[REACT CHANNEL ERROR]', err);
        await sock.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
        return replyFn(`❌ *Terjadi Kesalahan:* ${err.message}`);
    }
};
