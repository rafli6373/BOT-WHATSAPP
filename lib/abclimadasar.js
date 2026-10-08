let winScore = 500
const questions = require('../database/abc_lima_dasar.json')

async function handler(m) {
    this.game = this.game ? this.game : {}
    let id = 'family100_' + m.chat
    if (id in this.game) {
        this.reply(m.chat, 'Masih ada kuis yang belum terjawab di chat ini', this.game[id].msg)
        throw false
    }

let validQuestions = questions.filter(item =>
    item &&
    typeof item.soal === 'string' && item.soal.trim() &&
    typeof item.jawaban === 'string' && item.jawaban.trim()
)
if (!validQuestions.length) return this.reply(m.chat, '❌ Data soal ABC Lima Dasar tidak tersedia.', m)

let item = validQuestions[Math.floor(Math.random() * validQuestions.length)]
let json = {
    ...item,
    soal: item.soal.trim(),
    huruf: Array.from(item.jawaban.trim().toUpperCase()).filter(character => /[\p{L}\p{N}]/u.test(character)),
    jawaban: item.jawaban.trim(),
}
let caption = `
*Soal:* ${json.soal}
Terdapat *${json.huruf.length}* huruf jawaban

+${winScore} Money tiap huruf benar
    `.trim()
this.game[id] = {
        id,
        msg: await m.reply(caption),
        ...json,
        terjawab: Array.from(json.huruf, () => false),
        winScore,
    }
}
handler.help = ['abclimadasar']
handler.tags = ['game']
handler.command = /^abclimadasar$/i
handler.limit = true

module.exports = handler
