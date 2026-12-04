import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clearWcRetry, nextStepAfterUriTimeout, readWcRetry, writeWcRetry } from './wcUriTimeout.js'

function memoryStorage() {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
}

test('sin URI y sin reintento previo: reintento automático', () => {
  assert.equal(nextStepAfterUriTimeout({ hasUri: false, alreadyAutoRetried: false }), 'auto-retry')
})

test('sin URI después del reintento automático: mostrar error y Reintentar', () => {
  assert.equal(nextStepAfterUriTimeout({ hasUri: false, alreadyAutoRetried: true }), 'show-error')
})

test('con URI no se hace nada', () => {
  assert.equal(nextStepAfterUriTimeout({ hasUri: true, alreadyAutoRetried: false }), 'none')
})

test('la marca de reintento se guarda, lee y borra', () => {
  const st = memoryStorage()
  assert.equal(readWcRetry(st), null)
  writeWcRetry({ walletId: 'trust', auto: true }, st)
  assert.deepEqual(readWcRetry(st), { walletId: 'trust', auto: true })
  clearWcRetry(st)
  assert.equal(readWcRetry(st), null)
})
