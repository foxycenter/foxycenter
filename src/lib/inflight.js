// Estado «en curso» de esta pestaña, para sobrevivir a una recarga mientras el
// usuario firma en la app de su billetera (Android: Chrome puede recargar o
// descartar la pestaña en segundo plano).
//
// Qué se guarda y dónde (todo en sessionStorage: es de ESTA pestaña, muere al
// cerrarla; nada se comparte con otras visitas):
//  - El formulario (monto, monedas, destinatario). Nunca claves ni datos de
//    la billetera. Al volver se rellena el formulario; NO se conecta nada.
//  - La orden «en envío»: se anota justo antes de pedir la firma del depósito.
//    Guarda la referencia de la orden (id + accessToken, la misma que ya se guarda
//    en localStorage al terminar). Si la página se recarga mientras Trust
//    firmaba, al volver se muestra el seguimiento de esa orden en lugar de un
//    formulario en blanco. Nunca va a la URL, a logs ni a analítica.

// v2: `amount` es lo que PAGAS (antes, en v1, era lo que recibe el destinatario)
// y `amountUnit` dice si está en tokens de origen o en USD. Un v1 guardado se
// descarta para no reinterpretar un monto de destino como monto a pagar.
export const FORM_KEY = 'foxyswap.form.v2'
export const LEGACY_FORM_KEYS = ['foxyswap.form.v1']
export const PENDING_ORDER_KEY = 'foxyswap.pendingOrder.v1'
// Copias en localStorage (compartido entre pestañas) con caducidad corta: Trust
// puede devolver al usuario en una pestaña NUEVA de Chrome, que no ve el
// sessionStorage de la original.
export const HANDOFF_KEY = 'foxyswap.handoff.v1'
export const SHARED_PENDING_KEY = 'foxyswap.handoff.pending.v1'
export const HANDOFF_TTL_MS = 10 * 60 * 1000
export const SHARED_PENDING_TTL_MS = 15 * 60 * 1000

export const FORM_TTL_MS = 2 * 60 * 60 * 1000
export const PENDING_ORDER_TTL_MS = 30 * 60 * 1000

function localStore() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function sessionStore() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

