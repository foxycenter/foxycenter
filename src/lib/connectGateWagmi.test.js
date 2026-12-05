// La compuerta con el store real de @wagmi/core (no un doble).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect, createConfig, createConnector, createStorage, getConnection } from '@wagmi/core'
import { http } from 'viem'
import { bsc } from 'viem/chains'
import { blockWalletConnection, installConnectionGate } from './connectGate.js'

const ACCOUNT = '0xF104000000000000000000000000000000001F81'

function memoryStorage() {
  const m = new Map()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }
}

// Conector que, como MetaMask con permiso previo, avisa "connect" solo.
function autoAnnouncingConnector() {
  return createConnector((config) => ({
    id: 'fakeInjected',
    name: 'Fake',
    type: 'injected',
    async setup() {},
    async connect() {
      return { accounts: [ACCOUNT], chainId: bsc.id }
    },
    async disconnect() {},
    async getAccounts() {
      return [ACCOUNT]
    },
    async getChainId() {
      return bsc.id
    },
    async getProvider() {
      return {}
    },
    async isAuthorized() {
      return true
    },
    onAccountsChanged() {},
    onChainChanged() {},
    onDisconnect() {
      config.emitter.emit('disconnect')
    },
    announce() {
      config.emitter.emit('connect', { accounts: [ACCOUNT], chainId: bsc.id })
    },
  }))
}

function makeConfig() {
  return createConfig({
    chains: [bsc],
    connectors: [autoAnnouncingConnector()],
    multiInjectedProviderDiscovery: false,
    storage: createStorage({ storage: memoryStorage() }),
    transports: { [bsc.id]: http() },
  })
}

test('wagmi real: el aviso connect del provider no conecta sin clic', async () => {
  blockWalletConnection()
  const config = makeConfig()
  installConnectionGate(config)
  config.connectors[0].announce()
  assert.equal(getConnection(config).isConnected, false)
  assert.equal(getConnection(config).address, undefined)
})

test('wagmi real: connect() del usuario sí conecta', async () => {
  blockWalletConnection()
  const config = makeConfig()
  installConnectionGate(config)
  config.connectors[0].announce()
  await connect(config, { connector: config.connectors[0] })
  const c = getConnection(config)
  assert.equal(c.isConnected, true)
  assert.equal(c.address, ACCOUNT)
})

test('wagmi real sin compuerta: el aviso connect sí conecta solo (el error original)', () => {
  const config = makeConfig()
  config.connectors[0].announce()
  assert.equal(getConnection(config).isConnected, true)
})
