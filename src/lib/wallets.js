// Catálogo de billeteras EVM. Los deep links usan formatos documentados
// por el fabricante y se eligen según el navegador:
// - Android Chrome / Samsung / Brave / Opera / Edge / Xiaomi: intent://
//   al paquete de la app (sin caer a un sitio web).
// - Firefox Android (no soporta intent://): esquema nativo o enlace universal.
// - iOS: solo enlace universal, navegación de nivel superior.
// - Visores internos (WebView / Instagram / etc.): no se dispara el deep link;
//   se pide abrir Chrome.
import {
  androidIntent,
  detectEnvironment,
  isAndroid,
  isIOS,
  isMobile,
  linkStrategy,
  readUserAgent,
} from './browsers.js'
import { detectWalletDappBrowser, withConnectParam } from './injected.js'

export { isAndroid, isIOS, isMobile, detectEnvironment, detectWalletDappBrowser, linkStrategy, readUserAgent, withConnectParam }

export function appUrl() {
  if (typeof window === 'undefined') return 'https://foxycenter.org'
  const host = window.location.hostname
  if (host === 'foxycenter.org' || host === 'www.foxycenter.org') return 'https://foxycenter.org'
  return `${window.location.origin}${window.location.pathname.replace(/\/$/, '') || ''}`
}

const PLAY = {
  metamask: 'https://play.google.com/store/apps/details?id=io.metamask',
  trust: 'https://play.google.com/store/apps/details?id=com.wallet.crypto.trustapp',
  coinbase: 'https://play.google.com/store/apps/details?id=org.toshi',
  okx: 'https://play.google.com/store/apps/details?id=com.okx.wallet',
  bitget: 'https://play.google.com/store/apps/details?id=com.bitkeep.wallet',
  phantom: 'https://play.google.com/store/apps/details?id=app.phantom',
  tokenpocket: 'https://play.google.com/store/apps/details?id=vip.mytokenpocket',
}

function pickLink(links, ua) {
  const strategy = linkStrategy(ua)
  if (strategy === 'intent') return links.intent || links.universal || links.scheme
  // 'blocked' = WebView / visor interno: nunca un enlace https universal
  // (link.trustwallet.com responde 302 hacia trustwallet.com).
  if (strategy === 'scheme' || strategy === 'blocked') return links.scheme || links.universal
  return links.universal || links.scheme
}

function metamaskLinks(url) {
  const path = `dapp/${String(url).replace(/^https?:\/\//, '')}`
  return {
    // Intent directo al paquete, con respaldo solo a Play Store (nunca a una web).
    intent: androidIntent({
      path: `link.metamask.io/${path}`,
      scheme: 'https',
      packageName: 'io.metamask',
      fallbackUrl: PLAY.metamask,
    }),
    universal: `https://link.metamask.io/${path}`,
    scheme: `metamask://${path}`,
  }
}

function trustLinks(url) {
  const encoded = encodeURIComponent(url)
  const query = `open_url?coin_id=60&url=${encoded}`
  return {
    // App Link oficial + paquete, para que Chrome no renderice link.trustwallet.com.
    // El respaldo, si se usa, es solo Play Store: nunca trustwallet.com.
    intent: androidIntent({
      path: `link.trustwallet.com/${query}`,
      scheme: 'https',
      packageName: 'com.wallet.crypto.trustapp',
      fallbackUrl: PLAY.trust,
    }),
    universal: `https://link.trustwallet.com/${query}`,
    scheme: `trust://${query}`,
  }
}

function coinbaseLinks(url) {
  const path = `dapp?cb_url=${encodeURIComponent(url)}`
  return {
    intent: androidIntent({
      path: `go.cb-w.com/${path}`,
      scheme: 'https',
      packageName: 'org.toshi',
      fallbackUrl: PLAY.coinbase,
    }),
    universal: `https://go.cb-w.com/${path}`,
    scheme: `https://go.cb-w.com/${path}`,
  }
}

function okxLinks(url) {
  const encoded = encodeURIComponent(url)
  const native = `wallet/dapp/url?dappUrl=${encoded}`
  const scheme = `okx://${native}`
  return {
    intent: androidIntent({
      path: native,
      scheme: 'okx',
      packageName: 'com.okx.wallet',
      fallbackUrl: PLAY.okx,
    }),
    universal: `https://web3.okx.com/download?deeplink=${encodeURIComponent(scheme)}`,
    scheme,
  }
}

function bitgetLinks(url) {
  const encoded = encodeURIComponent(url)
  const httpsPath = `bkcode.vip?action=dapp&url=${encoded}`
  return {
    intent: androidIntent({
      path: httpsPath,
      scheme: 'https',
      packageName: 'com.bitkeep.wallet',
      fallbackUrl: PLAY.bitget,
    }),
    universal: `https://${httpsPath}`,
    scheme: `bitkeep://bkconnect?action=dapp&url=${encoded}`,
  }
}

function phantomLinks(url) {
  const encoded = encodeURIComponent(url)
  const path = `ul/browse/${encoded}?ref=${encoded}`
  return {
    intent: androidIntent({
      path: `phantom.com/${path}`,
      scheme: 'https',
      packageName: 'app.phantom',
      fallbackUrl: PLAY.phantom,
    }),
    universal: `https://phantom.com/${path}`,
    scheme: `https://phantom.com/${path}`,
  }
}

function tokenPocketLinks(url) {
  const params = encodeURIComponent(JSON.stringify({ url, chain: 'ETH' }))
  const path = `open?params=${params}`
  const scheme = `tpdapp://${path}`
  return {
    intent: androidIntent({
      path,
      scheme: 'tpdapp',
      packageName: 'vip.mytokenpocket',
      fallbackUrl: PLAY.tokenpocket,
    }),
    universal: scheme,
    scheme,
  }
}

