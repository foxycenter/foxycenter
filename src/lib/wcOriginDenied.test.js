import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  WC_ORIGIN_DENIED_MESSAGE,
  isWalletConnectOriginDenied,
  walletConnectUriFailureMessage,
  watchWalletConnectOriginDenied,
} from './wcOriginDenied.js'
import { nextStepAfterUriTimeout } from './wcUriTimeout.js'

const RELAY = '{"id":0,"jsonrpc":"2.0","error":{"code":3000,"message":"Unauthorized: origin not allowed"}}'

test('detecta el rechazo de origen del relay (código 3000)', () => {
  assert.equal(isWalletConnectOriginDenied(RELAY), true)
  assert.equal(isWalletConnectOriginDenied(JSON.parse(RELAY)), true)
  assert.equal(isWalletConnectOriginDenied({ code: 3000, message: 'Unauthorized: origin not allowed' }), true)
  assert.equal(isWalletConnectOriginDenied({ error: { code: 3000, message: 'Unauthorized: origin not allowed' } }), true)
  assert.equal(isWalletConnectOriginDenied({ cause: { message: 'Unauthorized: origin not allowed' } }), true)
  assert.equal(isWalletConnectOriginDenied(new Error('Unauthorized: origin not allowed')), true)
  assert.equal(isWalletConnectOriginDenied('Network error'), false)
  assert.equal(isWalletConnectOriginDenied({ code: 4001, message: 'User rejected' }), false)
  assert.equal(isWalletConnectOriginDenied(null), false)
})

test('mensaje específico, no el de conexión a internet', () => {
  assert.equal(walletConnectUriFailureMessage('origin-denied'), WC_ORIGIN_DENIED_MESSAGE)
  assert.match(walletConnectUriFailureMessage(), /conexión a internet/)
  assert.match(walletConnectUriFailureMessage('network', { qr: true }), /código de WalletConnect/)
  assert.doesNotMatch(WC_ORIGIN_DENIED_MESSAGE, /internet/)
})

test('si el origen no está autorizado, no se recarga: se muestra el error', () => {
  assert.equal(nextStepAfterUriTimeout({ hasUri: false, alreadyAutoRetried: false, originDenied: true }), 'show-error')
  assert.equal(nextStepAfterUriTimeout({ hasUri: false, alreadyAutoRetried: false, originDenied: false }), 'auto-retry')
})

test('watchWalletConnectOriginDenied avisa con el payload del socket', () => {
  const listeners = new Map()
  const socket = {
    addEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) || []).concat(fn))
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) || []).filter((x) => x !== fn))
    },
    emit(data) {
      for (const fn of listeners.get('message') || []) fn({ data })
    },
  }
  const provider = { signer: { client: { core: { relayer: { provider: { connection: { socket } } } } } } }
  let n = 0
  const stop = watchWalletConnectOriginDenied(provider, () => {
    n += 1
  })
  socket.emit('{"id":1,"jsonrpc":"2.0","result":true}')
  assert.equal(n, 0)
  socket.emit(RELAY)
  assert.equal(n, 1)
  socket.emit(RELAY)
  assert.equal(n, 1) // una sola vez
  stop()
})

test('watchWalletConnectOriginDenied también escucha relayer_error', () => {
  const relayer = new EventEmitter()
  const provider = { signer: { client: { core: { relayer } } } }
  let n = 0
  const stop = watchWalletConnectOriginDenied(provider, () => {
    n += 1
  })
  relayer.emit('relayer_error', { code: 3000, message: 'Unauthorized: origin not allowed' })
  assert.equal(n, 1)
  stop()
})
