import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldConnectWithConnector } from './injected.js'

const mm6963 = { id: 'io.metamask', type: 'injected' }

test('extensión descubierta por EIP-6963 en el navegador normal: conecta con SU conector (no con window.ethereum)', () => {
  assert.equal(shouldConnectWithConnector({ connector: mm6963 }), true)
})

test('dentro de una billetera (navegador dapp): se conserva el flujo anterior', () => {
  assert.equal(shouldConnectWithConnector({ connector: mm6963, inThisWallet: true }), false)
  assert.equal(shouldConnectWithConnector({ connector: mm6963, walletBrowserId: 'metamask' }), false)
})

test('conector genérico «injected», WalletConnect o sin conector: flujo anterior', () => {
  assert.equal(shouldConnectWithConnector({ connector: { id: 'injected', type: 'injected' } }), false)
  assert.equal(shouldConnectWithConnector({ connector: { id: 'walletConnect', type: 'walletConnect' } }), false)
  assert.equal(shouldConnectWithConnector({}), false)
  assert.equal(shouldConnectWithConnector(), false)
})
