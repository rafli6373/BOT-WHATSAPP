let axios = require('axios')
let BodyForm = require('form-data')
let { fromBuffer } = require('file-type')
let fetch = require('node-fetch')
let fs = require('fs')
let cheerio = require('cheerio')
function TelegraPh (Path) {
	return new Promise (async (resolve, reject) => {
		if (!fs.existsSync(Path)) return reject(new Error("File not Found"))
		try {
			const form = new BodyForm();
			form.append("file", fs.createReadStream(Path))
			const data = await  axios({
				url: "https://telegra.ph/upload",
				method: "POST",
				headers: {
					...form.getHeaders()
				},
				data: form
			})
			return resolve("https://telegra.ph" + data.data[0].src)
		} catch (err) {
			return reject(new Error(String(err)))
		}
	})
}

async function UploadFileUgu (input) {
	const path = require('path')
	let fileBuffer
	let filename = 'upload.bin'

	if (Buffer.isBuffer(input)) {
		fileBuffer = input
		const ft = await fromBuffer(fileBuffer).catch(() => null)
		if (ft && ft.ext) filename = `upload.${ft.ext}`
	} else {
		if (!fs.existsSync(input)) throw new Error('File not Found')
		fileBuffer = fs.readFileSync(input)
		filename = path.basename(input) || 'upload.bin'
	}

	const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
	const errors = []

	// 1. Catbox.moe
	try {
		const form = new BodyForm()
		form.append('reqtype', 'fileupload')
		form.append('fileToUpload', fileBuffer, { filename })
		const res = await axios.post('https://catbox.moe/user/api.php', form, {
			headers: { 'User-Agent': ua, ...form.getHeaders() },
			timeout: 20000
		})
		const url = String(res.data || '').trim()
		if (/^https?:\/\//i.test(url)) return { url, name: filename }
	} catch (err) {
		errors.push(`catbox: ${err.message}`)
	}

	// 2. Tmpfiles.org
	try {
		const form = new BodyForm()
		form.append('file', fileBuffer, { filename })
		const res = await axios.post('https://tmpfiles.org/api/v1/upload', form, {
			headers: { 'User-Agent': ua, ...form.getHeaders() },
			timeout: 20000
		})
		const rawUrl = res.data?.data?.url
		if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
			const url = rawUrl.replace('://tmpfiles.org/', '://tmpfiles.org/dl/')
			return { url, name: filename }
		}
	} catch (err) {
		errors.push(`tmpfiles: ${err.message}`)
	}

	// 3. Qu.ax
	try {
		const form = new BodyForm()
		form.append('files[]', fileBuffer, { filename })
		const res = await axios.post('https://qu.ax/upload.php', form, {
			headers: { 'User-Agent': ua, ...form.getHeaders() },
			timeout: 20000
		})
		const fileObj = res.data?.files?.[0]
		if (fileObj?.url) return fileObj
	} catch (err) {
		errors.push(`qu.ax: ${err.message}`)
	}

	// 4. Uguu.se (legacy fallback)
	try {
		const form = new BodyForm()
		form.append('files[]', fileBuffer, { filename })
		const res = await axios.post('https://uguu.se/upload.php', form, {
			headers: { 'User-Agent': ua, ...form.getHeaders() },
			timeout: 20000
		})
		const fileObj = res.data?.files?.[0]
		if (fileObj?.url) return fileObj
	} catch (err) {
		errors.push(`uguu: ${err.message}`)
	}

	throw new Error(`Semua server upload gagal (${errors.join(' | ')})`)
}

function webp2mp4File(path) {
	return new Promise((resolve, reject) => {
		 const form = new BodyForm()
		 form.append('new-image-url', '')
		 form.append('new-image', fs.createReadStream(path))
		 axios({
			  method: 'post',
			  url: 'https://s6.ezgif.com/webp-to-mp4',
			  data: form,
			  headers: {
				   'Content-Type': `multipart/form-data; boundary=${form._boundary}`
			  }
		 }).then(({ data }) => {
			  const bodyFormThen = new BodyForm()
			  const $ = cheerio.load(data)
			  const file = $('input[name="file"]').attr('value')
			  bodyFormThen.append('file', file)
			  bodyFormThen.append('convert', "Convert WebP to MP4!")
			  axios({
				   method: 'post',
				   url: 'https://ezgif.com/webp-to-mp4/' + file,
				   data: bodyFormThen,
				   headers: {
						'Content-Type': `multipart/form-data; boundary=${bodyFormThen._boundary}`
				   }
			  }).then(({ data }) => {
				   const $ = cheerio.load(data)
				   const result = 'https:' + $('div#output > p.outfile > video > source').attr('src')
				   resolve({
						status: true,
						message: "Xeorz",
						result: result
				   })
			  }).catch(reject)
		 }).catch(reject)
	})
}

async function floNime(medianya, options = {}) {
const { ext } = await fromBuffer(medianya) || options.ext
        var form = new BodyForm()
        form.append('file', medianya, 'tmp.'+ext)
        let jsonnya = await fetch('https://flonime.my.id/upload', {
                method: 'POST',
                body: form
        })
        .then((response) => response.json())
        return jsonnya
}

module.exports = { TelegraPh, UploadFileUgu, webp2mp4File, floNime }
