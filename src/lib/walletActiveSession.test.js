import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTIVE_TTL_MS,
  WC_ACTIVE_KEY,
  adoptStoredWalletConnectSession,
  clearWalletConnectSessionActive,
  decideSessionRestore,
  disconnectWallet,
  guardWalletSession,
  isActiveSessionFresh,
  isSessionAcceptable,
  isSessionFromActiveSession,
  markWalletConnectPairingStarted,
  markWalletConnectSessionActive,
  readWalletConnectSessionActive,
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
const ADDR = '0xAbC0000000000000000000000000000000000001'
const sessionFor = (addr, expiry = NOW / 1000 + 3600) => ({
  topic: 't',
  expiry,
  namespaces: { eip155: { accounts: [`eip155:56:${addr}`, `eip155:1:${addr}`] } },
})
const walletLocal = () => store({
  'wagmi.store': '{"state":{"current":"wc"}}',
  'wagmi.recentConnectorId': '"walletConnect"',
  'wc@2:client:0.3//session': '[{"topic":"t"}]',
  'foxyswap.orden.v1': 'keep',
})

function guard({ session, local, now = NOW }) {
  let dbDeleted = 0
  const out = guardWalletSession({ session, local, now, deleteWalletConnectDb: async () => { dbDeleted += 1 } })
  return { ...out, dbDeleted }
}

test('la marca de sesión activa se guarda en sessionStorage con la dirección en minúsculas', () => {
  const st = store()
  markWalletConnectSessionActive(ADDR, NOW, st)
  assert.deepEqual(readWalletConnectSessionActive(st), { at: NOW, address: ADDR.toLowerCase() })
  clearWalletConnectSessionActive(st)
  assert.equal(readWalletConnectSessionActive(st), null)
  // sin window (Node) no hay dónde escribir y no falla
  assert.doesNotThrow(() => markWalletConnectSessionActive(ADDR, NOW))
  assert.equal(readWalletConnectSessionActive(), null)
})

test('marca corrupta o inválida se ignora', () => {
  assert.equal(readWalletConnectSessionActive(store({ [WC_ACTIVE_KEY]: 'no es json' })), null)
  assert.equal(readWalletConnectSessionActive(store({ [WC_ACTIVE_KEY]: '{"at":"x"}' })), null)
  assert.equal(readWalletConnectSessionActive(store({ [WC_ACTIVE_KEY]: '{"at":-5}' })), null)
})

test('vigencia: hasta 30 min desde la última señal; futuro o vencida no cuentan', () => {
  const at = (ms) => ({ at: NOW - ms, address: '' })
  assert.equal(isActiveSessionFresh(at(60_000), NOW), true)
  assert.equal(isActiveSessionFresh(at(ACTIVE_TTL_MS - 1), NOW), true)
  assert.equal(isActiveSessionFresh(at(ACTIVE_TTL_MS + 1), NOW), false)
  assert.equal(isActiveSessionFresh({ at: NOW + 10 * 60_000, address: '' }, NOW), false)
  assert.equal(isActiveSessionFresh(null, NOW), false)
})

test('CASO DE JOSÉ: conectado, va a Trust a firmar, Chrome recarga → se conserva la sesión', () => {
  const local = walletLocal()
  const tab = store()
  // Estaba conectado; la pestaña dejó su marca al irse a Trust (hace 2 minutos).
  markWalletConnectSessionActive(ADDR, NOW - 120_000, tab)
  const r = guard({ session: tab, local })
  assert.equal(r.decision, 'resume')
  assert.equal(r.dbDeleted, 0, 'no se borra IndexedDB de WalletConnect')
  assert.ok(local.getItem('wagmi.store'))
  assert.ok(local.getItem('wc@2:client:0.3//session'))
  assert.ok(readWalletConnectSessionActive(tab), 'la marca sigue puesta')
})

test('visita nueva (pestaña sin marca): sigue desconectado y se limpia todo', () => {
  const local = walletLocal()
  const r = guard({ session: store(), local })
  assert.equal(r.decision, 'clean')
  assert.equal(r.dbDeleted, 1)
  assert.equal(local.getItem('wagmi.store'), null)
  assert.equal(local.getItem('wc@2:client:0.3//session'), null)
  assert.equal(local.getItem('foxyswap.orden.v1'), 'keep', 'la orden guardada no se toca')
})

test('marca de sesión activa vencida: se limpia y se borra la marca', () => {
  const local = walletLocal()
  const tab = store()
  markWalletConnectSessionActive(ADDR, NOW - ACTIVE_TTL_MS - 60_000, tab)
  const r = guard({ session: tab, local })
  assert.equal(r.decision, 'clean')
  assert.equal(readWalletConnectSessionActive(tab), null)
  assert.equal(local.getItem('wagmi.store'), null)
})

