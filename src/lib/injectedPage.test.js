import { test } from 'node:test'
import assert from 'node:assert/strict'
import { walletBrowserIdForPage } from './injected.js'

const DESKTOP_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const TRUST_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Trust/Android'

test('escritorio con la extensión MetaMask: no es «navegador de billetera» (no auto-conectar)', () => {
  const metamask = { isMetaMask: true, request: async () => [] }
  assert.equal(walletBrowserIdForPage(DESKTOP_CHROME, metamask), null)
})

test('navegador dapp de Trust en el celular: sí se reconoce', () => {
  const trust = { isTrust: true, request: async () => [] }
  assert.equal(walletBrowserIdForPage(TRUST_ANDROID, trust), 'trust')
})
