import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LAST_ACTIVE_TTL_MS,
  WALLET_REQUEST_TTL_MS,
  WC_KEEP_DATA_MS,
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

test('pestaña nueva con otra pestaña activa hace poco (<30 min): no borra nada y restaura en silencio la sesión ya aprobada', () => {
  const local = sharedLocal()
  markWalletConnectLastActive(NOW - 10 * 60_000, local)
  const tab2 = store()
  const r = guard(tab2, local)
  assert.equal(r.decision, 'resume')
  assert.equal(r.db, 0)
  assert.ok(local.getItem('wc@2:client:0.3//session'))
  assert.equal(readWalletConnectSessionActive(tab2).address, '', 'marca sin dirección: solo exige sesión vigente')
})

test('tras «Desconectar» (borra las marcas compartidas) una pestaña nueva NO restaura nada', async () => {
  const local = sharedLocal()
  markWalletConnectLastActive(NOW - 60_000, local)
  markWalletRequestSent(NOW - 60_000, local)
  blockWalletConnection()
  await disconnectWallet({ state: { connections: new Map() }, connectors: [] }, local, store(), 'user')
  const r = guard(store(), local)
  assert.equal(r.decision, 'clean')
  assert.equal(local.getItem('wagmi.store'), null)
})

test('pestaña nueva y todo viejo: limpia como antes y borra las marcas compartidas', () => {
  const local = sharedLocal()
  markWalletConnectLastActive(NOW - LAST_ACTIVE_TTL_MS - 1000, local)
  markWalletRequestSent(NOW - WC_KEEP_DATA_MS - 1000, local)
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

// ---- Caso de José 9:47: conectando en Trust, vuelve en una pestaña NUEVA -----
import { walletConnectMetadata } from './walletconnect.js'
import { WC_NO_REDIRECT_KEY, WC_NO_REDIRECT_TTL_MS, isWalletConnectRedirectEnabled } from './wcRedirectMode.js'

test('conectar en Trust: el emparejamiento deja la marca compartida y la pestaña nueva restaura (no borra)', () => {
  const local = sharedLocal()
  // La pestaña original, al empezar el emparejamiento (WalletSheet), escribe la marca compartida.
  markWalletRequestSent(NOW, local)
  // Trust abre foxycenter.org en una pestaña nueva ~40 s después.
  const nueva = store()
  const r = guard(nueva, local, NOW + 40_000)
  assert.equal(r.decision, 'resume')
  assert.equal(r.db, 0)
  assert.ok(local.getItem('wagmi.store'))
  assert.ok(readWalletConnectSessionActive(nueva), 'la pestaña nueva intentará restaurar la sesión aprobada')
})

test('sin marca (visita normal de otro día): sigue arrancando limpia y desconectada', () => {
  assert.equal(guard(store(), sharedLocal(), NOW + 3_600_000).decision, 'clean')
})

test('metadata de WalletConnect: por defecto sigue con redirect; en modo prueba se omite', () => {
  const on = walletConnectMetadata('https://foxycenter.org')
  assert.deepEqual(on.redirect, { native: 'https://foxycenter.org', universal: 'https://foxycenter.org' })
  const off = walletConnectMetadata('https://foxycenter.org', { redirect: false })
  assert.equal('redirect' in off, false)
  assert.equal(off.url, 'https://foxycenter.org')
})

test('?wcredirect=0 apaga el redirect 2 h en el navegador; ?wcredirect=1 lo vuelve a activar; vence solo', () => {
  const st = store()
  assert.equal(isWalletConnectRedirectEnabled('', st, NOW), true, 'por defecto activo')
  assert.equal(isWalletConnectRedirectEnabled('?wcredirect=0', st, NOW), false)
  assert.equal(st.getItem(WC_NO_REDIRECT_KEY), String(NOW + WC_NO_REDIRECT_TTL_MS))
  assert.equal(isWalletConnectRedirectEnabled('', st, NOW + 3_600_000), false, 'una pestaña nueva también')
  assert.equal(isWalletConnectRedirectEnabled('', st, NOW + WC_NO_REDIRECT_TTL_MS + 1000), true)
  assert.equal(st.getItem(WC_NO_REDIRECT_KEY), null)
  isWalletConnectRedirectEnabled('?wcredirect=0', st, NOW)
  assert.equal(isWalletConnectRedirectEnabled('?wcredirect=1', st, NOW), true)
})

test('pestaña nueva 6 min después de pedir la aprobación: restaura (ventana de 10 min)', () => {
  const local = sharedLocal()
  markWalletRequestSent(NOW - 6 * 60_000, local)
  const r = guard(store(), local)
  assert.equal(r.decision, 'resume')
  assert.equal(r.db ?? 0, 0)
})

test('pestaña nueva 15 min después de pedir la aprobación: no conecta, pero NO vacía WalletConnect', () => {
  const local = sharedLocal()
  markWalletRequestSent(NOW - 15 * 60_000, local)
  const r = guard(store(), local)
  assert.equal(r.decision, 'clean')
  assert.equal(r.kept, true)
  assert.equal(r.db ?? 0, 0, 'no se vacía la base: la otra pestaña / la aprobación la necesitan')
  assert.equal(local.getItem('wagmi.store'), null, 'igual no queda conexión pegada')
  assert.equal(readWalletRequestSent(local), NOW - 15 * 60_000)
})
