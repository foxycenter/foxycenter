// Si el enlace de WalletConnect (wc:) no llega en ~15 s, se reintenta una vez
// limpiando datos viejos de WalletConnect y recargando la página. Si vuelve a
// fallar, se muestra un error con el botón «Reintentar».

export const WC_URI_TIMEOUT_MS = 15000
export const WC_RETRY_KEY = 'foxyswap.wc.uriRetry'

function store() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

export function readWcRetry(storage = store()) {
  try {
    const raw = storage?.getItem(WC_RETRY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    return { walletId: typeof parsed.walletId === 'string' ? parsed.walletId : null, auto: Boolean(parsed.auto) }
  } catch {
    return null
  }
}

export function writeWcRetry(value, storage = store()) {
  try {
    storage?.setItem(WC_RETRY_KEY, JSON.stringify(value))
  } catch {
    // ignorar
  }
}

export function clearWcRetry(storage = store()) {
  try {
    storage?.removeItem(WC_RETRY_KEY)
  } catch {
    // ignorar
  }
}

// Decide qué hacer cuando pasan 15 s sin URI.
// alreadyAutoRetried: ya se hizo el reintento automático (esta carga viene de él).
export function nextStepAfterUriTimeout({ hasUri, alreadyAutoRetried, originDenied }) {
  if (hasUri) return 'none'
  // Recargar no cambia la lista de orígenes de Reown: mostrar el error ya.
  if (originDenied) return 'show-error'
  if (!alreadyAutoRetried) return 'auto-retry'
  return 'show-error'
}

// Lectura única por carga de página (React StrictMode ejecuta los efectos dos veces).
let consumed = false
let consumedValue = null
export function consumeWcRetry(storage = store()) {
  if (consumed) return consumedValue
  consumed = true
  consumedValue = readWcRetry(storage)
  clearWcRetry(storage)
  return consumedValue
}
