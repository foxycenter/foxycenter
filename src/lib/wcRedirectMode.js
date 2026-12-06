// Interruptor de PRUEBA para la metadata `redirect` de WalletConnect.
//
// Por defecto NO cambia nada (redirect → esta página, como hasta ahora). Con
// ?wcredirect=0 la conexión se hace SIN redirect en la metadata durante 2 horas
// en este navegador; ?wcredirect=1 lo vuelve a activar. Sirve para comprobar en
// el celular si Trust deja de abrir una pestaña nueva de Chrome al volver (la
// documentación de WalletConnect indica que `redirect` es para apps nativas).
export const WC_NO_REDIRECT_KEY = 'foxyswap.wc.noRedirectUntil'
export const WC_NO_REDIRECT_TTL_MS = 2 * 60 * 60 * 1000

function local() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function isWalletConnectRedirectEnabled(search = typeof window !== 'undefined' ? window.location.search : '', storage = local(), now = Date.now()) {
  try {
    const v = new URLSearchParams(search || '').get('wcredirect')
    if (v === '0') {
      storage?.setItem(WC_NO_REDIRECT_KEY, String(now + WC_NO_REDIRECT_TTL_MS))
      return false
    }
    if (v === '1') {
      storage?.removeItem(WC_NO_REDIRECT_KEY)
      return true
    }
    const until = Number(storage?.getItem(WC_NO_REDIRECT_KEY))
    if (Number.isFinite(until) && until > now && until - now <= WC_NO_REDIRECT_TTL_MS + 60_000) return false
    if (until) storage?.removeItem(WC_NO_REDIRECT_KEY)
    return true
  } catch {
    return true
  }
}
