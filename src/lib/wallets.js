// Catálogo de billeteras EVM. Los deep links solo usan formatos documentados
// por el fabricante; si no hay uno fiable, la fila ofrece "Instalar".

export function appUrl() {
  if (typeof window === 'undefined') return 'https://foxycenter.org'
  const host = window.location.hostname
  if (host === 'foxycenter.org' || host === 'www.foxycenter.org') return 'https://foxycenter.org'
  return `${window.location.origin}${window.location.pathname.replace(/\/$/, '') || ''}`
}

function metamaskDeepLink(url) {
  // docs.metamask.io: https://link.metamask.io/dapp/{host+path} (sin esquema)
  return `https://link.metamask.io/dapp/${String(url).replace(/^https?:\/\//, '')}`
}

function trustDeepLink(url) {
  // developer.trustwallet.com: open_url, coin_id 60 = Ethereum
  return `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url)}`
}

function coinbaseDeepLink(url) {
  // Enlace universal oficial de Coinbase Wallet para abrir un dapp
  return `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url)}`
}

function okxDeepLink(url) {
  // Formato de las páginas oficiales de descarga Web3 de OKX
  const deeplink = `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`
  return `https://web3.okx.com/download?deeplink=${encodeURIComponent(deeplink)}`
}

function bitgetDeepLink(url) {
  // web3.bitget.com/en/docs/configuration/deeplink
  return `https://bkcode.vip?action=dapp&url=${encodeURIComponent(url)}`
}

function phantomDeepLink(url) {
  // docs.phantom.com: /ul/browse/<url>?ref=<ref> (ambos obligatorios y codificados)
  const encoded = encodeURIComponent(url)
  return `https://phantom.com/ul/browse/${encoded}?ref=${encoded}`
}

function tokenPocketDeepLink(url) {
  // docs de TokenPocket: esquema tpdapp://open?params={url, chain}
  const params = JSON.stringify({ url, chain: 'ETH' })
  return `tpdapp://open?params=${encodeURIComponent(params)}`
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
