const fs = require('fs')
const { chat: geminiChat } = require('../scrape/gemmy') // Sesuaikan path jika perlu
const { jidNormalizedUser } = require('lilys-baileys')
const { generateCard } = require('./cardGenerator')

const loadJsonSafe = (path, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path))
  } catch (e) {
    return fallback
  }
}

let setting = loadJsonSafe('./config.json', {})
fs.watchFile('./config.json', () => {
  setting = loadJsonSafe('./config.json', {})
})

// Helper untuk men-generate teks AI ala Furina Tsundere
const Furina = async (prompt) => {
  try {
    const systemPrompt = `Perankan Furina de Fontaine (Hydro Archon Fontaine, diva yang dramatis, anggun, percaya diri, ekspresif, sedikit manja, dan teatrikal). 
    ATURAN: Balas HANYA dengan array JSON: [{"type": "text", "content": "..."}] 
    Gunakan akal sehat, profesional, elegan, sebutkan nama user/grup jika perlu. 
    Jika ada statistik (member count), sebutkan. Jangan bertele-tele.
    \n\n[PROMPT]: ${prompt}`;
    
    let response = await geminiChat(systemPrompt, null, null);
    let cleanJson = response.reply.replace(/```json/gi, '').replace(/```/g, '').trim();
    let parsed = JSON.parse(cleanJson);
    return parsed[0].content;
  } catch (e) {
    return "Selamat datang."; 
  }
}

module.exports.welcome = async (iswel, isleft, Furina, anu) => {
  try {
    const metadata = await Furina.groupMetadata(anu.id)
    const participants = anu.participants
    const groupName = metadata.subject
    const memberCount = metadata.participants.length

    for (let num of participants) {
      const user = jidNormalizedUser(num)
      let pushName = `@${num.split('@')[0]}`
      
      let pp_user = null
      try {
        pp_user = await Furina.profilePictureUrl(user, 'image')
      } catch {
        // The card generator uses its fallback avatar if this member has no profile photo.
      }

      const sendCardNotice = async (type, caption) => {
        try {
          const card = await generateCard(type, {
            avatarUrl: pp_user,
            username: pushName,
            groupName,
            memberCount
          })
          await Furina.sendMessage(anu.id, {
            image: card,
            caption,
            mentions: [num]
          })
        } catch (error) {
          console.error(`[WELCOME] Gagal membuat kartu ${type}:`, error?.message || error)
          await Furina.sendMessage(anu.id, { text: caption, mentions: [num] })
        }
      }

      /* ================= WELCOME ================= */
      if (anu.action === 'add' && (iswel || setting.auto_welcomeMsg)) {
        const caption = 'Halo @user! 👋 Selamat datang di *@group*. Jangan lupa baca deskripsi grup dan saling sapa ya, semoga betah di sini!'
          .replace(/@user/gi, pushName)
          .replace(/@group/gi, groupName)
        await sendCardNotice('welcome', caption)
      }

      /* ================= LEAVE ================= */
      else if (anu.action === 'remove' && (isleft || setting.auto_leaveMsg)) {
        const caption = 'Yah, @user malah kabur... 🏃💨 Padahal belum sempat traktir. Hati-hati di jalan, pintu keluar sebelah kanan ya!'
          .replace(/@user/gi, pushName)
        await sendCardNotice('goodbye', caption)
      }

      /* ================= PROMOTE / DEMOTE ================= */
      else if (anu.action === 'promote' || anu.action === 'demote') {
        const action = anu.action === 'promote' ? 'dijadikan ADMIN' : 'diturunkan jadi MEMBER';
        const aiText = await Furina(`User ${pushName} baru saja ${action} di grup ${groupName}. Berikan pengumuman formal yang elegan.`);
        
        await Furina.sendMessage(anu.id, { 
          text: aiText, 
          mentions: [num] 
        })
      }
    }
  } catch (err) {
    console.error("Error welcome:", err)
  }
}