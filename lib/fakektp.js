const { uploadToCatbox, generateEKTP } = require('./ektp');

module.exports = async function fakeKTP(m, alya, args, Ryuu, mess, replytolak, replyalya) {
    try {
        const getMime = message => message?.mimetype || message?.msg?.mimetype || message?.message?.imageMessage?.mimetype || '';
        const quotedMime = getMime(m.quoted);
        const currentMime = getMime(m);
        const photoMessage = quotedMime.startsWith('image/') ? m.quoted : currentMime.startsWith('image/') ? m : null;
        const values = args.join(' ').split('|').map(value => value.trim());
        const [nama = '', provinsi = '', kota = '', nik = '', ttl = '', jenis_kelamin = '', golongan_darah = '', alamat = '', rt_rw = '', kel_desa = '', kecamatan = '', agama = '', status = '', pekerjaan = '', kewarganegaraan = '', masa_berlaku = '', terbuat = '', pasfoto_input = ''] = values;

        if (!provinsi || !kota || !nik || !nama || !ttl || (!photoMessage && !pasfoto_input)) {
            return replyalya(`Format:\n.fakektp Nama|Provinsi|Kota|NIK|TTL|JK|GolDar|Alamat|RT/RW|Kel/Desa|Kecamatan|Agama|Status|Pekerjaan|Kewarganegaraan|Masa Berlaku|Terbuat|URLFoto\n\nBisa reply gambar atau kirim gambar langsung dengan caption command.`);
        }

        await replyalya('⏳ Mengupload foto dan membuat eKTP...');
        let pasPhotoURL = pasfoto_input;
        if (photoMessage) {
            const upload = await uploadToCatbox(await photoMessage.download());
            if (!upload.success) return replyalya(`❌ Gagal upload foto:\n${upload.error}`);
            pasPhotoURL = upload.url;
        }

        const result = await generateEKTP({ provinsi, kota, nik, nama, ttl, jenis_kelamin, golongan_darah, alamat, rt_rw, kel_desa, kecamatan, agama, status, pekerjaan, kewarganegaraan, masa_berlaku, terbuat, pas_photo: pasPhotoURL });
        if (!result.success) return replyalya(`❌ API eKTP gagal:\n${result.error}`);
        await alya.sendMessage(m.chat, { image: result.buffer, caption: `🪪 *eKTP berhasil dibuat!*\n\n👤 Nama: *${nama}*\n🆔 NIK: *${nik}*` }, { quoted: m });
    } catch (error) {
        console.error('fakektp error:', error);
        replyalya(`❌ Gagal membuat eKTP:\n${error.message}`);
    }
};
