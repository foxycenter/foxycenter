import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WC_PENDING_KEY,
  decideSessionRestore,
  disconnectWallet,
  guardWalletSession,
  markWalletConnectPairingStarted,
  purgeLegacyPairingMarker,
  readWalletConnectPairingStarted,
} from './walletConnectResume.js'
import { blockWalletConnection } from './connectGate.js'

function store(initial = {}) {
  const m = new Map(Object.entries(initial))
  return {
    get length() { return m.size },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    keys: () => [...m.keys()],
  }
}

const NOW = 1_800_000_000_000
// Lo que deja una sesión Trust aprobada en una visita anterior.
const staleLocal = () => store({
  'wagmi.store': '{"state":{"current":"wc","connections":{}}}',
  'wagmi.recentConnectorId': '"walletConnect"',
  'wagmi.walletConnect.requestedChains': '[1]',
  'wagmi.injected.disconnected': 'true',
  'wc@2:client:0.3//session': '[{"topic":"t","expiry":9999999999}]',
  'wc@2:core:0.3//keychain': '{}',
  'WALLETCONNECT_DEEPLINK_CHOICE': '{"href":"trust://"}',
  'foxyswap.wc.walletId': 'trust',
  'foxyswap.orders': 'keep',
})

function guard({ session, local, now = NOW }) {
  let dbDeleted = 0
  const out = guardWalletSession({ session, local, now, deleteWalletConnectDb: async () => { dbDeleted += 1 } })
  return { ...out, dbDeleted }
}

test('visita nueva con sesión WalletConnect vieja: queda desconectado y se limpia todo', () => {
  const local = staleLocal()
  const session = store() // pestaña nueva: sin marca
  const r = guard({ session, local })
  assert.equal(r.decision, 'clean')
  assert.equal(r.dbDeleted, 1, 'se pide borrar IndexedDB de WalletConnect')
  assert.deepEqual(local.keys().sort(), ['foxyswap.orders', 'wagmi.injected.disconnected'].sort())
})

test('regreso desde la billetera con marca vigente de esta pestaña: se conserva y se retoma', () => {
  const local = staleLocal()
  const session = store()
  markWalletConnectPairingStarted(NOW - 90_000, session)
  const r = guard({ session, local })
  assert.equal(r.decision, 'resume')
  assert.equal(r.dbDeleted, 0)
  assert.ok(local.getItem('wagmi.store') && local.getItem('wc@2:client:0.3//session'))
  assert.equal(readWalletConnectPairingStarted(session), NOW - 90_000, 'la marca sigue hasta conectar')
})

test('marca vencida (más de 5 min): desconectado, se limpia y se borra la marca', () => {
  const local = staleLocal()
  const session = store()
  markWalletConnectPairingStarted(NOW - 11 * 60_000, session)
  const r = guard({ session, local })
  assert.equal(r.decision, 'clean')
  assert.equal(readWalletConnectPairingStarted(session), null)
  assert.equal(local.getItem('wagmi.store'), null)
  assert.equal(local.getItem('wc@2:client:0.3//session'), null)
})

test('marca del futuro (reloj raro) no cuenta', () => {
  assert.equal(decideSessionRestore(NOW + 10 * 60_000, NOW), 'clean')
  assert.equal(decideSessionRestore(null, NOW), 'clean')
  assert.equal(decideSessionRestore(NOW - 4 * 60_000, NOW), 'resume')
})

test('cerrar la página y volver a abrirla: la marca vieja de localStorage ya no sirve', () => {
  // Versión anterior: la marca estaba en localStorage y una visita nueva dentro
  // de los 5 minutos restauraba la sesión sola (el bug de José).
  const local = staleLocal()
  local.setItem(WC_PENDING_KEY, String(NOW - 30_000))
  const session = store() // pestaña nueva
  assert.equal(readWalletConnectPairingStarted(session), null)
  const r = guard({ session, local })
  assert.equal(r.decision, 'clean')
  assert.equal(local.getItem(WC_PENDING_KEY), null, 'la marca vieja se borra')
  assert.equal(local.getItem('wagmi.store'), null)
})

test('la marca nueva se escribe en sessionStorage, nunca en localStorage', () => {
  const session = store()
  markWalletConnectPairingStarted(NOW, session)
  assert.equal(session.getItem(WC_PENDING_KEY), String(NOW))
  // sin window (pruebas en Node) no hay donde escribir y no falla
  assert.doesNotThrow(() => markWalletConnectPairingStarted(NOW))
  assert.equal(readWalletConnectPairingStarted(), null)
  assert.equal(purgeLegacyPairingMarker(store()), false)
})

test('Chrome Custom Tab (WhatsApp): cerrar y reabrir es una pestaña nueva → desconectado', () => {
  // Tab 1: el usuario conecta y aprueba. Se cierra → su sessionStorage desaparece.
  const local = staleLocal()
  const tab1 = store()
  markWalletConnectPairingStarted(NOW, tab1)
  assert.equal(guard({ session: tab1, local, now: NOW + 5_000 }).decision, 'resume')
  // Tab 2 (misma persona, un minuto después): sessionStorage vacío.
  const tab2 = store()
  const r = guard({ session: tab2, local, now: NOW + 60_000 })
  assert.equal(r.decision, 'clean')
  assert.equal(local.getItem('wagmi.store'), null)
})

test('sin almacenamiento disponible: no revienta y limpia lo que puede', () => {
  assert.doesNotThrow(() => guardWalletSession({ session: null, local: null, now: NOW, deleteWalletConnectDb: async () => { throw new Error('x') } }))
  const broken = { get length() { throw new Error('blocked') }, key() { throw new Error('blocked') }, getItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } }
  assert.doesNotThrow(() => guardWalletSession({ session: broken, local: broken, now: NOW, deleteWalletConnectDb: () => { throw new Error('x') } }))
})

test('desconectar borra la marca de la pestaña y las claves guardadas', async () => {
  const local = staleLocal()
  const session = store()
  markWalletConnectPairingStarted(NOW, session)
  await disconnectWallet({ state: { connections: new Map(), current: null }, connectors: [] }, local, session)
  assert.equal(readWalletConnectPairingStarted(session), null)
  assert.equal(local.getItem('wagmi.store'), null)
  blockWalletConnection()
})
