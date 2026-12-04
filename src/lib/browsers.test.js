import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  detectEnvironment,
  isAndroidWebView,
  isInAppBrowser,
  linkStrategy,
  openInChromeHref,
} from './browsers.js'
import { KNOWN_WALLETS, PLAY } from './wallets.js'
import { detectWalletDappBrowser, getRequestProvider, identifyProvider, mustUseInjectedPath, requestAccounts, waitForInjectedWallet, withConnectParam } from './injected.js'

const PAGE = 'https://deploy-preview-2--foxycenter.netlify.app'

export const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
  brave: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36 Brave/131',
  opera: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.6613.127 Mobile Safari/537.36 OPR/85.0.4341.74809',
  miui: 'Mozilla/5.0 (Linux; U; Android 14; es-es; 2201116SG Build/UKQ1.230917.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.119 Mobile Safari/537.36 XiaoMi/MiuiBrowser/14.10.1-gn',
  edge: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36 EdgA/131.0.2903.87',
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.154 Mobile/15E148 Safari/604.1',
  webview: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36',
  instagram: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36 Instagram 172.0.0.42.104 Android',
  facebook: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/10.0.0.1.100;]',
  tiktok: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 musical_ly_37.0.3 BytedanceWebview/d8a1c0fa',
  whatsapp: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36 WhatsApp/2.24.24.76',
  telegram: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36 Telegram-Android/11.2.3',
  twitter: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36 TwitterAndroid',
  grok: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 Grok/1.0',
  iosInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 172.0.0.30.108',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  trustWebview: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 Trust/2.0',
}

const INTENT_BROWSERS = ['androidChrome', 'samsung', 'brave', 'opera', 'miui', 'edge']
const UNIVERSAL_BROWSERS = ['iosSafari', 'iosChrome', 'desktop']
const INAPP = ['webview', 'instagram', 'facebook', 'tiktok', 'whatsapp', 'telegram', 'twitter', 'grok', 'iosInstagram']

function href(id, ua) {
  const wallet = KNOWN_WALLETS.find((w) => w.id === id)
  return wallet.deepLink(PAGE, ua)
}

describe('detectEnvironment', () => {
  it('detects Android Chrome and uses intent', () => {
    const env = detectEnvironment(UA.androidChrome)
    assert.equal(env.id, 'chrome')
    assert.equal(env.os, 'android')
    assert.equal(env.kind, 'browser')
    assert.equal(env.deepLink, 'intent')
    assert.equal(env.supportsIntent, true)
  })

  it('detects Samsung, Brave, Opera, Xiaomi and Edge as intent-capable', () => {
    for (const key of INTENT_BROWSERS) {
      assert.equal(linkStrategy(UA[key]), 'intent', key)
    }
  })

  it('uses scheme (not intent) on Firefox Android', () => {
    const env = detectEnvironment(UA.firefox)
    assert.equal(env.id, 'firefox')
    assert.equal(env.supportsIntent, false)
    assert.equal(env.deepLink, 'scheme')
  })

  it('uses universal links only on iOS Safari and iOS Chrome', () => {
    for (const key of UNIVERSAL_BROWSERS) {
      if (key === 'desktop') {
        assert.equal(linkStrategy(UA[key]), 'universal')
        continue
      }
      const env = detectEnvironment(UA[key])
      assert.equal(env.os, 'ios', key)
      assert.equal(env.deepLink, 'universal', key)
    }
  })

  it('detects Android WebView via ; wv) and Version/ Chrome', () => {
    assert.equal(isAndroidWebView(UA.webview), true)
    assert.equal(isAndroidWebView(UA.androidChrome), false)
    assert.equal(isAndroidWebView(UA.tiktok), true)
    assert.equal(isInAppBrowser(UA.webview), true)
    assert.equal(detectEnvironment(UA.webview).deepLink, 'blocked')
  })

  it('detects in-app browsers by UA', () => {
    for (const key of INAPP) {
      assert.equal(isInAppBrowser(UA[key]), true, key)
      assert.equal(linkStrategy(UA[key]), 'blocked', key)
    }
  })

  it('treats Trust dapp WebView as a wallet, not an in-app browser', () => {
    const env = detectEnvironment(UA.trustWebview)
    assert.equal(env.kind, 'wallet')
    assert.equal(env.walletId, 'trust')
    assert.equal(isInAppBrowser(UA.trustWebview), false)
    assert.notEqual(env.deepLink, 'blocked')
  })
})

