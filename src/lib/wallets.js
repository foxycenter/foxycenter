// Catálogo de billeteras EVM. Los deep links solo usan formatos documentados
// por el fabricante; si no hay uno fiable, la fila ofrece "Instalar".
// En Android se prefiere intent:// al paquete de la app (si el enlace
// universal falla, el navegador abre el sitio web). En iOS se usa el
// enlace universal. El disparo ocurre en el mismo toque del usuario.

export function appUrl() {
  if (typeof window === 'undefined') return 'https://foxycenter.org'
  const host = window.location.hostname
  if (host === 'foxycenter.org' || host === 'www.foxycenter.org') return 'https://foxycenter.org'
  return `${window.location.origin}${window.location.pathname.replace(/\/$/, '') || ''}`
}

export function userAgent(ua) {
  if (ua) return ua
  if (typeof navigator !== 'undefined') return navigator.userAgent
  return ''
}

export function isAndroid(ua) {
  return /android/i.test(userAgent(ua))
}

export function isIOS(ua) {
  return /iphone|ipad|ipod/i.test(userAgent(ua))
}

// Intent de Chrome/Android: abre un paquete concreto. Si no está instalado,
// el navegador va a fallbackUrl (normalmente Play Store).
export function androidIntent({ path, scheme, packageName, fallbackUrl }) {
  const fallback = encodeURIComponent(fallbackUrl)
  return `intent://${path}#Intent;scheme=${scheme};package=${packageName};S.browser_fallback_url=${fallback};end`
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

function metamaskDeepLink(url, ua) {
  // docs.metamask.io: https://link.metamask.io/dapp/{host+path} (sin esquema)
  const path = `dapp/${String(url).replace(/^https?:\/\//, '')}`
  if (isAndroid(ua)) {
    return androidIntent({
      path: `link.metamask.io/${path}`,
      scheme: 'https',
      packageName: 'io.metamask',
      fallbackUrl: PLAY.metamask,
    })
  }
  return `https://link.metamask.io/${path}`
}

function trustDeepLink(url, ua) {
  // developer.trustwallet.com: open_url, coin_id 60 = Ethereum.
  // El url debe ir completo (https) y codificado.
  const encoded = encodeURIComponent(url)
  const path = `open_url?coin_id=60&url=${encoded}`
  if (isAndroid(ua)) {
    return androidIntent({
      path,
      scheme: 'trust',
      packageName: 'com.wallet.crypto.trustapp',
      fallbackUrl: PLAY.trust,
    })
  }
  return `https://link.trustwallet.com/${path}`
}

function coinbaseDeepLink(url, ua) {
  // Enlace universal oficial de Coinbase Wallet para abrir un dapp
  const path = `dapp?cb_url=${encodeURIComponent(url)}`
  if (isAndroid(ua)) {
    return androidIntent({
      path: `go.cb-w.com/${path}`,
      scheme: 'https',
      packageName: 'org.toshi',
      fallbackUrl: PLAY.coinbase,
    })
  }
  return `https://go.cb-w.com/${path}`
}

function okxDeepLink(url, ua) {
  // okx://wallet/dapp/url está documentado por OKX (app 6.1.38+).
  const encoded = encodeURIComponent(url)
  const native = `wallet/dapp/url?dappUrl=${encoded}`
  if (isAndroid(ua)) {
    return androidIntent({
      path: native,
      scheme: 'okx',
      packageName: 'com.okx.wallet',
      fallbackUrl: PLAY.okx,
    })
  }
  const deeplink = `okx://${native}`
  return `https://web3.okx.com/download?deeplink=${encodeURIComponent(deeplink)}`
}

function bitgetDeepLink(url, ua) {
  // web3.bitget.com/en/docs/configuration/deeplink
  // Android solo documenta https://bkcode.vip?{params}
  const path = `?action=dapp&url=${encodeURIComponent(url)}`
  if (isAndroid(ua)) {
    return androidIntent({
      path: `bkcode.vip${path}`,
      scheme: 'https',
      packageName: 'com.bitkeep.wallet',
      fallbackUrl: PLAY.bitget,
    })
  }
  return `https://bkcode.vip${path}`
}

function phantomDeepLink(url, ua) {
  // docs.phantom.com: /ul/browse/<url>?ref=<ref> (ambos obligatorios y codificados)
  const encoded = encodeURIComponent(url)
  const path = `ul/browse/${encoded}?ref=${encoded}`
  if (isAndroid(ua)) {
    return androidIntent({
      path: `phantom.com/${path}`,
      scheme: 'https',
      packageName: 'app.phantom',
      fallbackUrl: PLAY.phantom,
    })
  }
  return `https://phantom.com/${path}`
}

function tokenPocketDeepLink(url, ua) {
  // docs de TokenPocket: esquema tpdapp://open?params={url, chain}
  const params = encodeURIComponent(JSON.stringify({ url, chain: 'ETH' }))
  const path = `open?params=${params}`
  if (isAndroid(ua)) {
    return androidIntent({
      path,
      scheme: 'tpdapp',
      packageName: 'vip.mytokenpocket',
      fallbackUrl: PLAY.tokenpocket,
    })
  }
  return `tpdapp://${path}`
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
