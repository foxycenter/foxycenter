// Detección del provider inyectado (navegador dapp) y espera si llega tarde.
import { detectEnvironment, isAndroidWebView, readUserAgent } from './browsers.js'

export const CONNECT_WALLET_IDS = [
  'trust',
  'metamask',
  'okx',
  'coinbase',
  'bitget',
  'tokenpocket',
  'phantom',
]

export const WALLET_LABELS = {
  trust: 'Trust',
  metamask: 'MetaMask',
  okx: 'OKX',
  coinbase: 'Coinbase Wallet',
  bitget: 'Bitget',
  tokenpocket: 'TokenPocket',
  phantom: 'Phantom',
}

export function withConnectParam(url, walletId) {
  if (!url || !walletId) return url
  try {
    const parsed = new URL(url)
    parsed.searchParams.set('connect', walletId)
    return parsed.toString()
  } catch {
    const join = String(url).includes('?') ? '&' : '?'
    return `${url}${join}connect=${encodeURIComponent(walletId)}`
  }
}

export function readConnectQuery(search) {
  const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '')
  const value = new URLSearchParams(String(raw || '').replace(/^\?/, '')).get('connect')
  return CONNECT_WALLET_IDS.includes(value) ? value : null
}

function uniqueProviders(list) {
  const seen = new Set()
  const out = []
  for (const provider of list) {
    if (!provider || seen.has(provider)) continue
    seen.add(provider)
    out.push(provider)
  }
  return out
}

export function listInjectedProviders(ethereum) {
  if (typeof window === 'undefined' && !ethereum) return []
  const list = []
  const eth = ethereum ?? (typeof window !== 'undefined' ? window.ethereum : undefined)
  if (eth?.providers && Array.isArray(eth.providers)) list.push(...eth.providers)
  else if (eth) list.push(eth)
  if (typeof window !== 'undefined') {
    const tw = window.trustwallet
    if (tw?.ethereum) list.push(tw.ethereum)
    else if (tw) list.push(tw)
    if (window.okxwallet) list.push(window.okxwallet)
    if (window.bitkeep?.ethereum) list.push(window.bitkeep.ethereum)
    else if (window.bitkeep) list.push(window.bitkeep)
    if (window.tokenpocket) list.push(window.tokenpocket)
    if (window.phantom?.ethereum) list.push(window.phantom.ethereum)
    if (window.coinbaseWalletExtension) list.push(window.coinbaseWalletExtension)
  }
  return uniqueProviders(list)
}

export function identifyProvider(provider) {
  if (!provider) return null
  if (provider.isTrust || provider.isTrustWallet) return 'trust'
  if (provider.isOkxWallet || provider.isOKExWallet) return 'okx'
  if (provider.isBitKeep || provider.isBitget || provider.isBitGet) return 'bitget'
  if (provider.isTokenPocket) return 'tokenpocket'
  if (provider.isCoinbaseWallet || provider.isCoinbaseBrowser) return 'coinbase'
  if (provider.isPhantom) return 'phantom'
  if (provider.isMetaMask && !provider.isBraveWallet && !provider.isRabby) return 'metamask'
  return null
}

export function detectWalletDappBrowser(ua, ethereum) {
  const hinted = readConnectQuery()
  const env = detectEnvironment(ua)
  if (env.kind === 'wallet' && env.walletId) return env.walletId

  const providers = listInjectedProviders(ethereum)
  for (const provider of providers) {
    const id = identifyProvider(provider)
    if (id) return id
  }
  if (hinted) return hinted
  return null
}

// Id de la billetera cuando la página está abierta DENTRO de su navegador dapp
// (Trust, MetaMask móvil, OKX…). En escritorio devuelve null: una extensión
// (MetaMask, Rabby…) no convierte la página en "navegador de billetera"; se usa
// la lista normal de «Conectar billetera».
export function walletBrowserIdForPage(ua, ethereum) {
  const env = detectEnvironment(ua)
  if (env.kind === 'wallet' && env.walletId) return env.walletId
  if (env.os === 'desktop') return null
  return detectWalletDappBrowser(ua, ethereum)
}