describe('openInChromeHref', () => {
  it('builds a Chrome intent without a website fallback', () => {
    const hrefChrome = openInChromeHref(PAGE)
    assert.equal(
      hrefChrome,
      'intent://deploy-preview-2--foxycenter.netlify.app#Intent;scheme=https;package=com.android.chrome;end',
    )
    assert.equal(hrefChrome.includes('S.browser_fallback_url'), false)
    assert.equal(hrefChrome.includes('trustwallet.com'), false)
  })
})


describe('withConnectParam', () => {
  it('adds ?connect=trust without dropping the origin', () => {
    assert.equal(withConnectParam(PAGE, 'trust'), 'https://deploy-preview-2--foxycenter.netlify.app/?connect=trust')
  })
})

describe('injected provider detection', () => {
  it('recognizes Trust via isTrust / isTrustWallet', () => {
    assert.equal(identifyProvider({ isTrust: true }), 'trust')
    assert.equal(identifyProvider({ isTrustWallet: true }), 'trust')
    assert.equal(detectWalletDappBrowser(UA.androidChrome, { isTrust: true }), 'trust')
  })

  it('waitForInjectedWallet resolves when Trust is already injected', async () => {
    const result = await waitForInjectedWallet({ timeout: 50, ethereum: { isTrust: true, isTrustWallet: true } })
    assert.equal(result.id, 'trust')
    assert.equal(result.provider.isTrust, true)
  })

  it('requestAccounts calls eth_requestAccounts on the provider', async () => {
    const calls = []
    const provider = {
      isTrust: true,
      request: async (args) => {
        calls.push(args)
        return ['0xabc']
      },
    }
    const accounts = await requestAccounts(provider)
    assert.deepEqual(accounts, ['0xabc'])
    assert.deepEqual(calls, [{ method: 'eth_requestAccounts' }])
    assert.equal(identifyProvider(getRequestProvider('trust', provider)), 'trust')
  })

  it('requestAccounts surfaces a visible error when request is missing', async () => {
    await assert.rejects(() => requestAccounts({ isTrust: true }), /no permite pedir cuentas|No se encontró/i)
  })
})

