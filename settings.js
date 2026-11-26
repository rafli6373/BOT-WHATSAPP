let chalk;
try {
    chalk = require("chalk");
} catch {
    const dummy = (t) => t;
    chalk = new Proxy({}, { get: () => dummy });
}
const fs = require("fs")
require('dotenv').config()
global.BYPASS_TOOLS_API_KEY = process.env.BYPASS_TOOLS_API_KEY || global.BYPASS_TOOLS_API_KEY || ''

// ╔══════════════════════════════════════════════════════╗
// ║  VAULT LOADER — fetch ROBLOX_COOKIE, BING_COOKIES & BRAVE_API_KEY  ║
// ║  dari Railway vault saat bot startup                 ║
// ╚══════════════════════════════════════════════════════╝
async function loadSecretsFromVault() {
    const VAULT_URL   = process.env.VAULT_URL;
    const VAULT_TOKEN = process.env.VAULT_TOKEN;
    if (!VAULT_URL || !VAULT_TOKEN) {
        console.log(chalk.yellow("[VAULT] ⚠️  VAULT_URL/VAULT_TOKEN tidak diset. Skip."));
        return;
    }
    const https = require("https"), http = require("http");
    return new Promise((resolve) => {
        const url = new URL("/secrets", VAULT_URL);
        const lib = url.protocol === "https:" ? https : http;
        const req = lib.get(url.toString(), { headers: { Authorization: `Bearer ${VAULT_TOKEN}` } }, (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () => {
                if (res.statusCode === 200) {
                    try {
                        const s = JSON.parse(data);
                        // Generic: inject semua secrets ke process.env otomatis
                        for (const [key, value] of Object.entries(s)) {
                            if (value === null || value === undefined || value === '') continue;
                            process.env[key] = Array.isArray(value) ? JSON.stringify(value) : String(value);
                        }
                        console.log(chalk.green(`[VAULT] ✅ ${Object.keys(s).length} secrets berhasil dimuat dari vault.`));
                        console.log(chalk.cyan(`[VAULT] BYPASS_TOOLS_API_KEY: ${process.env.BYPASS_TOOLS_API_KEY?.trim() ? 'terbaca' : 'tidak ditemukan'}.`));
                    } catch (e) { console.error(chalk.red("[VAULT] ❌ Parse error:", e.message)); }
                } else if (res.statusCode === 401) {
                    console.error(chalk.red("[VAULT] ❌ VAULT_TOKEN salah! Melanjutkan dengan .env..."));
                } else {
                    console.log(chalk.yellow(`[VAULT] ℹ️ Railway Vault offline/status ${res.statusCode}. Melanjutkan dengan konfigurasi .env...`));
                }
                resolve();
            });
        });
        req.on("error", (e) => {
            console.log(chalk.yellow(`[VAULT] ℹ️ Railway Vault tidak dapat dijangkau (${e.message}). Melanjutkan dengan konfigurasi .env...`));
            resolve();
        });
        req.setTimeout(5000, () => {
            req.destroy();
            console.log(chalk.yellow("[VAULT] ℹ️ Railway Vault timeout (5s). Melanjutkan dengan konfigurasi .env..."));
            resolve();
        });
    });
}
global._loadSecretsFromVault = loadSecretsFromVault;

global.autoTyping = false //auto tying in gc (true to on, false to off)
global.autoRecord = false //auto recording (true to on, false to off)
global.autoblockmorroco = false //auto block 212 (true to on, false to off)
global.wlcm = false
global.autokickmorroco = false //auto kick 212 (true to on, false to off) 
global.antispam = false//auto kick spammer (true to on, false to off)
global.autoreactsw = false
global.botMute = false // false = ON (merespon semua), true = OFF

