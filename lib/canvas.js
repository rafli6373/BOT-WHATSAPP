'use strict'

const fs = require('fs')
const path = require('path')

const backends = [
	() => require('canvas'),
	() => require('@napi-rs/canvas'),
	() => {
		const skia = require('skia-canvas')
		return {
			...skia,
			createCanvas: (width, height) => new skia.Canvas(width, height)
		}
	}
]

let backend
let backendError

for (const loadBackend of backends) {
	try {
		const candidate = loadBackend()
		if (typeof candidate.createCanvas === 'function' && typeof candidate.loadImage === 'function') {
			backend = candidate
			break
		}
	} catch (error) {
		backendError = error
	}
}

const registeredFonts = new Set()

function requireBackend(method) {
	if (!backend) {
		const detail = backendError ? `: ${backendError.message}` : ''
		throw new Error(`No canvas backend is available for ${method}${detail}`)
	}
	if (typeof backend[method] !== 'function') {
		throw new Error(`The selected canvas backend does not support ${method}`)
	}
	return backend[method]
}

function registerFont(fontPath, fontFace = {}) {
	if (!backend || typeof fontPath !== 'string' || typeof fontFace.family !== 'string') return false

	let resolvedPath
	try {
		resolvedPath = path.resolve(fontPath)
		const stats = fs.statSync(resolvedPath)
		if (!stats.isFile() || stats.size === 0) return false
	} catch {
		return false
	}

	const registrationKey = `${resolvedPath}\0${fontFace.family}`
	if (registeredFonts.has(registrationKey)) return true

	try {
		if (typeof backend.registerFont === 'function') {
			backend.registerFont(resolvedPath, fontFace)
		} else if (typeof backend.GlobalFonts?.registerFromPath === 'function') {
			if (!backend.GlobalFonts.registerFromPath(resolvedPath, fontFace.family)) return false
		} else if (typeof backend.FontLibrary?.use === 'function') {
			backend.FontLibrary.use(fontFace.family, resolvedPath)
		} else {
			return false
		}
		registeredFonts.add(registrationKey)
		return true
	} catch (error) {
		console.warn(`[canvas] Font registration failed for ${resolvedPath}: ${error.message}`)
		return false
	}
}

function createCanvas(...args) {
	return requireBackend('createCanvas').apply(backend, args)
}

function loadImage(...args) {
	return requireBackend('loadImage').apply(backend, args)
}

module.exports = { createCanvas, loadImage, registerFont }
