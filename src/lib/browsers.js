// Detección de entorno para deep links de billeteras.
// El orden de la tabla importa: primero in-app / WebView, luego Firefox
// (no soporta intent://), luego el resto.

export function readUserAgent(ua) {
  if (ua) return String(ua)
  if (typeof navigator !== 'undefined') return navigator.userAgent || ''
  return ''
}

export function isAndroid(ua) {
  return /android/i.test(readUserAgent(ua))
}

export function isIOS(ua) {
  const text = readUserAgent(ua)
  return /iphone|ipad|ipod/i.test(text) || ( /macintosh/i.test(text) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)
}

export function isMobile(ua) {
  return isAndroid(ua) || isIOS(ua) || /mobile/i.test(readUserAgent(ua))
}

// Tabla de entornos. `test` se evalúa contra el UA. Los más específicos van primero.
export const BROWSER_TABLE = [
  { id: 'instagram', label: 'Instagram', kind: 'inapp', test: /Instagram/i },
  { id: 'facebook', label: 'Facebook', kind: 'inapp', test: /FBAN|FBAV|FB_IAB|FB4A|FBOS|FBIOS/i },
  { id: 'tiktok', label: 'TikTok', kind: 'inapp', test: /BytedanceWebview|musical_ly|\bTikTok\b|\bAweme/i },
  { id: 'whatsapp', label: 'WhatsApp', kind: 'inapp', test: /WhatsApp/i },
  { id: 'telegram', label: 'Telegram', kind: 'inapp', test: /Telegram/i },
  { id: 'x', label: 'X', kind: 'inapp', test: /TwitterAndroid|Twitter for iPhone|\bTwitter\//i },
  { id: 'grok', label: 'Grok', kind: 'inapp', test: /\bGrok\b|GrokBot/i },
  { id: 'trust-browser', label: 'Trust Wallet', kind: 'wallet', walletId: 'trust', test: /TrustWallet|\bTrust\//i },
  { id: 'metamask-browser', label: 'MetaMask', kind: 'wallet', walletId: 'metamask', test: /MetaMask/i },
  { id: 'coinbase-browser', label: 'Coinbase Wallet', kind: 'wallet', walletId: 'coinbase', test: /CoinbaseWallet/i },
  { id: 'okx-browser', label: 'OKX Wallet', kind: 'wallet', walletId: 'okx', test: /OKApp|\bOKX\//i },
  { id: 'bitget-browser', label: 'Bitget Wallet', kind: 'wallet', walletId: 'bitget', test: /BitKeep|\bBitget\//i },
  { id: 'tokenpocket-browser', label: 'TokenPocket', kind: 'wallet', walletId: 'tokenpocket', test: /TokenPocket/i },
  { id: 'firefox', label: 'Firefox', kind: 'browser', supportsIntent: false, test: /Firefox|FxiOS|Fennec/i },
  { id: 'samsung', label: 'Samsung Internet', kind: 'browser', supportsIntent: true, test: /SamsungBrowser/i },
  { id: 'edge', label: 'Edge', kind: 'browser', supportsIntent: true, test: /EdgA|EdgiOS|\bEdg\//i },
  { id: 'opera', label: 'Opera', kind: 'browser', supportsIntent: true, test: /\bOPR\/|\bOPT\/|\bOPX\/|Opera/i },
  { id: 'brave', label: 'Brave', kind: 'browser', supportsIntent: true, test: /Brave/i },
  { id: 'miui', label: 'Navegador Xiaomi', kind: 'browser', supportsIntent: true, test: /MiuiBrowser|XiaoMi\/|MiBrowser/i },
  { id: 'chrome-ios', label: 'Chrome', kind: 'browser', supportsIntent: false, test: /CriOS/i },
  { id: 'chrome', label: 'Chrome', kind: 'browser', supportsIntent: true, test: /Chrome|CriOS/i },
  { id: 'safari', label: 'Safari', kind: 'browser', supportsIntent: false, test: /Safari/i },
]

// WebView de Android: "; wv)" o el patrón Version/X.X Chrome/ (Chrome real no lleva Version/).
export function isAndroidWebView(ua) {
  const text = readUserAgent(ua)
  if (!isAndroid(text)) return false
  if (/;\s*wv\)/i.test(text)) return true
  if (/Version\/[\d.]+ Chrome\//i.test(text) && !/SamsungBrowser|EdgA|\bOPR\/|Firefox|Brave|MiuiBrowser/i.test(text)) {
    return true
  }
  return false
}

export function matchBrowserRow(ua) {
  const text = readUserAgent(ua)
  return BROWSER_TABLE.find((row) => row.test.test(text)) ?? null
}

function runtimeLooksLikeCustomTab() {
  if (typeof window === 'undefined') return false
  if (!isAndroid()) return false
  if (window.locationbar && window.locationbar.visible === false) return true
  return false
}

export function detectEnvironment(ua) {
  const text = readUserAgent(ua)
  const os = isIOS(text) ? 'ios' : isAndroid(text) ? 'android' : 'desktop'
  const webView = isAndroidWebView(text)
  const row = matchBrowserRow(text)
  const customTab = !webView && !row?.kind && runtimeLooksLikeCustomTab()
    ? true
    : !webView && row?.id === 'chrome' && runtimeLooksLikeCustomTab()

  let kind = 'browser'
  let id = row?.id
  let label = row?.label
  let supportsIntent = false
  let walletId = row?.walletId ?? null

  if (webView || (row && row.kind === 'inapp') || customTab) {
    kind = 'inapp'
    if (webView && (!row || row.kind === 'browser')) {
      id = id || 'webview'
      label = label || 'navegador interno'
    }
    if (customTab && kind === 'inapp' && (!row || row.id === 'chrome')) {
      id = 'custom-tab'
      label = 'navegador interno'
    }
    supportsIntent = false
  } else if (row && row.kind === 'wallet') {
    kind = 'wallet'
    supportsIntent = false
  } else if (row) {
    kind = 'browser'
    supportsIntent = os === 'android' && row.supportsIntent === true
    if (row.id === 'safari' && os !== 'ios') {
      // "Safari" también aparece en el UA de Chrome. Si no es iOS, es Chrome-like.
      if (isAndroid(text) && /Chrome/i.test(text)) {
        id = 'chrome'
        label = 'Chrome'
        supportsIntent = true
      }
    }
  } else if (os === 'android') {
    id = 'android-browser'
    label = 'Navegador Android'
    supportsIntent = true
  } else if (os === 'ios') {
    id = 'safari'
    label = 'Safari'
    supportsIntent = false
  } else {
    id = 'desktop'
    label = 'Escritorio'
    supportsIntent = false
  }

  if (!id) {
    id = os === 'ios' ? 'safari' : os === 'android' ? 'android-browser' : 'desktop'
    label = label || id
  }

  const deepLink = kind === 'inapp'
    ? 'blocked'
    : os === 'ios'
      ? 'universal'
      : os === 'android' && supportsIntent
        ? 'intent'
        : os === 'android'
          ? 'scheme'
          : 'universal'

  return {
    id,
    label: label || id,
    os,
    kind,
    supportsIntent,
    deepLink,
    walletId,
    webView,
  }
}

export function linkStrategy(ua) {
  return detectEnvironment(ua).deepLink
}

export function isInAppBrowser(ua) {
  return detectEnvironment(ua).kind === 'inapp'
}

// Intent para salir del WebView / Custom Tab y abrir la URL en Chrome.
// Sin S.browser_fallback_url: si no hay Chrome, no queremos volver a cargar
// una web dentro del mismo visor interno.
export function openInChromeHref(url) {
  const raw = String(url || '')
  const path = raw.replace(/^https?:\/\//i, '')
  return `intent://${path}#Intent;scheme=https;package=com.android.chrome;end`
}

export function androidIntent({ path, scheme, packageName, fallbackUrl }) {
  const parts = [`scheme=${scheme}`, `package=${packageName}`]
  if (fallbackUrl) parts.push(`S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`)
  return `intent://${path}#Intent;${parts.join(';')};end`
}

export async function copyText(text) {
  const value = String(text || '')
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // sigue el respaldo
  }
  try {
    if (typeof document === 'undefined') return false
    const el = document.createElement('textarea')
    el.value = value
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.top = '0'
    el.style.left = '0'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.focus()
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

// Indicadores de que ya estamos dentro del navegador dapp de una billetera.
const WALLET_PROVIDER_HINTS = [
  { id: 'trust', flags: ['isTrust', 'isTrustWallet'] },
  { id: 'okx', flags: ['isOkxWallet', 'isOKExWallet'] },
  { id: 'bitget', flags: ['isBitKeep', 'isBitget', 'isBitGet'] },
  { id: 'tokenpocket', flags: ['isTokenPocket'] },
  { id: 'coinbase', flags: ['isCoinbaseWallet', 'isCoinbaseBrowser'] },
  // MetaMask al final: otras apps a veces ponen isMetaMask = true.
  { id: 'metamask', flags: ['isMetaMask'], exclude: ['isTrust', 'isTrustWallet', 'isOkxWallet', 'isOKExWallet', 'isBitKeep', 'isBitget', 'isTokenPocket', 'isCoinbaseWallet', 'isBraveWallet', 'isRabby'] },
]

function providerList(ethereum) {
  if (!ethereum) return []
  if (Array.isArray(ethereum.providers) && ethereum.providers.length) return ethereum.providers
  return [ethereum]
}

export function detectWalletDappBrowser(ua, ethereum) {
  const env = detectEnvironment(ua)
  if (env.kind === 'wallet' && env.walletId) return env.walletId

  const providers = providerList(ethereum)
  for (const hint of WALLET_PROVIDER_HINTS) {
    const hit = providers.some((provider) => {
      if (!provider) return false
      if (hint.exclude && hint.exclude.some((flag) => provider[flag])) return false
      return hint.flags.some((flag) => provider[flag])
    })
    if (hit) return hint.id
  }
  return null
}