export function providerForWallet(walletId, ethereum) {
  const providers = listInjectedProviders(ethereum)
  if (walletId) {
    const match = providers.find((provider) => identifyProvider(provider) === walletId)
    if (match) return match
  }
  if (walletId === 'trust' && typeof window !== 'undefined') {
    return window.trustwallet?.ethereum || window.trustwallet || providers[0] || null
  }
  return providers[0] || null
}

export function hasInjectedProvider(ethereum) {
  return listInjectedProviders(ethereum).length > 0
}

// Espera hasta ~3s a que Trust (u otra app) inyecte el provider.
// Escucha ethereum#initialized, EIP-6963 y un sondeo corto.
export function waitForInjectedWallet({ timeout = 3000, prefer, ethereum } = {}) {
  const snapshot = () => {
    const id = detectWalletDappBrowser(undefined, ethereum) || prefer || null
    const provider = providerForWallet(id, ethereum)
    if (provider || id) return { id: id || identifyProvider(provider), provider }
    return null
  }

  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(snapshot())
      return
    }

    const first = snapshot()
    if (first?.provider) {
      resolve(first)
      return
    }

    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.removeEventListener('ethereum#initialized', onEvent)
      window.removeEventListener('eip6963:announceProvider', onEvent)
      clearInterval(poll)
      clearTimeout(timer)
      resolve(snapshot())
    }

    const onEvent = () => {
      const info = snapshot()
      if (info?.provider || info?.id) finish()
    }

    window.addEventListener('ethereum#initialized', onEvent)
    window.addEventListener('eip6963:announceProvider', onEvent)
    try {
      window.dispatchEvent(new Event('eip6963:requestProvider'))
    } catch {
      // ignore
    }

    const poll = setInterval(() => {
      const info = snapshot()
      if (info?.provider || info?.id) finish()
    }, 100)
    const timer = setTimeout(finish, timeout)
  })
}

export function shouldTreatAsInApp(ua, ethereum) {
  if (readConnectQuery()) return false
  if (detectWalletDappBrowser(ua, ethereum)) return false
  return detectEnvironment(ua).kind === 'inapp'
}

export function walletLabel(id) {
  return WALLET_LABELS[id] || 'tu billetera'
}

export function getRequestProvider(prefer, ethereum) {
  const preferred = prefer ? providerForWallet(prefer, ethereum) : null
  const extras = typeof window === 'undefined'
    ? []
    : [
        window.trustwallet?.ethereum,
        window.trustwallet,
        window.okxwallet,
        window.bitkeep?.ethereum,
        window.bitkeep,
        window.tokenpocket,
        window.phantom?.ethereum,
        window.coinbaseWalletExtension,
        window.ethereum,
      ]
  const list = [preferred, ...listInjectedProviders(ethereum), ...extras].filter(Boolean)
  return list.find((provider) => typeof provider.request === 'function' || typeof provider.enable === 'function') || null
}

export function describeProviders() {
  if (typeof window === 'undefined') return 'sin window'
  const eth = window.ethereum
  const tw = window.trustwallet
  const parts = [
    `ethereum=${eth ? 'sí' : 'no'}`,
    `ethereum.request=${typeof eth?.request}`,
    `isTrust=${Boolean(eth?.isTrust || eth?.isTrustWallet)}`,
    `trustwallet=${tw ? 'sí' : 'no'}`,
    `trustwallet.request=${typeof tw?.request}`,
    `trustwallet.ethereum=${tw?.ethereum ? 'sí' : 'no'}`,
  ]
  return parts.join(' · ')
}

export async function requestAccounts(provider) {
  if (!provider) {
    throw new Error(`No se encontró la billetera inyectada. ${describeProviders()}`)
  }
  try {
    if (typeof provider.request === 'function') {
      return await provider.request({ method: 'eth_requestAccounts' })
    }
    if (typeof provider.enable === 'function') {
      return await provider.enable()
    }
  } catch (err) {
    const code = err?.code
    const message = err?.message || String(err)
    if (code === 4001 || /reject|denied|cancel/i.test(message)) {
      throw new Error('Cancelaste la conexión en tu billetera.')
    }
    throw new Error(`No se pudo pedir la conexión: ${message}. ${describeProviders()}`)
  }
  throw new Error(`La billetera no permite pedir cuentas (sin request). ${describeProviders()}`)
}

