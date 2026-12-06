import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LAST_ACTIVE_TTL_MS,
  WALLET_REQUEST_TTL_MS,
  WC_LAST_ACTIVE_KEY,
  WC_WALLET_REQUEST_KEY,
  clearWalletRequestSent,
  disconnectWallet,
  guardWalletSession,
  markWalletConnectLastActive,
  markWalletRequestSent,
  readWalletConnectSessionActive,
  readWalletRequestSent,
  repairProviderAccounts,
} from './walletConnectResume.js'
import { blockWalletConnection } from './connectGate.js'
import { SIGN_RETRY_MESSAGE, isWalletTransportError, translateError, CANCELLED_MESSAGE } from './errors.js'

function store(initial = {}) {
  const m = new Map(Object.entries(initial))
  return {
    get length() { return m.size },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
}
const NOW = 1_800_000_000_000
const sharedLocal = () => store({
  'wagmi.store': '{"state":{}}',
  'wc@2:client:0.3//session': '[]',
})
function guard(session, local, now = NOW) {
  let db = 0
  const r = guardWalletSession({ session, local, now, deleteWalletConnectDb: async () => { db += 1 } })
  return { ...r, db }
}

test('pestaña NUEVA abierta por la billetera justo tras pedir la firma: restaura, no borra', () => {
  const local = sharedLocal()
  markWalletRequestSent(NOW - 40_000, local)
  const tab2 = store()
  const r = guard(tab2, local)
  assert.equal(r.decision, 'resume')
  assert.equal(r.db, 0, 'no se borra IndexedDB (bloquearía a la otra pestaña)')
  assert.ok(local.getItem('wagmi.store'))
  const active = readWalletConnectSessionActive(tab2)
  assert.equal(active.address, '', 'marca sin dirección: solo exige sesión vigente')
})

test('pestaña nueva con otra pestaña activa hace poco: no borra nada y NO restaura', () => {
  const local = sharedLocal()
  markWalletConnectLastActive(NOW - 10 * 60_000, local)
  const tab2 = store()
  const r = guard(tab2, local)
  assert.equal(r.decision, 'keep')
  assert.equal(r.db, 0)
  assert.ok(local.getItem('wc@2:client:0.3//session'))
  assert.equal(readWalletConnectSessionActive(tab2), null, 'no se marca para restaurar')
})

test('pestaña nueva y todo viejo: limpia como antes y borra las marcas compartidas', () => {
  const local = sharedLocal()
  markWalletConnectLastActive(NOW - LAST_ACTIVE_TTL_MS - 1000, local)
  markWalletRequestSent(NOW - WALLET_REQUEST_TTL_MS - 1000, local)
  const r = guard(store(), local)
  assert.equal(r.decision, 'clean')
  assert.equal(r.db, 1)
  assert.equal(local.getItem('wagmi.store'), null)
  assert.equal(local.getItem(WC_LAST_ACTIVE_KEY), null)
  assert.equal(local.getItem(WC_WALLET_REQUEST_KEY), null)
})

test('marca de petición del futuro no cuenta', () => {
  const local = sharedLocal()
  markWalletRequestSent(NOW + 10 * 60_000, local)
  assert.equal(guard(store(), local).decision, 'clean')
})

test('las marcas compartidas solo guardan la hora (sin dirección ni sesión)', () => {
  const local = store()
  markWalletRequestSent(NOW, local)
  markWalletConnectLastActive(NOW, local)
  assert.equal(local.getItem(WC_WALLET_REQUEST_KEY), String(NOW))
  assert.equal(local.getItem(WC_LAST_ACTIVE_KEY), String(NOW))
  assert.equal(readWalletRequestSent(local), NOW)
  clearWalletRequestSent(local)
  assert.equal(readWalletRequestSent(local), null)
})

test('Desconectar a propósito borra las marcas compartidas: ninguna pestaña restaura', async () => {
  const local = sharedLocal()
  markWalletRequestSent(NOW, local)
  markWalletConnectLastActive(NOW, local)
  await disconnectWallet({ state: { connections: new Map(), current: null }, connectors: [] }, local, store(), 'test')
  assert.equal(local.getItem(WC_WALLET_REQUEST_KEY), null)
  assert.equal(local.getItem(WC_LAST_ACTIVE_KEY), null)
  assert.equal(guard(store(), local).decision, 'clean')
  blockWalletConnection()
})

test('repairProviderAccounts: sesión viva sin cuentas en la red actual → repone desde la sesión', () => {
  const addr = '0xabc0000000000000000000000000000000000001'
  const provider = {
    session: { namespaces: { eip155: { accounts: [`eip155:56:${addr}`, `eip155:1:${addr}`] } } },
    accounts: [],
    chainId: 1,
  }
  assert.equal(repairProviderAccounts(provider), true)
  assert.deepEqual(provider.accounts, [addr])
  assert.equal(provider.chainId, 1)
  // Red actual sin cuentas: toma la primera red con cuentas.
  const p2 = { session: provider.session, accounts: [], chainId: 8453 }
  assert.equal(repairProviderAccounts(p2), true)
  assert.equal(p2.chainId, 56)
  // Ya tiene cuentas o no hay sesión: no toca nada.
  assert.equal(repairProviderAccounts({ ...provider, accounts: [addr] }), false)
  assert.equal(repairProviderAccounts({ accounts: [] }), false)
  assert.equal(repairProviderAccounts(null), false)
})

test('errores del canal WalletConnect: «No se pudo firmar, intenta de nuevo», no desconexión', () => {
  for (const m of ['No matching key. session topic doesn\'t exist: x', 'Missing or invalid. request() session topic', 'Request expired. Please try again.', 'WebSocket connection closed abnormally']) {
    assert.equal(isWalletTransportError(new Error(m)), true, m)
    assert.equal(translateError(new Error(m)), SIGN_RETRY_MESSAGE, m)
  }
  // El rechazo del usuario sigue siendo «Cancelaste».
  assert.equal(translateError(Object.assign(new Error('User rejected the request.'), { code: 4001 })), CANCELLED_MESSAGE)
  assert.equal(isWalletTransportError(new Error('insufficient funds')), false)
})
