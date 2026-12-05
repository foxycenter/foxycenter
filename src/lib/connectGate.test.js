import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allowWalletConnection,
  blockWalletConnection,
  installConnectionGate,
  isWalletConnectionAllowed,
  shouldBlockConnection,
} from './connectGate.js'

// Doble mínimo de un config de wagmi: store con subscribe(selector, listener).
function fakeConfig() {
  let state = { status: 'disconnected', connections: new Map(), current: null }
  const listeners = []
  const config = {
    get state() {
      return state
    },
    setState(fn) {
      const prev = state
      state = typeof fn === 'function' ? fn(state) : fn
      for (const l of [...listeners]) {
        const next = l.selector(state)
        const before = l.selector(prev)
        if (next !== before) l.listener(next, before)
      }
    },
    subscribe(selector, listener) {
      const entry = { selector, listener }
      listeners.push(entry)
      return () => listeners.splice(listeners.indexOf(entry), 1)
    },
  }
  const connector = {
    uid: 'u1',
    emitter: {
      emit(name) {
        if (name === 'disconnect') {
          config.setState((x) => ({ ...x, connections: new Map(), current: null, status: 'disconnected' }))
        }
      },
    },
  }
  // Lo que hace wagmi cuando el provider emite `connect` (sin connect()).
  const eventConnect = (accounts = ['0xf104000000000000000000000000000000001f81']) =>
    config.setState((x) => ({
      ...x,
      connections: new Map([['u1', { accounts, chainId: 56, connector }]]),
      current: 'u1',
      status: 'connected',
    }))
  return { config, connector, eventConnect }
}

test('shouldBlockConnection: solo bloquea el salto sin pedirlo o sin cuentas', () => {
  assert.equal(shouldBlockConnection('disconnected', 'connected', false), true)
  assert.equal(shouldBlockConnection('disconnected', 'connected', true), false)
  assert.equal(shouldBlockConnection('connecting', 'connected', false), false)
  assert.equal(shouldBlockConnection('reconnecting', 'connected', false), false)
  assert.equal(shouldBlockConnection('connected', 'disconnected', false), false)
  assert.equal(shouldBlockConnection('connecting', 'connected', true, false), true)
})

test('al cargar, el evento connect de MetaMask no deja la página conectada', () => {
  blockWalletConnection()
  const { config, eventConnect } = fakeConfig()
  const stop = installConnectionGate(config)
  eventConnect()
  assert.equal(config.state.status, 'disconnected')
  assert.equal(config.state.current, null)
  assert.equal(config.state.connections.size, 0)
  stop()
})

test('connect() (pasa por connecting) sí conecta y habilita la compuerta', () => {
  blockWalletConnection()
  const { config, connector } = fakeConfig()
  const stop = installConnectionGate(config)
  config.setState((x) => ({ ...x, status: 'connecting' }))
  assert.equal(isWalletConnectionAllowed(), true)
  config.setState((x) => ({
    ...x,
    connections: new Map([['u1', { accounts: ['0xabc'], chainId: 56, connector }]]),
    current: 'u1',
    status: 'connected',
  }))
  assert.equal(config.state.status, 'connected')
  stop()
})

test('tras un clic del usuario, el evento connect se acepta', () => {
  blockWalletConnection()
  const { config, eventConnect } = fakeConfig()
  const stop = installConnectionGate(config)
  allowWalletConnection()
  eventConnect()
  assert.equal(config.state.status, 'connected')
  stop()
})

test('tras desconectar, vuelve a bloquear la conexión automática', () => {
  allowWalletConnection()
  blockWalletConnection()
  const { config, eventConnect } = fakeConfig()
  const stop = installConnectionGate(config)
  eventConnect()
  assert.equal(config.state.status, 'disconnected')
  stop()
})

test('conectado sin cuentas se revierte (no hay botón vacío)', () => {
  allowWalletConnection()
  const { config, eventConnect } = fakeConfig()
  const stop = installConnectionGate(config)
  eventConnect([])
  assert.equal(config.state.status, 'disconnected')
  stop()
  blockWalletConnection()
})
