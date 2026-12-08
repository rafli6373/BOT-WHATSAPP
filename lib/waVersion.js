'use strict'

const axios = require('axios')

// Fallback versi WA Web valid (rilis 2026-12-07, berlaku hingga 2027-02-07)
const FALLBACK_WA_VERSION = [2, 3000, 1057677412]
const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 jam

let cachedVersion = null
let cachedAt = 0

function parseVersionString(verStr) {
  const m = String(verStr || '').match(/(\d+)\.(\d+)\.(\d+)/)
  if (!m) return null
  const parts = [Number(m[1]), Number(m[2]), Number(m[3])]
  return parts.every((n) => Number.isFinite(n) && n > 0) ? parts : null
}

function isValidVersionTuple(arr) {
  return (
    Array.isArray(arr) &&
    arr.length === 3 &&
    arr.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
  )
}

function clearWaVersionCache() {
  cachedVersion = null
  cachedAt = 0
}

async function fetchLatestWaVersion(forceRefresh = false) {
  if (!forceRefresh && cachedVersion && Date.now() - cachedAt < CACHE_TTL_MS) {
    return { version: cachedVersion, source: 'cache' }
  }

  // 1. wppconnect wa-version (diperbarui harian dari web.whatsapp.com)
  try {
    const { data } = await axios.get(
      'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/versions.json',
      { timeout: 8000 }
    )
    const parsed = parseVersionString(data?.currentVersion)
    if (parsed) {
      cachedVersion = parsed
      cachedAt = Date.now()
      return { version: parsed, source: 'wppconnect' }
    }
  } catch {}

  // 2. Official WhiskeySockets/Baileys baileys-version.json
  try {
    const { data } = await axios.get(
      'https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json',
      { timeout: 8000 }
    )
    if (isValidVersionTuple(data?.version)) {
      cachedVersion = data.version
      cachedAt = Date.now()
      return { version: data.version, source: 'whiskeysockets' }
    }
  } catch {}

  // 3. Offline fallback
  cachedVersion = FALLBACK_WA_VERSION
  cachedAt = Date.now()
  return { version: FALLBACK_WA_VERSION, source: 'fallback' }
}

module.exports = {
  FALLBACK_WA_VERSION,
  fetchLatestWaVersion,
  clearWaVersionCache
}
