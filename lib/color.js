const { chalk } = require('../module').modul

const color = (text, colorName) => colorName
	? chalk.keyword(colorName)(text)
	: chalk.green(text)

const bgcolor = (text, colorName) => colorName
	? chalk.bgKeyword(colorName)(text)
	: chalk.green(text)

module.exports = { color, bgcolor }
