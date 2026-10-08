const fs = require('fs')
const path = require('path')

const mode = (process.argv[2] || 'help').toLowerCase()
const confirmation = (process.argv[3] || '').toLowerCase()

function cleanDirectory(directory) {
    if (!fs.existsSync(directory)) return 0
    let removed = 0
    for (const entry of fs.readdirSync(directory)) {
        fs.rmSync(path.join(directory, entry), { recursive: true, force: true })
        removed++
    }
    return removed
}

function showHelp() {
    console.log([
        'Penggunaan:',
        '  npm run clearcache -- database',
        '  npm run clearcache -- temp',
        '  npm run clearcache -- session confirm',
        '  npm run clearcache -- all confirm',
        '',
        'session dan all menghapus login WhatsApp sehingga perlu scan QR ulang.'
    ].join('\n'))
}

if (mode === 'help') {
    showHelp()
    process.exit(0)
}

if (!['database', 'temp', 'session', 'all'].includes(mode)) {
    console.error(`Mode tidak valid: ${mode}`)
    showHelp()
    process.exit(1)
}

if ((mode === 'session' || mode === 'all') && confirmation !== 'confirm') {
    console.error(`Mode ${mode} membutuhkan kata confirm.`)
    showHelp()
    process.exit(1)
}

let removed = 0

if (mode === 'database' || mode === 'all') {
    fs.writeFileSync('./database/messagesBackup.json', '[]\n')
    removed++
}

if (mode === 'temp' || mode === 'all') {
    removed += cleanDirectory('./temp')
    removed += cleanDirectory('./output')
}

if (mode === 'session' || mode === 'all') {
    removed += cleanDirectory('./sessions')
    fs.mkdirSync('./sessions', { recursive: true })
}

console.log(`Cache berhasil dibersihkan. Mode: ${mode}. Item dihapus: ${removed}.`)