//===============SETTING MENU==================\\
global.channel = '120363409623385879@newsletter'
global.gc = '120363421179070899@g.us'
global.channeln = 'Paymira YT</>' 
//===============SETTING MENU==================\\
global.thumbnail = 'https://x.xcute.workers.dev/f/images/7a6f56f80dc6.jpg'
global.thumbnailvid = 'https://x.xcute.workers.dev/f/videos/a1ad3beed558.mp4' //untuk ganti thumbnail menu wajib video ya
global.version = "0.18.0"
global.welcomeBg = 'https://i.ibb.co/4YBNyvP/mountain-sunset.jpg';
global.goodbyeBg = 'https://i.ibb.co/4YBNyvP/images-76.jpg';
global.qris = 'https://x.xcute.workers.dev/f/images/0de427cc62c3.jpg';
// Payload QRIS statis DANA Business; nominal ditambahkan oleh command .bayar.
var _0x5d308d=_0x5bc8;function _0x5bc8(_0x57747f,_0x385215){_0x57747f=_0x57747f-0x188;var _0x361194=_0x3611();var _0x5bc8bb=_0x361194[_0x57747f];return _0x5bc8bb;}function _0x3611(){var _0x3a40f3=['36742374kZswYg','3331370XMkBXv','00020101021126570011ID.DANA.WWW011893600915357629631302095762963130303UMI51440014ID.CO.QRIS.WWW0215ID10243085883330303UMI5204481453033605802ID5910Rafli\x20Botz6015Kabupaten\x20Sidoa61056127163043555','7063045YSeQMX','14657920KWOUMq','1149255GTVbZO','184113HqdTst','76DOkbsh','qrisStatic','3711560avBpCr','6nfGiVv'];_0x3611=function(){return _0x3a40f3;};return _0x3611();}(function(_0x2c766c,_0x17197c){var _0x18da68=_0x5bc8,_0x56d380=_0x2c766c();while(!![]){try{var _0x38d60e=parseInt(_0x18da68(0x192))/0x1+parseInt(_0x18da68(0x18b))/0x2+parseInt(_0x18da68(0x188))/0x3*(parseInt(_0x18da68(0x189))/0x4)+-parseInt(_0x18da68(0x190))/0x5+-parseInt(_0x18da68(0x18c))/0x6*(-parseInt(_0x18da68(0x18e))/0x7)+parseInt(_0x18da68(0x191))/0x8+-parseInt(_0x18da68(0x18d))/0x9;if(_0x38d60e===_0x17197c)break;else _0x56d380['push'](_0x56d380['shift']());}catch(_0x180f24){_0x56d380['push'](_0x56d380['shift']());}}}(_0x3611,0xf044b),global[_0x5d308d(0x18a)]=_0x5d308d(0x18f));
global.videothumb = 'https://x.xcute.workers.dev/f/videos/a1ad3beed558.mp4' //buat video/gif di allmenunya ngab wkwk
global.music = 'https://c.termai.cc/a194/YMx.mp3'
global.ig = '@Rafli6373'
global.tele = '@Rafli6373'
global.ttowner = '@Rafli6373'
global.ownername = 'paymira Infinity'
global.owner = ['6289503961875'] //ganti juga di database/owner.json
global.ownernomer = '6289503961875' //ganti juga di database/owner.json
global.socialm = 'GitHub: Rafli6373'
global.location = 'Indonesia' 
global.telegramToken = '78156338:G4rGswoE_8_z6F-uKmGRX9SMnhKo-k'
global.aiso = [
    'AIzaSyBhUYKWmbG8BpGsBsm2QiEBzJhufdSwq1w',
    'AIzaSyDOPNhY2hIMnYPaUNRpHDmhMR04xau18xE',
    'AIzaSyCpX7QkYD4uKMxg3AaQjffWV8M6ZixfNsk',
    'AIzaSyB38oowbo9Q5hBsvgbx0q3BLtRdF9A_l-U',
    'AIzaSyAkO0aCzjVkNNQah_twiwWenC4vc6QBhvs',
    'AIzaSyAJhP3ffhBXYY_h5-OUFjLVbWGZWDvoIOs',
    'AIzaSyAF-DA3wbbhLOZweeoNXQ8vO1ULVOVKCsE',
    'AIzaSyBeNgb-GOFYR5f2q5UY13AUpWmDcN8ziI4'
    ]