// ¿Se conecta directo con el conector de la billetera (sin pedir cuentas antes a
// window.ethereum)? Sí cuando es una billetera de extensión descubierta por
// EIP-6963 (id = rdns, p. ej. «io.metamask») y la página NO está dentro de una
// billetera. Su conector habla con SU proveedor: window.ethereum puede ser otra
// billetera (Rabby, Brave Wallet), que recibiría la petición de cuentas primero,
// o no existir (billetera que solo anuncia por EIP-6963: «No se encontró la
// billetera inyectada»). Dentro de una billetera (navegador dapp) se conserva el
// flujo anterior (pedir cuentas en el mismo toque).
export function shouldConnectWithConnector({ connector, inThisWallet = false, walletBrowserId = null } = {}) {
  if (!connector || inThisWallet || walletBrowserId) return false
  return connector.type === 'injected' && connector.id !== 'injected'
}

export function hasRequestableProvider(prefer, ethereum) {
  return Boolean(getRequestProvider(prefer, ethereum))
}

// ---------------------------------------------------------------------------
// ¿Estamos dentro del navegador de una billetera o de un WebView?
// Si es así, NUNCA se navega a un deep link ni a otra web: link.trustwallet.com
// responde 302 hacia https://trustwallet.com/ cuando la app no lo intercepta.

// Puente nativo de Trust (addJavascriptInterface(this, "_tw_") en Android,
// webkit.messageHandlers._tw_ en iOS). Solo existe dentro de la app Trust.
export function hasTrustNativeBridge() {
  if (typeof window === 'undefined') return false
  if (window._tw_) return true
  try {
    if (window.webkit?.messageHandlers?._tw_) return true
  } catch {
    // ignore
  }
  return false
}

// Client Hints: Chromium marca los WebView con la marca "Android WebView".
export function hasWebViewClientHint() {
  if (typeof navigator === 'undefined') return false
  const brands = navigator.userAgentData?.brands
  return Array.isArray(brands) && brands.some((b) => /android webview/i.test(b?.brand || ''))
}

export function isEmbeddedBrowser({ ua } = {}) {
  const text = readUserAgent(ua)
  if (isAndroidWebView(text)) return true
  if (detectEnvironment(text).kind === 'inapp') return true
  if (hasWebViewClientHint()) return true
  if (hasTrustNativeBridge()) return true
  return false
}

// true => el toque debe pedir cuentas al provider inyectado (o mostrar diagnóstico),
// nunca abrir un deep link / enlace externo.
export function mustUseInjectedPath({ ua, walletBrowserId } = {}) {
  if (walletBrowserId) return true
  if (readConnectQuery()) return true
  if (detectWalletDappBrowser(ua)) return true
  if (getRequestProvider()) return true
  if (hasInjectedProvider()) return true
  return isEmbeddedBrowser({ ua })
}

export function describeEnvironment(ua) {
  const text = readUserAgent(ua)
  const hints = typeof navigator !== 'undefined' && Array.isArray(navigator.userAgentData?.brands)
    ? navigator.userAgentData.brands.map((b) => b.brand).join(',')
    : 'n/a'
  return [
    `UA: ${text || 'n/a'}`,
    describeProviders(),
    `puenteTrust=${hasTrustNativeBridge() ? 'sí' : 'no'}`,
    `marcas=${hints}`,
  ].join(' · ')
}

// Espera hasta `timeout` ms a que aparezca un provider con request()/enable().
// A diferencia de waitForInjectedWallet, no termina solo porque haya un id.
export function waitForRequestProvider({ timeout = 3000, prefer } = {}) {
  const pick = () => getRequestProvider(prefer) || getRequestProvider() || null
  return new Promise((resolve) => {
    const first = pick()
    if (first || typeof window === 'undefined') {
      resolve(first)
      return
    }
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.removeEventListener('ethereum#initialized', onEvent)
      window.removeEventListener('eip6963:announceProvider', onEvent)
      clearInterval(poll)
      clearTimeout(timer)
      resolve(pick())
    }
    const onEvent = () => {
      if (pick()) finish()
    }
    window.addEventListener('ethereum#initialized', onEvent)
    window.addEventListener('eip6963:announceProvider', onEvent)
    const poll = setInterval(onEvent, 100)
    const timer = setTimeout(finish, timeout)
  })
}
