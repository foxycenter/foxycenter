import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WC_DEEPLINK_CHOICE_KEY,
  WC_WALLET_ID_KEY,
  deepLinkChoiceFor,
  forgetWalletConnectWallet,
  readWalletConnectWallet,
  rememberWalletConnectWallet,
  walletOpenLink,
} from './wcRequestRedirect.js'

const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

function memoryStorage() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
}

test('elección de deep link para WalletConnect (formato de Reown)', () => {
  assert.deepEqual(deepLinkChoiceFor('trust'), { href: 'trust://', name: 'Trust' })
  assert.equal(deepLinkChoiceFor('desconocida'), null)
})

test('se guarda al emparejar y se borra al desconectar', () => {
  const st = memoryStorage()
  assert.equal(rememberWalletConnectWallet('trust', st), true)
  assert.deepEqual(JSON.parse(st.getItem(WC_DEEPLINK_CHOICE_KEY)), { href: 'trust://', name: 'Trust' })
  assert.equal(readWalletConnectWallet(st), 'trust')
  forgetWalletConnectWallet(st)
  assert.equal(st.getItem(WC_DEEPLINK_CHOICE_KEY), null)
  assert.equal(st.getItem(WC_WALLET_ID_KEY), null)
})

test('escritorio (QR) no guarda deep link', () => {
  const st = memoryStorage()
  st.setItem(WC_DEEPLINK_CHOICE_KEY, '{"href":"trust://"}')
  assert.equal(rememberWalletConnectWallet(null, st), false)
  assert.equal(st.getItem(WC_DEEPLINK_CHOICE_KEY), null)
})

test('botón «Abrir Trust»: intent en Android Chrome, esquema en iPhone', () => {
  assert.equal(walletOpenLink('trust', ANDROID_CHROME), 'intent://wc#Intent;scheme=trust;package=com.wallet.crypto.trustapp;end')
  assert.equal(walletOpenLink('trust', IPHONE), 'trust://wc')
  assert.equal(walletOpenLink('nada', IPHONE), null)
})