global.api = {};
global.api.reactch = [
    'e462084f2a053697dc58d24aa0d42ff14b230f2b74c6ae7fe4d4674a764d1c42',
    '03ba12b364de7152418924027d166731148c4c23cc22916588369acb3498a2e7',
    'e40bf7cbaca4e246a0273b48bdb56c4079f8fe537b7739c5b9225b0b96079544',
	'4a84210413ac6675cf51c1f975a716eae3753c479818f173836bacc0eaea4e2c',
];
//========================setting Payment=====================\\
global.nodana = '6289503961875' // KOSONG KAN JIKA TIDAK ADA
global.nogopay = '6289503961875' // KOSONG KAN JIKA TIDAK ADA 
global.noovo = '6289503961875'// KOSONG KAN JIKA TIDAK ADA
//==================setting Payment Name===========================\\
global.andana = '-.' // KOSONG KAN JIKA TIDAK ADA
global.angopay = '-' // KOSONG KAN JIKA TIDAK ADA
global.anovo = '-' // KOSONG KAN JIKA TIDAK ADA
//BATAS//
global.settings = {
    autoreact: true
}
// Pick random emoji react status
global.emoji = [
    "🥶",
    "🙄",
    "😳",
    "😒",
    "🥰",
    "😎",
    "🫣",
    "😍",
    "😨",
    "😁",
    "👀",
    "👿",
    "🤖",
    "😮"
]
//==================setting bot===========================\\
global.botname = "Paymira | MD✨"
global.ownernumber = '6289503961875'
global.botnumber = '6282264332620'
global.ownername = 'Paymira Infinity'
global.ownerNumber = ["6289503961875@s.whatsapp.net"]
global.ownerweb = "https://whatsapp.com/channel/0029VaE0yvLHgZWiHLVp0G3w"
global.websitex = ""
global.wagc = "https://chat.whatsapp.com/GXmrOpfdqRZ1k8EDRHpM4X"
global.saluran = "https://whatsapp.com/channel/0029VaE0yvLHgZWiHLVp0G3w"
global.themeemoji = '🏞️'
global.wm = "Paymira | MD✨"
global.botscript = 'Dah gede nyari sc 🗿🖕' //script link
global.packname = "Paymira | MD✨"
global.author = "\n\nCreate by Paymira MD\n Dev : ғᴀʟʟᴢx ɪɴғɪɴɪᴛʏ"
global.creator = "6289503961875@s.whatsapp.net"
//======================== CPANEL FITUR ===========================\\
global.domain = '' // Isi Domain Lu jangan kasih tanda / di akhir link
global.apikey = 'ptla_rBcXGJhiY4FHkclS6xVVcPk5gu5tGMUTfn6PWhEIsyq' // Isi Apikey Plta Lu
global.capikey = 'ptlc_dHqgrA1oZZ0n6AA4hiT2uCKGKHpKxU5xjL1bxAJPKDx' // Isi Apikey Pltc Lu
//=========================================================//
global.apiDigitalOcean = "-"
//=========================================================//
//Server create panel egg pm2
global.apikey2 = '-' // Isi Apikey Plta Lu
global.capikey2 = '-' // Isi Apikey Pltc Lu
global.domain2 = '-' // Isi Domain Lu
global.docker2 = "ghcr.io/cekilpedia/vip:sanzubycekil" //jangan di ubah

