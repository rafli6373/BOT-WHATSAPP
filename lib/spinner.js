const Spinnies = require('spinnies')

const spinner = {
	interval: 120,
	frames: ['', 'M', 'Me', 'Men', 'Menu', 'Menun', 'Menunggu', 'Menunggu Pesan', '']
}

const spins = new Spinnies({
	color: 'blue',
	succeedColor: 'blue',
	spinner,
	disableSpins: !process.stdout.isTTY
})

function start(id = 'main', text = id) {
	const spinnerId = String(id || 'main')
	spins.add(spinnerId, { text: String(text || spinnerId) })
	return spinnerId
}

module.exports = { start }
