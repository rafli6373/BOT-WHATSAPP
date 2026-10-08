'use strict'

const fs = require('fs')
const path = require('path')
const imageAi = require('../scrape/ai')

class CreateImg {
	async edit(prompt, imagePath) {
		if (typeof prompt !== 'string' || !prompt.trim()) {
			throw new TypeError('An image-edit prompt is required')
		}
		if (typeof imagePath !== 'string' || !imagePath.trim()) {
			throw new TypeError('An image path is required')
		}

		const sourcePath = path.resolve(imagePath)
		let sourceStats
		try {
			sourceStats = fs.statSync(sourcePath)
		} catch {
			throw new Error(`Image file not found: ${sourcePath}`)
		}
		if (!sourceStats.isFile() || sourceStats.size === 0) {
			throw new Error(`Image file is empty or invalid: ${sourcePath}`)
		}

		const generatedPath = await imageAi.fluxEdit({
			imagePath: sourcePath,
			prompt: prompt.trim()
		})
		if (typeof generatedPath !== 'string' || !generatedPath.trim()) {
			throw new Error('The image-edit service did not return an output file')
		}

		const outputPath = path.resolve(generatedPath)
		let outputStats
		try {
			outputStats = fs.statSync(outputPath)
		} catch {
			throw new Error('The image-edit service returned a missing output file')
		}
		if (!outputStats.isFile() || outputStats.size === 0) {
			throw new Error('The image-edit service returned an empty output file')
		}

		return outputPath
	}
}

module.exports = CreateImg