global.eggsnya2 = '15' // id eggs yang dipakai
global.location2 = '1' // id location
//===========================//
// GROQ API KEY untuk SimSimi (Gratis, daftar di https://console.groq.com)
// Satu key dipilih secara acak untuk setiap request.
global.groqApiKey = [
    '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',
    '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',
    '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',
    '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',
    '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',
    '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'
]
global.domainotp = "https://claudeotp.com/api"
global.apikeyotp = "a395f97fe99f4fad0e790d10af518b9a"
global.eggsnya = '15' // 
global.nodes = '2'
global.location3 = '1' // 
global.tekspushkon = ""
global.tekspushkonv2 = ""
global.tekspushkonv3 = ""
global.tekspushkonv4 = ""
//===========================//
global.mess = {
   wait: "*[ PaymiraMD ]* Tunggu bentar ya sayang.......",
   error: "*[ PaymiraMD ]* Maaf ada error dikit",
   success: "*[ PaymiraMD ]* Nih sukses bng",
   on: "*[ PaymiraMD ]* Sudah aktif", 
   off: "*[ PaymiraMD ]* Sudah mati",
   done: "*[ PaymiraMD ]* Done nih Bang",
   query: {
       text: "ᴛᴇᴋs ɴʏᴀ ᴍᴀɴᴀ ᴋᴀᴋ ?",
       link: "ʟɪɴᴋ ɴʏᴀ ᴍᴀɴᴀ ᴋᴀᴋ ?",
   },
   error: {
       fitur: "ᴍᴏʜᴏɴ ᴍᴀᴀғ ᴋᴀᴋ ғɪᴛᴜʀ ᴇʀᴏʀ sɪʟᴀʜᴋᴀɴ ᴄʜᴀᴛ ᴅᴇᴠᴇʟᴏᴘᴇʀ ʙᴏᴛ ᴀɢᴀʀ ʙɪsᴀ sᴇɢᴇʀᴀ ᴅɪᴘᴇʀʙᴀɪᴋɪ",
   },
   only: {
       group: " ʏᴀʜ ᴍᴀᴀғ ᴋᴀᴋ ғɪᴛᴜʀ ɪɴɪ ʜᴀɴʏᴀ ʙɪsᴀ ᴅɪɢᴜɴᴀᴋᴀɴ ᴅɪ ᴅᴀʟᴀᴍ ɢʀᴏᴜᴘ",
       private: "ʏᴀʜ ᴍᴀᴀғ ᴋᴀᴋ ғɪᴛᴜʀ ɪɴɪ ʜᴀɴʏᴀ ʙɪsᴀ ᴅɪɢᴜɴᴀᴋᴀɴ ᴅɪ ᴅᴀʟᴀᴍ ᴘʀɪᴠᴀᴛᴇ ᴄʜᴀᴛ",
       owner: "ᴍᴀᴀғ ᴋᴀᴋ ғɪᴛᴜʀ ɪɴɪ ʜᴀɴʏᴀ ʙɪsᴀ ᴅɪɢᴜɴᴀᴋᴀɴ sᴀᴍᴀ ᴏᴡɴᴇʀ ʙᴏᴛ",
       admin: "ᴍᴀᴀғ ᴋᴀᴋ ғɪᴛᴜʀ ɪɴɪ ʜᴀɴʏᴀ ʙɪsᴀ ᴅɪɢᴜɴᴀᴋᴀɴ sᴀᴍᴀ ᴏᴡɴᴇʀ ʙᴏᴛ",
       badmin: "ᴍᴀᴀғ ᴋᴀᴋ ᴋᴀʏᴀ ɴʏᴀ ᴋᴀᴋᴀᴋ ᴛɪᴅᴀᴋ ʙɪsᴀ ᴍᴇɴɢɢᴜɴᴀᴋᴀɴ ғɪᴛᴜʀ ɪɴɪ ᴅɪ ᴋᴀʀᴇɴᴀᴋᴀɴ ʙᴏᴛ ʙᴜᴋᴀɴ ᴀᴅᴍɪɴ ɢʀᴏᴜᴘ",
       premium: "ᴍᴀᴀғ ᴋᴀᴍᴜ ʙᴇʟᴏᴍ ᴍᴇɴᴊᴀᴅɪ ᴜsᴇʀ ᴘʀᴇᴍɪᴜᴍ ᴜɴᴛᴜᴋ ᴍᴇɴᴊᴀᴅɪ ᴘʀᴇᴍɪᴜᴍ sɪʟᴀᴋᴀɴ ʙᴇʟɪ ᴅɪ ᴏᴡɴᴇʀ ᴅᴇɴɢᴀɴ ᴄᴀʀᴀ ᴋᴇᴛɪᴋ  .ᴏᴡɴᴇʀ",
   }
}
//========================================\\
global.decor = {
	menut: '❏═┅═━–〈',
	menub: '┊•',
	menub2: '┊',
	menuf: '┗––––––––––✦',
	hiasan: '꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷ ͝ ꒦ ͝ ꒷',

	menut: '––––––『',
    menuh: '』––––––',
    menub: '┊☃︎ ',
    menuf: '┗━═┅═━––––––๑\n',
	menua: '',
	menus: '☃︎',

	htki: '––––––『',
	htka: '』––––––',
	haki: '┅━━━═┅═❏',
	haka: '❏═┅═━━━┅',
	lopr: 'Ⓟ',
	lolm: 'Ⓛ',
	htjava: '❃'
}

//===========================//

