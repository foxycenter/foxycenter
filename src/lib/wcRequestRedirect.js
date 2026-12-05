// Abre la app de la billetera (Trust, etc.) cuando la página le pide firmar o
// aprobar algo por WalletConnect en el celular.
//
// WalletConnect (sign-client 2.x) ya trae este mecanismo: tras enviar cada
// solicitud lee `WALLETCONNECT_DEEPLINK_CHOICE` de localStorage ({ href, name })
// y navega a `<href>/wc?requestId=…&sessionTopic=…` (es lo que usa Reown
// AppKit). Como FoxySwap usa su propia lista de billeteras, hay que guardar esa
// elección al emparejar. También se guarda el id de la billetera para mostrar
// un botón «Abrir <billetera>» (toque del usuario) por si el navegador bloquea
// la apertura automática.
import { WC_WALLET_LINKS, nativeToAndroidIntent } from './walletconnect.js'
import { detectEnvironment } from './browsers.js'
import { walletLabel } from './injected.js'

export const WC_DEEPLINK_CHOICE_KEY = 'WALLETCONNECT_DEEPLINK_CHOICE'
export const WC_WALLET_ID_KEY = 'foxyswap.wc.walletId'

function safeStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

// Base del enlace que WalletConnect completa con /wc?requestId=…
export function deepLinkChoiceFor(walletId) {
  const link = WC_WALLET_LINKS[walletId]
  if (!link) return null
  const href = link.native || link.universal
  if (!href) return null
  return { href, name: walletLabel(walletId) }
}

export function rememberWalletConnectWallet(walletId, storage = safeStorage()) {
  try {
    const choice = walletId ? deepLinkChoiceFor(walletId) : null
    if (!choice) {
      storage?.removeItem(WC_DEEPLINK_CHOICE_KEY)
      storage?.removeItem(WC_WALLET_ID_KEY)
      return false
    }
    storage?.setItem(WC_DEEPLINK_CHOICE_KEY, JSON.stringify(choice))
    storage?.setItem(WC_WALLET_ID_KEY, walletId)
    return true
  } catch {
    return false
  }
}

export function readWalletConnectWallet(storage = safeStorage()) {
  try {
    const id = storage?.getItem(WC_WALLET_ID_KEY)
    return id && WC_WALLET_LINKS[id] ? id : null
  } catch {
    return null
  }
}

export function forgetWalletConnectWallet(storage = safeStorage()) {
  try {
    storage?.removeItem(WC_DEEPLINK_CHOICE_KEY)
    storage?.removeItem(WC_WALLET_ID_KEY)
  } catch {
    // ignorar
  }
}

// Enlace para abrir la app (sin URI de emparejamiento) desde un toque del usuario.
// Android con intent: mismo formato que al conectar (intent://…;package=…).
export function walletOpenLink(walletId, ua) {
  const link = WC_WALLET_LINKS[walletId]
  if (!link) return null
  const env = detectEnvironment(ua)
  if (link.native) {
    const base = link.native.endsWith('/') ? link.native : `${link.native}/`
    const native = `${base}wc`
    if (env.os === 'android' && env.supportsIntent && link.androidPackage) {
      return nativeToAndroidIntent(native, link.androidPackage)
    }
    return native
  }
  if (link.universal) return `${link.universal.replace(/\/$/, '')}/wc`
  return null
}
