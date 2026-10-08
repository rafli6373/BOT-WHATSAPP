const fs = require('fs')
const path = require('path')
const axios = require('axios')
const { color } = require('./color')

function resolveModule(modulePath) {
	const target = path.isAbsolute(modulePath)
		? modulePath
		: path.resolve(__dirname, modulePath)
	return require.resolve(target)
}

async function uncache(modulePath = '.') {
	const resolvedPath = resolveModule(modulePath)
	delete require.cache[resolvedPath]
	return resolvedPath
}

async function nocache(modulePath, callback = () => {}) {
	const resolvedPath = resolveModule(modulePath)
	console.log(color('Module', 'blue'), color(`'${modulePath} is up to date!'`, 'cyan'))
	fs.watchFile(resolvedPath, async () => {
		await uncache(resolvedPath)
		callback(modulePath)
	})
	return resolvedPath
}

async function checkVersionUpdate() {
	try {
		const packagePath = path.resolve(__dirname, '..', 'package.json')
		const localPackage = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
		const repository = String(localPackage.repository?.url || '')
		const match = repository.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i)
		if (!match) return

		const remoteUrl = `https://raw.githubusercontent.com/${match[1]}/main/package.json`
		const response = await axios.get(remoteUrl, { timeout: 5000 })
		const remoteVersion = response.data?.version
		if (remoteVersion && remoteVersion !== localPackage.version) {
			console.log(color(`[INFO] Versi remote tersedia: v${remoteVersion}; lokal: v${localPackage.version}`, 'yellow'))
		} else {
			console.log(color(`[INFO] Versi lokal v${localPackage.version}`, 'green'))
		}
	} catch (error) {
		console.error(color(`Gagal cek update: ${error.message}`, 'red'))
	}
}

module.exports = { uncache, nocache, checkVersionUpdate }