function readJson(storage, key) {
  try {
    const raw = storage?.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJson(storage, key, value) {
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function remove(storage, key) {
  try {
    storage?.removeItem(key)
  } catch {
    // ignorar
  }
}

const AMOUNT_RE = /^\d*\.?\d*$/

function fresh(savedAt, ttl, now) {
  const at = Number(savedAt)
  if (!Number.isFinite(at) || at <= 0) return false
  if (at > now + 60_000) return false
  return now - at <= ttl
}

// ---- Formulario -------------------------------------------------------------

function formRecord(form, now) {
  return {
    savedAt: now,
    privacy: form.privacy !== false,
    sourceChainId: Number(form.sourceChainId),
    sourceTokenSymbol: String(form.sourceTokenSymbol ?? ''),
    destKey: String(form.destKey ?? ''),
    amount: String(form.amount ?? ''),
    amountUnit: form.amountUnit === 'usd' ? 'usd' : 'token',
    recipient: String(form.recipient ?? ''),
    sendToOther: Boolean(form.sendToOther),
    btcSender: String(form.btcSender ?? ''),
  }
}

export function saveFormState(form, now = Date.now(), storage = sessionStore()) {
  if (!form) return false
  return writeJson(storage, FORM_KEY, formRecord(form, now))
}

// Copia compartida (localStorage) del formulario, SOLO mientras el usuario está
// en la app de la billetera. Dura 10 min, la consume la primera pestaña nueva
// que la adopta y se borra al volver a la pestaña original. El destinatario
// solo se copia si el usuario eligió «enviar a otra dirección».
export function saveHandoff(form, now = Date.now(), local = localStore()) {
  if (!form) return false
  const rec = formRecord(form, now)
  if (!rec.sendToOther) rec.recipient = ''
  return writeJson(local, HANDOFF_KEY, rec)
}

export function clearHandoff(local = localStore()) {
  remove(local, HANDOFF_KEY)
}

function parseForm(raw, { isValidChain, isValidDest }) {
  const out = {}
  if (typeof raw.privacy === 'boolean') out.privacy = raw.privacy
  const chainId = Number(raw.sourceChainId)
  if (Number.isFinite(chainId) && (!isValidChain || isValidChain(chainId))) {
    out.sourceChainId = chainId
    if (typeof raw.sourceTokenSymbol === 'string' && raw.sourceTokenSymbol.length <= 24) {
      out.sourceTokenSymbol = raw.sourceTokenSymbol
    }
  }
  if (typeof raw.destKey === 'string' && raw.destKey && (!isValidDest || isValidDest(raw.destKey))) {
    out.destKey = raw.destKey
  }
  if (typeof raw.amount === 'string' && raw.amount.length <= 40 && AMOUNT_RE.test(raw.amount)) out.amount = raw.amount
  if (raw.amountUnit === 'usd' || raw.amountUnit === 'token') out.amountUnit = raw.amountUnit
  if (typeof raw.recipient === 'string' && raw.recipient.length <= 120) out.recipient = raw.recipient
  if (typeof raw.sendToOther === 'boolean') out.sendToOther = raw.sendToOther
  if (typeof raw.btcSender === 'string' && raw.btcSender.length <= 120) out.btcSender = raw.btcSender
  return out
}

// `isValidChain(id)` y `isValidDest(key)` evitan restaurar valores que ya no existen.
// Orden: 1) formulario de ESTA pestaña (sessionStorage); 2) si no hay (pestaña
// nueva abierta desde la billetera), la copia compartida de menos de 10 min, que
// se consume al adoptarla.
export function loadFormState({ now = Date.now(), storage = sessionStore(), local = localStore(), isValidChain, isValidDest } = {}) {
  for (const legacy of LEGACY_FORM_KEYS) remove(storage, legacy)
  const validators = { isValidChain, isValidDest }
  const raw = readJson(storage, FORM_KEY)
  if (raw && typeof raw === 'object') {
    if (fresh(raw.savedAt, FORM_TTL_MS, now)) return parseForm(raw, validators)
    remove(storage, FORM_KEY)
  }
  const shared = readJson(local, HANDOFF_KEY)
  if (shared && typeof shared === 'object') {
    remove(local, HANDOFF_KEY)
    if (fresh(shared.savedAt, HANDOFF_TTL_MS, now)) return parseForm(shared, validators)
  }
  return null
}

export function clearFormState(storage = sessionStore()) {
  remove(storage, FORM_KEY)
  for (const legacy of LEGACY_FORM_KEYS) remove(storage, legacy)
}

// ---- Orden en envío ---------------------------------------------------------

// `quote` es la cotización privada que se va a firmar; `summary` el resumen que
// ya muestra el seguimiento. Devuelve false si la cotización no trae id.
export function savePendingOrder({ quote, summary }, now = Date.now(), storage = sessionStore(), local = localStore()) {
  const id = quote?.id
  if (!quote?.privacy || !id) return false
  const record = {
    reference: {
      id: String(id),
      privacy: true,
      ...(quote.accessToken ? { accessToken: String(quote.accessToken) } : {}),
    },
    status: 'pending-signature',
    externalDeposit: null,
    summary: summary ?? null,
    createdAt: now,
    pending: true,
  }
  // Copia compartida de corta vida: la pestaña nueva que abra Trust la ve.
  writeJson(local, SHARED_PENDING_KEY, record)
  return writeJson(storage, PENDING_ORDER_KEY, record)
}

export function loadPendingOrder({ now = Date.now(), storage = sessionStore(), local = localStore() } = {}) {
  const raw = readJson(storage, PENDING_ORDER_KEY)
  if (raw && typeof raw === 'object' && raw.reference?.id) {
    if (fresh(raw.createdAt, PENDING_ORDER_TTL_MS, now)) return { ...raw, pending: true }
    remove(storage, PENDING_ORDER_KEY)
  }
  const shared = readJson(local, SHARED_PENDING_KEY)
  if (shared && typeof shared === 'object' && shared.reference?.id) {
    if (fresh(shared.createdAt, SHARED_PENDING_TTL_MS, now)) return { ...shared, pending: true }
    remove(local, SHARED_PENDING_KEY)
  }
  return null
}

export function clearPendingOrder(storage = sessionStore(), local = localStore()) {
  remove(storage, PENDING_ORDER_KEY)
  remove(local, SHARED_PENDING_KEY)
}

// Estados de la API en los que «aún no se ve el depósito»: la orden pendiente
// puede ser una que el usuario nunca firmó.
export const NO_DEPOSIT_STATUSES = new Set(['AWAITING_DEPOSIT', 'DROPPED'])

// ¿La orden pendiente ya se convirtió en una orden real (depósito visto)?
export function pendingOrderConfirmed(status) {
  return Boolean(status) && !NO_DEPOSIT_STATUSES.has(status) && status !== 'UNKNOWN'
}
