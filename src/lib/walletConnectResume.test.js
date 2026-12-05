import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  adoptStoredWalletConnectSession,
  clearWagmiStorage,
  clearWalletConnectPairingStarted,
  disconnectWallet,
  isPendingPairingActive,
  isSessionFromPendingPairing,
  markWalletConnectPairingStarted,
  readWalletConnectPairingStarted,
  revokeInjectedPermissions,
} from './walletConnectResume.js'
import { allowWalletConnection, isWalletConnectionAllowed } from './connectGate.js'

function memoryStorage() {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
}

test('marca de emparejamiento se guarda, lee y borra', () => {
  const st = memoryStorage()
  assert.equal(readWalletConnectPairingStarted(st), null)
  markWalletConnectPairingStarted(1_000_000, st)
  assert.equal(readWalletConnectPairingStarted(st), 1_000_000)
  clearWalletConnectPairingStarted(st)
  assert.equal(readWalletConnectPairingStarted(st), null)
})

test('sesión guardada se acepta solo si hay emparejamiento reciente', () => {
  const now = 1_800_000_000_000
  const session = { topic: 'a', expiry: now / 1000 + 7 * 24 * 3600 }
  assert.equal(isSessionFromPendingPairing(session, now - 60_000, now), true)
  assert.equal(isSessionFromPendingPairing(session, null, now), false)
  assert.equal(isSessionFromPendingPairing(session, now - 30 * 60_000, now), false)
  assert.equal(isSessionFromPendingPairing({ ...session, expiry: now / 1000 - 10 }, now - 1000, now), false)
  assert.equal(isSessionFromPendingPairing(null, now, now), false)
})

test('adopta la sesión guardada en el proveedor si corresponde', async () => {
  const now = Date.now()
  const stored = { topic: 'sess', expiry: now / 1000 + 1000 }
  let created = 0
  const provider = {
    signer: {
      session: undefined,
      client: { session: { getAll: () => [stored] } },
      createProviders() {
        created += 1
      },
    },
    async loadPersistedSession() {
      this.accounts = ['0xabc']
    },
  }
  Object.defineProperty(provider, 'session', { get: () => provider.signer.session })
  assert.equal(await adoptStoredWalletConnectSession(provider, null), false)
  assert.equal(provider.session, undefined)
  assert.equal(await adoptStoredWalletConnectSession(provider, now - 5000), true)
  assert.equal(provider.signer.session, stored)
  assert.equal(created, 1)
  assert.deepEqual(provider.accounts, ['0xabc'])
})

test('el emparejamiento pendiente solo vale 5 minutos', () => {
  const now = 1_800_000_000_000
  assert.equal(isPendingPairingActive(null, now), false)
  assert.equal(isPendingPairingActive(now - 60_000, now), true)
  assert.equal(isPendingPairingActive(now - 10 * 60_000, now), false)
})

test('no adopta una sesión ya cargada si no hay emparejamiento pendiente', async () => {
  const now = Date.now()
  const stored = { topic: 'sess', expiry: now / 1000 + 1000 }
  const provider = {
    signer: {
      session: stored,
      client: { session: { getAll: () => [stored] } },
      createProviders() {},
    },
    async loadPersistedSession() {},
  }
  Object.defineProperty(provider, 'session', { get: () => provider.signer.session })
  assert.equal(await adoptStoredWalletConnectSession(provider, null), false)
  assert.equal(await adoptStoredWalletConnectSession(provider, now - 5_000), true)
})

test('disconnectWallet borra la marca y cierra la sesión WalletConnect', async () => {
  const st = memoryStorage()
  markWalletConnectPairingStarted(1_000, st)
  let providerDisconnected = 0
  const provider = {
    session: { topic: 'x', expiry: Date.now() / 1000 + 1000 },
    async disconnect() {
      this.session = undefined
      providerDisconnected += 1
    },
  }
  const connector = { id: 'walletConnect', getProvider: async () => provider }
  const config = {
    state: {
      current: 'uid1',
      connections: new Map([['uid1', { connector }]]),
    },
    connectors: [connector],
  }
  await disconnectWallet(config, st, st)
  assert.equal(readWalletConnectPairingStarted(st), null)
  assert.equal(providerDisconnected, 1)
  assert.equal(provider.session, undefined)
})

// localStorage con key()/length, como el del navegador.
function browserStorage(initial = {}) {
  const m = new Map(Object.entries(initial))
  return {
    get length() {
      return m.size
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    keys: () => [...m.keys()],
  }
}

test('clearWagmiStorage borra la conexión guardada y conserva las marcas .disconnected', () => {
  const st = browserStorage({
    'wagmi.store': '{"state":{}}',
    'wagmi.recentConnectorId': '"io.metamask"',
    'wagmi.injected.connected': 'true',
    'wagmi.walletConnect.requestedChains': '[56]',
    'wagmi.io.metamask.disconnected': 'true',
    'foxyswap.otra': '1',
  })
  clearWagmiStorage(st)
  assert.deepEqual(st.keys().sort(), ['foxyswap.otra', 'wagmi.io.metamask.disconnected'])
})

test('revokeInjectedPermissions pide wallet_revokePermissions e ignora errores', async () => {
  const calls = []
  const ok = { request: async (a) => calls.push(a) }
  assert.equal(await revokeInjectedPermissions(ok), true)
  assert.deepEqual(calls[0], { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] })
  const failing = { request: async () => { throw new Error('Method not supported') } }
  assert.equal(await revokeInjectedPermissions(failing), false)
  const hanging = { request: () => new Promise(() => {}) }
  const started = Date.now()
  await revokeInjectedPermissions(hanging, 50)
  assert.ok(Date.now() - started < 1000)
  assert.equal(await revokeInjectedPermissions(null), false)
})

test('disconnectWallet con MetaMask: revoca permisos, borra wagmi.* y cierra la compuerta', async () => {
  allowWalletConnection()
  const st = browserStorage({ 'wagmi.store': '{}', 'wagmi.recentConnectorId': '"io.metamask"' })
  const requests = []
  const provider = { request: async (a) => requests.push(a.method) }
  const connector = { id: 'io.metamask', type: 'injected', getProvider: async () => provider }
  const config = {
    state: { current: 'uid1', connections: new Map([['uid1', { connector }]]) },
    connectors: [connector],
  }
  await disconnectWallet(config, st)
  assert.deepEqual(requests, ['wallet_revokePermissions'])
  assert.equal(st.getItem('wagmi.store'), null)
  assert.equal(st.getItem('wagmi.recentConnectorId'), null)
  assert.equal(isWalletConnectionAllowed(), false)
})
