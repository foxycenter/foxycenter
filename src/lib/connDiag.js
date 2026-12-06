// Registro de diagnóstico de conexión (solo local, en esta pestaña).
//
// Buffer circular de los últimos 50 eventos en sessionStorage. Se ve SOLO
// abriendo la página con ?diag=1 (panel pequeño con «Copiar»). Para el resto
// de los usuarios no se muestra nada ni se envía a ningún servidor.
//
// PRIVACIDAD — nunca se guarda:
//  - direcciones completas (como máximo los 4 últimos caracteres),
//  - topics, claves ni URIs de WalletConnect,
//  - el Integrator ID ni tokens de acceso de órdenes.
// Todo texto pasa por sanitizeDiagText antes de guardarse.

export const DIAG_KEY = 'foxyswap.diag.v1'
export const DIAG_FLAG_KEY = 'foxyswap.diag.on'
export const DIAG_MAX = 50
const MAX_TEXT = 140

function sessionStore() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

// Últimos 4 caracteres de una dirección (o '').
export function last4(value) {
  const s = String(value ?? '')
  return s.length >= 4 ? `…${s.slice(-4)}` : ''
}

// Quita datos sensibles de un texto libre (mensajes de error, etc.).
export function sanitizeDiagText(value, max = MAX_TEXT) {
  let s = String(value ?? '')
  // URIs de WalletConnect (wc:topic@2?symKey=…) completas.
  s = s.replace(/wc:[^\s"']+/gi, 'wc:[oculto]')
  // Parámetros con claves/tokens.
  s = s.replace(/(symKey|accessToken|access_token|token|integrator(?:Id)?|integration(?:Id)?|apiKey|key)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1$2[oculto]')
  // Hex largo (direcciones 0x…40, hashes, topics 64): solo los 4 últimos.
  s = s.replace(/0x[0-9a-fA-F]{8,}/g, (m) => `0x…${m.slice(-4)}`)
  s = s.replace(/\b[0-9a-fA-F]{32,}\b/g, (m) => `[hex…${m.slice(-4)}]`)
  // Direcciones Bitcoin largas.
  s = s.replace(/\b(bc1|tb1)[0-9a-z]{20,}\b/gi, (m) => `${m.slice(0, 3)}…${m.slice(-4)}`)
  // Identificadores tipo UUID (posibles IDs de integrador u órdenes).
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

function sanitizeValue(v) {
  if (v == null) return v
  if (typeof v === 'number' || typeof v === 'boolean') return v
  return sanitizeDiagText(v, 80)
}

export function readDiag(storage = sessionStore()) {
  try {
    const raw = storage?.getItem(DIAG_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const listeners = new Set()
export function onDiagChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// type: texto corto ('visibility', 'wagmi', 'wc', 'request-error', 'disconnect', …)
// data: objeto plano pequeño; cada valor se sanea.
export function logDiag(type, data = {}, { storage = sessionStore(), now = Date.now() } = {}) {
  try {
    const entry = { t: now, type: sanitizeDiagText(type, 32) }
    for (const [k, v] of Object.entries(data || {})) {
      if (/topic|symkey|uri|token|integrator|key|address|account/i.test(k) && k !== 'addr4') continue
      entry[k] = sanitizeValue(v)
    }
    const list = readDiag(storage)
    list.push(entry)
    while (list.length > DIAG_MAX) list.shift()
    storage?.setItem(DIAG_KEY, JSON.stringify(list))
    listeners.forEach((fn) => {
      try { fn(list) } catch { /* ignorar */ }
    })
    return entry
  } catch {
    return null
  }
}

export function clearDiag(storage = sessionStore()) {
  try {
    storage?.removeItem(DIAG_KEY)
    listeners.forEach((fn) => {
      try { fn([]) } catch { /* ignorar */ }
    })
  } catch {
    // ignorar
  }
}

// ¿Mostrar el panel? ?diag=1 lo activa en esta pestaña (y queda activo en las
// recargas de la misma pestaña); ?diag=0 lo apaga.
export function isDiagEnabled(search = typeof window !== 'undefined' ? window.location.search : '', storage = sessionStore()) {
  try {
    const params = new URLSearchParams(search || '')
    const v = params.get('diag')
    if (v === '1') {
      storage?.setItem(DIAG_FLAG_KEY, '1')
      return true
    }
    if (v === '0') {
      storage?.removeItem(DIAG_FLAG_KEY)
      return false
    }
    return storage?.getItem(DIAG_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

function pad(n, w = 2) {
  return String(n).padStart(w, '0')
}

export function formatDiagTime(ms) {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function formatDiagEntry(e) {
  const rest = Object.entries(e)
    .filter(([k]) => k !== 't' && k !== 'type')
    .map(([k, v]) => `${k}=${v}`)
    .join(' ')
  return `${formatDiagTime(e.t)} ${e.type}${rest ? ` ${rest}` : ''}`
}

export function formatDiagLog(list = readDiag()) {
  return list.map(formatDiagEntry).join('\n')
}