function metamaskDeepLink(url, ua) {
  return pickLink(metamaskLinks(withConnectParam(url, 'metamask')), ua)
}
function trustDeepLink(url, ua) {
  return pickLink(trustLinks(withConnectParam(url, 'trust')), ua)
}
function coinbaseDeepLink(url, ua) {
  return pickLink(coinbaseLinks(withConnectParam(url, 'coinbase')), ua)
}
function okxDeepLink(url, ua) {
  return pickLink(okxLinks(withConnectParam(url, 'okx')), ua)
}
function bitgetDeepLink(url, ua) {
  return pickLink(bitgetLinks(withConnectParam(url, 'bitget')), ua)
}
function phantomDeepLink(url, ua) {
  return pickLink(phantomLinks(withConnectParam(url, 'phantom')), ua)
}
function tokenPocketDeepLink(url, ua) {
  return pickLink(tokenPocketLinks(withConnectParam(url, 'tokenpocket')), ua)
}

export const KNOWN_WALLETS = [
  {
    id: 'metamask',
    name: 'MetaMask',
    rdns: ['io.metamask', 'io.metamask.mobile'],
    icon: './icons/wallets/metamask.png',
    installUrl: 'https://metamask.io/download/',
    deepLink: metamaskDeepLink,
  },
  {
    id: 'trust',
    name: 'Trust Wallet',
    rdns: ['com.trustwallet.app', 'com.trustwallet'],
    icon: './icons/wallets/trust.png',
    installUrl: 'https://trustwallet.com/download',
    deepLink: trustDeepLink,
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    rdns: ['com.coinbase.wallet'],
    icon: './icons/wallets/coinbase.png',
    installUrl: 'https://www.coinbase.com/wallet',
    deepLink: coinbaseDeepLink,
  },
  {
    id: 'okx',
    name: 'OKX Wallet',
    rdns: ['com.okex.wallet', 'com.okx.wallet'],
    icon: './icons/wallets/okx.png',
    installUrl: 'https://web3.okx.com/download',
    deepLink: okxDeepLink,
  },
  {
    id: 'rabby',
    name: 'Rabby',
    rdns: ['io.rabby'],
    icon: './icons/wallets/rabby.png',
    installUrl: 'https://rabby.io',
  },
  {
    id: 'binance',
    name: 'Binance Web3 Wallet',
    rdns: ['com.binance.wallet'],
    icon: './icons/wallets/binance.png',
    installUrl: 'https://www.binance.com/en/web3wallet',
  },
  {
    id: 'bitget',
    name: 'Bitget Wallet',
    rdns: ['com.bitget.web3ext', 'com.bitget.wallet', 'com.bitkeep.wallet'],
    icon: './icons/wallets/bitget.png',
    installUrl: 'https://web3.bitget.com/en/wallet-download',
    deepLink: bitgetDeepLink,
  },
  {
    id: 'phantom',
    name: 'Phantom (EVM)',
    rdns: ['app.phantom'],
    icon: './icons/wallets/phantom.png',
    installUrl: 'https://phantom.com/download',
    deepLink: phantomDeepLink,
  },
  {
    id: 'rainbow',
    name: 'Rainbow',
    rdns: ['me.rainbow'],
    icon: './icons/wallets/rainbow.png',
    installUrl: 'https://rainbow.me/download',
  },
  {
    id: 'zerion',
    name: 'Zerion',
    rdns: ['io.zerion.wallet'],
    icon: './icons/wallets/zerion.png',
    installUrl: 'https://zerion.io',
  },
  {
    id: 'tokenpocket',
    name: 'TokenPocket',
    rdns: ['pro.tokenpocket'],
    icon: './icons/wallets/tokenpocket.png',
    installUrl: 'https://www.tokenpocket.pro',
    deepLink: tokenPocketDeepLink,
  },
  {
    id: 'safepal',
    name: 'SafePal',
    rdns: ['io.safepal.wallet'],
    icon: './icons/wallets/safepal.png',
    installUrl: 'https://www.safepal.com/download',
  },
  {
    id: 'exodus',
    name: 'Exodus',
    rdns: ['com.exodus'],
    icon: './icons/wallets/exodus.png',
    installUrl: 'https://www.exodus.com/download',
  },
  {
    id: 'brave',
    name: 'Brave Wallet',
    rdns: ['com.brave.wallet'],
    icon: './icons/wallets/brave.png',
    installUrl: 'https://brave.com/wallet/',
  },
]

export { PLAY }

function normalize(text) {
  return String(text ?? '').toLowerCase().replace(/\s+/g, '')
}

export function matchConnector(wallet, connectors) {
  return connectors.find((c) => {
    const id = normalize(c.id)
    const name = normalize(c.name)
    const rdns = normalize(c.rdns ?? c.info?.rdns ?? '')
    if (wallet.rdns.some((r) => id === normalize(r) || rdns === normalize(r) || id.endsWith(normalize(r)))) return true
    const want = normalize(wallet.name)
    if (name && (name.includes(want) || want.includes(name))) return true
    return false
  })
}

export function connectorForWallet(wallet, connectors, walletBrowserId) {
  const matched = matchConnector(wallet, connectors)
  if (matched) return matched
  if (walletBrowserId && walletBrowserId === wallet.id) {
    return connectors.find((c) => c.id === 'injected') ?? connectors.find((c) => c.type === 'injected') ?? null
  }
  return null
}
