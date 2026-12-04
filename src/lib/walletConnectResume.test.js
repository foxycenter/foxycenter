import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  adoptStoredWalletConnectSession,
  clearWalletConnectPairingStarted,
  disconnectWallet,
  isPendingPairingActive,
  isSessionFromPendingPairing,
  markWalletConnectPairingStarted,
  readWalletConnectPairingStarted,
} from './walletConnectResume.js'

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
  await disconnectWallet(config, st)
  assert.equal(readWalletConnectPairingStarted(st), null)
  assert.equal(providerDisconnected, 1)
  assert.equal(provider.session, undefined)
})