global.rpg = {
    emoticon(string) {
        string = string.toLowerCase()
        let emot = {
            level: '📊',
            limit: '🎫',
            health: '❤️',
            exp: '✨',
            atm: '💳',
            money: '💰',
            bank: '🏦',
            potion: '🥤',
            diamond: '💎',
            common: '📦',
            uncommon: '🛍️',
            mythic: '🎁',
            legendary: '🗃️',
            superior: '💼',
            pet: '🔖',
            trash: '🗑',
            armor: '🥼',
            sword: '⚔️',
            makanancentaur: "🥗",
            makanangriffin: "🥙",
            makanankyubi: "🍗",
            makanannaga: "🍖",
            makananpet: "🥩",
            makananphonix: "🧀",
            pickaxe: '⛏️',
            fishingrod: '🎣',
            wood: '🪵',
            rock: '🪨',
            string: '🕸️',
            horse: '🐴',
            cat: '🐱',
            dog: '🐶',
            fox: '🦊',
            robo: '🤖',
            petfood: '🍖',
            iron: '⛓️',
            gold: '🪙',
            emerald: '❇️',
            upgrader: '🧰',
            bibitanggur: '🌱',
            bibitjeruk: '🌿',
            bibitapel: '☘️',
            bibitmangga: '🍀',
            bibitpisang: '🌴',
            anggur: '🍇',
            jeruk: '🍊',
            apel: '🍎',
            mangga: '🥭',
            pisang: '🍌',
            botol: '🍾',
            kardus: '📦',
            kaleng: '🏮',
            plastik: '📜',
            gelas: '🧋',
            chip: '♋',
            umpan: '🪱',
            naga: "🐉",
            phonix: "🦅",
            kyubi: "🦊",
            griffin: "🦒",
            centaur: "🎠",
            skata: '🧩'
        }
        let results = Object.keys(emot).map(v => [v, new RegExp(v, 'gi')]).filter(v => v[1].test(string))
        if (!results.length) return ''
        else return emot[results[0][0]]
    }
}

//new
global.sessionName = 'sessions'
global.hituet = 0
//media target
global.thum = fs.readFileSync("./data/image/thumb.jpg") //ur thumb pic
global.log0 = fs.readFileSync("./data/image/thumb.jpg") //ur logo pic
global.err4r = fs.readFileSync("./data/image/thumb.jpg") //ur error pic
global.thumb = fs.readFileSync("./data/image/thumb.jpg") //ur thumb pic
global.defaultpp = 'https://cdn.pixabay.com/photo/2015/10/05/22/37/blank-profile-picture-973460_960_720.png?q=60' //default pp wa

//menu image maker
global.flaming = 'https://www6.flamingtext.com/net-fu/proxy_form.cgi?&imageoutput=true&script=sketch-name&doScale=true&scaleWidth=800&scaleHeight=500&fontsize=100&text='
global.fluming = 'https://www6.flamingtext.com/net-fu/proxy_form.cgi?&imageoutput=true&script=fluffy-logo&doScale=true&scaleWidth=800&scaleHeight=500&fontsize=100&text='
global.flarun = 'https://www6.flamingtext.com/net-fu/proxy_form.cgi?&imageoutput=true&script=runner-logo&doScale=true&scaleWidth=800&scaleHeight=500&fontsize=100&text='
global.flasmurf = 'https://www6.flamingtext.com/net-fu/proxy_form.cgi?&imageoutput=true&script=smurfs-logo&doScale=true&scaleWidth=800&scaleHeight=500&fontsize=100&text='

global.keyopenai = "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"
//documents variants
global.doc1 = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
global.doc2 = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
global.doc3 = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
global.doc4 = 'application/zip'
global.doc5 = 'application/pdf'
global.doc6 = 'application/vnd.android.package-archive'
global.spotify_client_id = 'f8d0d37c39cc4ed68950b72fa9f85be9'
global.spotify_client_secret = '8531d4c9fa6745a0b56b9c8023bd75a0'
global.spotify_backup_token = 'BQD8JJ8Jn7gYTHo59K9o4hNinxguZO1e_cRKjq4kOjIzMYT4yg6gHK-Wymj1--fC2TGUJpQ6JZyFog8n--DnU8tPNNf5DrajUV-yYx8LZDU3RBU1owhs0sR-wPl0lcySrMdwwTSDbtlFRTNBRbOtjcXQqDQGY_QA23EavKT9u4nuAf7ANZju-hR9QJ1pI0DVE09vCeMBoTKX7u8LcOvX94Yp23s4Vd35OZM4RAhI-fAO1NsbFP8TKSwmC5p0y-cb23pp7z4rSQCpN42OPTveWBWyzLjiDqu6jZynBJ0LgEpAmFlmLmuNC7Uy9pjVgHeM71Bwq4k'
global.supaurl = 'https://uzyzpgujphlmesbmcwca.supabase.co'
global.supakey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV6eXpwZ3VqcGhsbWVzYm1jd2NhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTUwNjQwMjcsImV4cCI6MjA3MDY0MDAyN30.SwjgDAcEDLvjmzKzxHPdtHdjLbH1Zsr20MbPI4s6F94'


let file = require.resolve(__filename)
fs.watchFile(file, () => {
	fs.unwatchFile(file)
	console.log(chalk.redBright(`Update'${__filename}'`))
	delete require.cache[file]
	require(file)
})
