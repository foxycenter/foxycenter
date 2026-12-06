import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DIAG_FLAG_KEY, DIAG_MAX, clearDiag, formatDiagLog, isDiagEnabled, last4, logDiag, readDiag, sanitizeDiagText } from './connDiag.js'

function store() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
}

const ADDR = '0xAbC0000000000000000000000000000000001234'
const TOPIC = 'a'.repeat(64)

test('last4 deja solo los 4 últimos caracteres', () => {
  assert.equal(last4(ADDR), '…1234')
  assert.equal(last4(''), '')
  assert.equal(last4(undefined), '')
})

test('sanitize: direcciones, topics, URIs wc:, tokens y UUID nunca quedan completos', () => {
  const raw = `fail ${ADDR} topic ${TOPIC} uri wc:${TOPIC}@2?relay-protocol=irn&symKey=${'b'.repeat(64)} accessToken=tok_SECRET123 integratorId: 123e4567-e89b-12d3-a456-426614174000`
  const out = sanitizeDiagText(raw, 1000)
  assert.ok(!out.includes(ADDR))
  assert.ok(!out.includes(TOPIC))
  assert.ok(!out.includes('tok_SECRET123'))
  assert.ok(!out.includes('123e4567-e89b-12d3-a456-426614174000'))
  assert.ok(!out.includes('b'.repeat(64)))
  assert.ok(out.includes('0x…1234'))
  assert.ok(out.includes('wc:[oculto]'))
})

test('sanitize recorta mensajes largos', () => {
  assert.ok(sanitizeDiagText('x'.repeat(500)).length <= 140)
})

test('buffer circular: guarda como máximo 50 eventos, los más nuevos', () => {
  const st = store()
  for (let i = 0; i < DIAG_MAX + 15; i += 1) logDiag('ev', { i }, { storage: st, now: 1000 + i })
  const list = readDiag(st)
  assert.equal(list.length, DIAG_MAX)
  assert.equal(list[0].i, 15)
  assert.equal(list.at(-1).i, DIAG_MAX + 14)
  clearDiag(st)
  assert.deepEqual(readDiag(st), [])
})

test('campos con nombres sensibles se descartan y los valores se sanean', () => {
  const st = store()
  logDiag('wc', { topic: TOPIC, address: ADDR, uri: 'wc:x', accessToken: 't', addr4: '…1234', msg: `bad ${ADDR}` }, { storage: st, now: 1 })
  const [e] = readDiag(st)
  assert.equal(e.topic, undefined)
  assert.equal(e.address, undefined)
  assert.equal(e.uri, undefined)
  assert.equal(e.accessToken, undefined)
  assert.equal(e.addr4, '…1234')
  assert.equal(e.msg, 'bad 0x…1234')
  assert.ok(!JSON.stringify(readDiag(st)).includes(ADDR))
})

test('?diag=1 activa el panel en la pestaña, ?diag=0 lo apaga, sin parámetro recuerda', () => {
  const st = store()
  assert.equal(isDiagEnabled('', st), false)
  assert.equal(isDiagEnabled('?diag=1', st), true)
  assert.equal(st.getItem(DIAG_FLAG_KEY), '1')
  assert.equal(isDiagEnabled('?foo=bar', st), true)
  assert.equal(isDiagEnabled('?diag=0', st), false)
  assert.equal(isDiagEnabled('', st), false)
})

test('sin almacenamiento no falla', () => {
  assert.doesNotThrow(() => logDiag('x', {}, { storage: null }))
  assert.deepEqual(readDiag(null), [])
  assert.equal(typeof formatDiagLog([{ t: 0, type: 'load', nav: 'reload' }]), 'string')
})