describe('deep link hrefs per user agent', () => {
  it('Trust on Android Chrome uses https app link + package, Play Store fallback only', () => {
    const value = href('trust', UA.androidChrome)
    const encoded = encodeURIComponent(withConnectParam(PAGE, 'trust'))
    assert.match(value, /^intent:\/\//)
    assert.ok(value.includes(`link.trustwallet.com/open_url?coin_id=60&url=${encoded}`))
    assert.ok(value.includes('connect%3Dtrust') || value.includes('connect=trust'))
    assert.match(value, /scheme=https/)
    assert.match(value, /package=com\.wallet\.crypto\.trustapp/)
    assert.match(value, /S\.browser_fallback_url=https%3A%2F%2Fplay\.google\.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom\.wallet\.crypto\.trustapp/)
    assert.equal(value.includes('trustwallet.com/download'), false)
    assert.equal(value.includes('S.browser_fallback_url=https%3A%2F%2Ftrustwallet.com'), false)
  })

  it('Trust on Firefox Android uses the trust:// scheme, not intent://', () => {
    const value = href('trust', UA.firefox)
    assert.equal(value, `trust://open_url?coin_id=60&url=${encodeURIComponent(withConnectParam(PAGE, 'trust'))}`)
    assert.equal(value.startsWith('intent://'), false)
  })

  it('Trust on iOS uses the official universal link only', () => {
    for (const key of ['iosSafari', 'iosChrome']) {
      const value = href('trust', UA[key])
      assert.equal(value, `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(withConnectParam(PAGE, 'trust'))}`)
    }
  })

  it('MetaMask, Coinbase, OKX, Bitget, Phantom, TokenPocket follow the same strategy table', () => {
    const target = (id) => withConnectParam(PAGE, id)
    const encoded = (id) => encodeURIComponent(target(id))
    const stripped = (id) => target(id).replace(/^https?:\/\//, '')

    const chrome = {
      metamask: `intent://link.metamask.io/dapp/${stripped('metamask')}#Intent;scheme=https;package=io.metamask;S.browser_fallback_url=${encodeURIComponent(PLAY.metamask)};end`,
      coinbase: `intent://go.cb-w.com/dapp?cb_url=${encoded('coinbase')}#Intent;scheme=https;package=org.toshi;S.browser_fallback_url=${encodeURIComponent(PLAY.coinbase)};end`,
      okx: `intent://wallet/dapp/url?dappUrl=${encoded('okx')}#Intent;scheme=okx;package=com.okx.wallet;S.browser_fallback_url=${encodeURIComponent(PLAY.okx)};end`,
      bitget: `intent://bkcode.vip?action=dapp&url=${encoded('bitget')}#Intent;scheme=https;package=com.bitkeep.wallet;S.browser_fallback_url=${encodeURIComponent(PLAY.bitget)};end`,
      phantom: `intent://phantom.com/ul/browse/${encoded('phantom')}?ref=${encoded('phantom')}#Intent;scheme=https;package=app.phantom;S.browser_fallback_url=${encodeURIComponent(PLAY.phantom)};end`,
      tokenpocket: `intent://open?params=${encodeURIComponent(JSON.stringify({ url: target('tokenpocket'), chain: 'ETH' }))}#Intent;scheme=tpdapp;package=vip.mytokenpocket;S.browser_fallback_url=${encodeURIComponent(PLAY.tokenpocket)};end`,
    }
    for (const [id, expected] of Object.entries(chrome)) {
      assert.equal(href(id, UA.androidChrome), expected, id + ' chrome')
    }

    assert.equal(href('metamask', UA.firefox), `metamask://dapp/${stripped('metamask')}`)
    assert.equal(href('okx', UA.firefox), `okx://wallet/dapp/url?dappUrl=${encoded('okx')}`)
    assert.equal(href('bitget', UA.firefox), `bitkeep://bkconnect?action=dapp&url=${encoded('bitget')}`)
    assert.equal(href('tokenpocket', UA.firefox), `tpdapp://open?params=${encodeURIComponent(JSON.stringify({ url: target('tokenpocket'), chain: 'ETH' }))}`)
    assert.equal(href('coinbase', UA.firefox), `https://go.cb-w.com/dapp?cb_url=${encoded('coinbase')}`)
    assert.equal(href('phantom', UA.firefox), `https://phantom.com/ul/browse/${encoded('phantom')}?ref=${encoded('phantom')}`)

    assert.equal(href('metamask', UA.iosSafari), `https://link.metamask.io/dapp/${stripped('metamask')}`)
    assert.equal(href('coinbase', UA.iosSafari), `https://go.cb-w.com/dapp?cb_url=${encoded('coinbase')}`)
  })
})

describe('dentro de Trust / WebView nunca se usa deep link', () => {
  const trustAndroidWebView = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36'
  const trustAndroidToken = 'Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.144 Mobile Safari/537.36 Trust/8.2.1'

  it('WebView Android ("; wv)") sin token Trust usa la ruta inyectada', () => {
    assert.equal(mustUseInjectedPath({ ua: trustAndroidWebView }), true)
  })

  it('WebView Android de Trust con token Trust usa la ruta inyectada', () => {
    assert.equal(detectEnvironment(trustAndroidToken).kind, 'wallet')
    assert.equal(mustUseInjectedPath({ ua: trustAndroidToken }), true)
  })

  it('en WebView el deep link de Trust no es un https universal (link.trustwallet.com -> trustwallet.com)', () => {
    const value = href('trust', trustAndroidWebView)
    assert.equal(value.startsWith('https://'), false)
    assert.equal(value.startsWith('trust://'), true)
  })

  it('Chrome Android y escritorio siguen usando deep link (sin cambios)', () => {
    assert.equal(mustUseInjectedPath({ ua: UA.androidChrome }), false)
    assert.equal(mustUseInjectedPath({ ua: UA.desktop }), false)
    assert.match(href('trust', UA.androidChrome), /^intent:\/\//)
  })
})