test('pestaña cerrada y abierta de nuevo (marca solo vive en sessionStorage) → desconectado', () => {
  const local = walletLocal()
  const tab1 = store()
  markWalletConnectSessionActive(ADDR, NOW, tab1)
  assert.equal(guard({ session: tab1, local, now: NOW + 5_000 }).decision, 'resume')
  const tab2 = store()
  assert.equal(guard({ session: tab2, local, now: NOW + 60_000 }).decision, 'clean')
  assert.equal(local.getItem('wagmi.store'), null)
})

test('decideSessionRestore: el emparejamiento reciente o la sesión activa permiten restaurar', () => {
  assert.equal(decideSessionRestore(null, NOW, { at: NOW - 1000, address: '' }), 'resume')
  assert.equal(decideSessionRestore(NOW - 1000, NOW, null), 'resume')
  assert.equal(decideSessionRestore(null, NOW, null), 'clean')
  assert.equal(decideSessionRestore(null, NOW), 'clean')
})

test('la sesión guardada debe ser vigente y de la misma dirección', () => {
  const active = { at: NOW - 60_000, address: ADDR.toLowerCase() }
  assert.equal(isSessionFromActiveSession(sessionFor(ADDR), active, NOW), true)
  assert.equal(isSessionFromActiveSession(sessionFor('0xdead000000000000000000000000000000000002'), active, NOW), false, 'otra cuenta')
  assert.equal(isSessionFromActiveSession(sessionFor(ADDR, NOW / 1000 - 5), active, NOW), false, 'sesión vencida')
  assert.equal(isSessionFromActiveSession(sessionFor(ADDR), { at: NOW - ACTIVE_TTL_MS - 1, address: '' }, NOW), false, 'marca vencida')
  assert.equal(isSessionFromActiveSession({ topic: 't', expiry: NOW / 1000 + 100 }, active, NOW), false, 'sin cuentas')
  // sin dirección conocida (pestaña nueva): se exige sesión vigente y con cuentas
  assert.equal(isSessionFromActiveSession({ topic: 't', expiry: NOW / 1000 + 100 }, { at: NOW, address: '' }, NOW), false, 'sin cuentas')
  assert.equal(isSessionFromActiveSession(sessionFor(ADDR), { at: NOW, address: '' }, NOW), true)
  assert.equal(isSessionFromActiveSession(sessionFor(ADDR, NOW / 1000 - 5), { at: NOW, address: '' }, NOW), false, 'vencida')
})

test('isSessionAcceptable: cualquiera de las dos marcas basta, ninguna no', () => {
  const sess = sessionFor(ADDR)
  assert.equal(isSessionAcceptable(sess, NOW - 1000, null, NOW), true)
  assert.equal(isSessionAcceptable(sess, null, { at: NOW, address: ADDR.toLowerCase() }, NOW), true)
  assert.equal(isSessionAcceptable(sess, null, null, NOW), false)
})

test('el proveedor adopta la sesión guardada con la marca de sesión activa', async () => {
  const now = Date.now()
  const stored = sessionFor(ADDR, now / 1000 + 1000)
  let created = 0
  const provider = {
    signer: {
      session: undefined,
      client: { session: { getAll: () => [stored] } },
      createProviders() { created += 1 },
    },
    async loadPersistedSession() {},
  }
  Object.defineProperty(provider, 'session', { get: () => provider.signer.session })
  const active = { at: now - 10_000, address: ADDR.toLowerCase() }
  assert.equal(await adoptStoredWalletConnectSession(provider, null, active), true)
  assert.equal(created, 1)
})

test('NO adopta la sesión guardada sin marca vigente ni con otra dirección', async () => {
  const now = Date.now()
  const stored = sessionFor(ADDR, now / 1000 + 1000)
  const mk = () => {
    const p = {
      signer: { session: undefined, client: { session: { getAll: () => [stored] } }, createProviders() {} },
      async loadPersistedSession() {},
    }
    Object.defineProperty(p, 'session', { get: () => p.signer.session })
    return p
  }
  assert.equal(await adoptStoredWalletConnectSession(mk(), null, null), false)
  assert.equal(await adoptStoredWalletConnectSession(mk(), null, { at: now, address: '0xdead000000000000000000000000000000000002' }), false)
  assert.equal(await adoptStoredWalletConnectSession(mk(), null, { at: now - ACTIVE_TTL_MS - 5000, address: '' }), false)
})

test('Desconectar borra la marca de sesión activa: tras recargar no vuelve sola', async () => {
  const local = walletLocal()
  const tab = store()
  markWalletConnectSessionActive(ADDR, NOW, tab)
  markWalletConnectPairingStarted(NOW, tab)
  await disconnectWallet({ state: { connections: new Map(), current: null }, connectors: [] }, local, tab)
  assert.equal(readWalletConnectSessionActive(tab), null)
  assert.equal(guard({ session: tab, local }).decision, 'clean')
  blockWalletConnection()
})
