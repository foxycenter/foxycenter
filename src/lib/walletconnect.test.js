import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  REOWN_PROJECT_ID,
  WALLETCONNECT_ORIGIN_FALLBACK,
  supportsWalletConnectLink,
  walletConnectDeepLink,
  walletConnectMetadata,
  walletConnectOrigin,
  wcLinkFromBase,
} from './walletconnect.js'

const URI = 'wc:7f6e5d4c3b2a1908@2?relay-protocol=irn&symKey=587d5484ce2a2a6ee3ba1962fdd7e858'
const ENC = encodeURIComponent(URI)

const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Safari/537.36',
}

describe('WalletConnect deep links', () => {
  it('usa el Project ID público de Reown', () => {
    assert.equal(REOWN_PROJECT_ID, '0b9b4003a193cbbb96ff6ef31dfe8b5c')
  })

  it('codifica el URI una sola vez', () => {
    assert.equal(wcLinkFromBase('trust://', URI), `trust://wc?uri=${ENC}`)
    assert.equal(wcLinkFromBase('okex://main', URI), `okex://main/wc?uri=${ENC}`)
    assert.equal(wcLinkFromBase('bnc://app.binance.com/cedefi/', URI), `bnc://app.binance.com/cedefi/wc?uri=${ENC}`)
  })

  it('Trust en Android Chrome: intent al paquete de Trust, sin respaldo web', () => {
    const href = walletConnectDeepLink('trust', URI, UA.androidChrome)
    assert.equal(href, `intent://wc?uri=${ENC}#Intent;scheme=trust;package=com.wallet.crypto.trustapp;end`)
    assert.equal(href.includes('trustwallet.com'), false)
    assert.equal(href.includes('S.browser_fallback_url'), false)
    assert.equal(href.includes('open_url'), false)
  })

  it('Trust en Samsung Internet también usa intent', () => {
    assert.match(walletConnectDeepLink('trust', URI, UA.samsung), /^intent:\/\/wc\?uri=.*scheme=trust;package=com\.wallet\.crypto\.trustapp;end$/)
  })

  it('Trust en Firefox Android e iOS usa el esquema trust://', () => {
    assert.equal(walletConnectDeepLink('trust', URI, UA.firefox), `trust://wc?uri=${ENC}`)
    assert.equal(walletConnectDeepLink('trust', URI, UA.iosSafari), `trust://wc?uri=${ENC}`)
  })

  it('MetaMask, OKX, Bitget y otras billeteras usan su enlace nativo WC', () => {
    assert.equal(
      walletConnectDeepLink('metamask', URI, UA.androidChrome),
      `intent://wc?uri=${ENC}#Intent;scheme=metamask;package=io.metamask;end`,
    )
    assert.equal(walletConnectDeepLink('metamask', URI, UA.iosSafari), `metamask://wc?uri=${ENC}`)
    assert.equal(
      walletConnectDeepLink('okx', URI, UA.androidChrome),
      `intent://main/wc?uri=${ENC}#Intent;scheme=okex;package=com.okx.wallet;end`,
    )
    assert.equal(walletConnectDeepLink('bitget', URI, UA.firefox), `bitkeep://wc?uri=${ENC}`)
    assert.equal(walletConnectDeepLink('rainbow', URI, UA.iosSafari), `rainbow://wc?uri=${ENC}`)
    assert.equal(walletConnectDeepLink('zerion', URI, UA.iosSafari), `zerion://wc?uri=${ENC}`)
    assert.equal(walletConnectDeepLink('safepal', URI, UA.iosSafari), `safepalwallet://wc?uri=${ENC}`)
    assert.equal(walletConnectDeepLink('tokenpocket', URI, UA.iosSafari), `tpoutside://wc?uri=${ENC}`)
    assert.equal(walletConnectDeepLink('binance', URI, UA.androidChrome), `bnc://app.binance.com/cedefi/wc?uri=${ENC}`)
  })

  it('Coinbase usa su App Link go.cb-w.com/wc dirigido al paquete en Android', () => {
    assert.equal(
      walletConnectDeepLink('coinbase', URI, UA.androidChrome),
      `intent://go.cb-w.com/wc?uri=${ENC}#Intent;scheme=https;package=org.toshi;end`,
    )
    assert.equal(walletConnectDeepLink('coinbase', URI, UA.iosSafari), `https://go.cb-w.com/wc?uri=${ENC}`)
  })

  it('Phantom (sin enlace WC) y URI vacío devuelven null (se muestra el QR)', () => {
    assert.equal(supportsWalletConnectLink('phantom'), false)
    assert.equal(walletConnectDeepLink('phantom', URI, UA.androidChrome), null)
    assert.equal(walletConnectDeepLink('trust', '', UA.androidChrome), null)
  })

  it('ningún enlace WC apunta a trustwallet.com', () => {
    for (const id of ['trust', 'metamask', 'okx', 'bitget', 'coinbase', 'rainbow', 'zerion', 'safepal', 'tokenpocket', 'binance']) {
      for (const ua of Object.values(UA)) {
        const href = walletConnectDeepLink(id, URI, ua)
        assert.ok(href, id)
        assert.equal(/trustwallet\.com/.test(href), false, `${id}`)
      }
    }
  })
})

describe('metadata de WalletConnect (a dónde vuelve la billetera)', () => {
  it('en producción usa https://foxycenter.org', () => {
    const origin = walletConnectOrigin({ origin: 'https://foxycenter.org' })
    const meta = walletConnectMetadata(origin)
    assert.equal(origin, 'https://foxycenter.org')
    assert.equal(meta.url, 'https://foxycenter.org')
    assert.equal(meta.redirect.universal, 'https://foxycenter.org')
    assert.equal(meta.redirect.native, 'https://foxycenter.org')
    assert.equal(meta.icons[0], 'https://foxycenter.org/brand/foxy-head-180.png')
  })

  it('en la vista previa usa ese origen, no el de producción', () => {
    const preview = 'https://deploy-preview-4--foxycenter.netlify.app'
    const meta = walletConnectMetadata(walletConnectOrigin({ origin: preview }))
    assert.equal(meta.url, preview)
    assert.equal(meta.redirect.universal, preview)
    assert.equal(meta.redirect.native, preview)
    assert.equal(meta.icons[0], `${preview}/brand/foxy-head-180.png`)
    assert.equal(meta.url.includes('foxycenter.org') && !meta.url.includes('netlify'), false)
  })

  it('sin window (pruebas o SSR) usa el respaldo de producción', () => {
    assert.equal(walletConnectOrigin(null), WALLETCONNECT_ORIGIN_FALLBACK)
    assert.equal(walletConnectOrigin({ origin: '' }), WALLETCONNECT_ORIGIN_FALLBACK)
    assert.equal(walletConnectMetadata().url, WALLETCONNECT_ORIGIN_FALLBACK)
  })
})
