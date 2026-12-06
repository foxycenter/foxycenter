import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FORM_KEY,
  LEGACY_FORM_KEYS,
  FORM_TTL_MS,
  PENDING_ORDER_KEY,
  PENDING_ORDER_TTL_MS,
  clearFormState,
  clearPendingOrder,
  loadFormState,
  loadPendingOrder,
  pendingOrderConfirmed,
  saveFormState,
  savePendingOrder,
} from './inflight.js'

function store() {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    has: (k) => m.has(k),
  }
}

const NOW = 1_800_000_000_000
const FORM = {
  privacy: true,
  sourceChainId: 1,
  sourceTokenSymbol: 'SQGROW',
  destKey: 'usdc-8453',
  amount: '12.5',
  amountUnit: 'token',
  recipient: '',
  sendToOther: false,
  btcSender: '',
}

test('formulario: se guarda y se recupera igual', () => {
  const st = store()
  assert.equal(saveFormState(FORM, NOW, st), true)
  assert.deepEqual(loadFormState({ now: NOW + 60_000, storage: st }), FORM)
})

test('formulario vencido (más de 2 h) no se recupera y se borra', () => {
  const st = store()
  saveFormState(FORM, NOW, st)
  assert.equal(loadFormState({ now: NOW + FORM_TTL_MS + 1, storage: st }), null)
  assert.equal(st.has(FORM_KEY), false)
})

test('formulario: ignora cadenas o destinos que ya no existen', () => {
  const st = store()
  saveFormState({ ...FORM, sourceChainId: 999, destKey: 'nada' }, NOW, st)
  const r = loadFormState({ now: NOW, storage: st, isValidChain: (id) => id === 1, isValidDest: (k) => k === 'usdc-8453' })
  assert.equal(r.sourceChainId, undefined)
  assert.equal(r.sourceTokenSymbol, undefined)
  assert.equal(r.destKey, undefined)
  assert.equal(r.amount, '12.5')
})

test('formulario: datos corruptos o con forma rara no rompen ni se aceptan', () => {
  const st = store()
  st.setItem(FORM_KEY, 'no json')
  assert.equal(loadFormState({ storage: st }), null)
  st.setItem(FORM_KEY, JSON.stringify({ savedAt: NOW, amount: '1e99<script>', recipient: 5, sendToOther: 'si' }))
  const r = loadFormState({ now: NOW, storage: st })
  assert.equal(r.amount, undefined)
  assert.equal(r.recipient, undefined)
  assert.equal(r.sendToOther, undefined)
})

test('formulario: sin almacenamiento no falla', () => {
  assert.equal(saveFormState(FORM, NOW, null), false)
  assert.equal(loadFormState({ storage: null }), null)
  assert.doesNotThrow(() => clearFormState(null))
  const broken = { getItem() { throw new Error('x') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') } }
  assert.equal(saveFormState(FORM, NOW, broken), false)
  assert.equal(loadFormState({ storage: broken }), null)
})

const QUOTE = { id: 'ticket-1', privacy: true, accessToken: 'tok-secret' }
const SUMMARY = { send: '10 USDC · BNB Chain', receive: '10 USDC · Base', recipient: '0xabc' }

test('orden en envío: guarda la referencia de la orden y el resumen', () => {
  const st = store()
  assert.equal(savePendingOrder({ quote: QUOTE, summary: SUMMARY }, NOW, st), true)
  const r = loadPendingOrder({ now: NOW + 120_000, storage: st })
  assert.deepEqual(r.reference, { id: 'ticket-1', privacy: true, accessToken: 'tok-secret' })
  assert.deepEqual(r.summary, SUMMARY)
  assert.equal(r.pending, true)
  assert.equal(r.externalDeposit, null)
})

test('orden en envío: sin id o no privada no se guarda', () => {
  const st = store()
  assert.equal(savePendingOrder({ quote: { privacy: true }, summary: SUMMARY }, NOW, st), false)
  assert.equal(savePendingOrder({ quote: { id: 'x', privacy: false }, summary: SUMMARY }, NOW, st), false)
  assert.equal(savePendingOrder({ quote: null }, NOW, st), false)
  assert.equal(st.has(PENDING_ORDER_KEY), false)
})

test('orden en envío: vence a los 30 min y se puede borrar', () => {
  const st = store()
  savePendingOrder({ quote: QUOTE, summary: SUMMARY }, NOW, st)
  assert.ok(loadPendingOrder({ now: NOW + PENDING_ORDER_TTL_MS - 1, storage: st }))
  assert.equal(loadPendingOrder({ now: NOW + PENDING_ORDER_TTL_MS + 1, storage: st }), null)
  assert.equal(st.has(PENDING_ORDER_KEY), false)
  savePendingOrder({ quote: QUOTE, summary: SUMMARY }, NOW, st)
  clearPendingOrder(st)
  assert.equal(loadPendingOrder({ now: NOW, storage: st }), null)
})

test('orden en envío: el token no queda en la clave ni en un resumen de texto de log', () => {
  const st = store()
  savePendingOrder({ quote: QUOTE, summary: SUMMARY }, NOW, st)
  assert.equal(PENDING_ORDER_KEY.includes('tok-secret'), false)
})

test('pendingOrderConfirmed: solo cuando ya se ve el depósito', () => {
  for (const s of ['AWAITING_DEPOSIT', 'DROPPED', 'UNKNOWN', '', undefined]) assert.equal(pendingOrderConfirmed(s), false, String(s))
  for (const s of ['OPEN', 'FULFILLING', 'FULFILLED', 'CLAIM_READY', 'COMPLETED', 'FAILED']) assert.equal(pendingOrderConfirmed(s), true, s)
})

test('formulario v2: el monto es lo que pagas; guarda la unidad (token/USD)', () => {
  const st = store()
  assert.equal(FORM_KEY, 'foxyswap.form.v2')
  saveFormState({ ...FORM, amount: '148.7', amountUnit: 'usd' }, NOW, st)
  const r = loadFormState({ now: NOW, storage: st })
  assert.equal(r.amount, '148.7')
  assert.equal(r.amountUnit, 'usd')
  saveFormState({ ...FORM, amountUnit: 'pesos' }, NOW, st)
  assert.equal(loadFormState({ now: NOW, storage: st }).amountUnit, 'token')
})

test('formulario v1 (monto de destino) se descarta y se borra', () => {
  const st = store()
  st.setItem(LEGACY_FORM_KEYS[0], JSON.stringify({ savedAt: NOW, amount: '25', destKey: 'usdc-8453' }))
  assert.equal(loadFormState({ now: NOW, storage: st }), null)
  assert.equal(st.has(LEGACY_FORM_KEYS[0]), false)
})

// ---- Pestaña nueva abierta por Trust (localStorage compartido) ---------------
import { HANDOFF_KEY, HANDOFF_TTL_MS, SHARED_PENDING_KEY, SHARED_PENDING_TTL_MS, clearHandoff, saveHandoff } from './inflight.js'

const FORM2 = { ...FORM, amount: '0.013', amountUnit: 'token', sourceTokenSymbol: 'ETH', destKey: 'usdc-8453' }

test('pestaña nueva: sin formulario propio, adopta la copia compartida (y la consume)', () => {
  const local = store()
  saveHandoff(FORM2, NOW, local)
  const tabNueva = store() // sessionStorage vacío
  const r = loadFormState({ now: NOW + 60_000, storage: tabNueva, local })
  assert.equal(r.amount, '0.013')
  assert.equal(r.sourceTokenSymbol, 'ETH')
  assert.equal(local.has(HANDOFF_KEY), false, 'se consume al adoptarla')
  assert.equal(loadFormState({ now: NOW + 61_000, storage: store(), local }), null)
})

test('la copia compartida caduca a los 10 min', () => {
  const local = store()
  saveHandoff(FORM2, NOW, local)
  assert.equal(loadFormState({ now: NOW + HANDOFF_TTL_MS + 1, storage: store(), local }), null)
  assert.equal(local.has(HANDOFF_KEY), false)
})

test('si la pestaña tiene su propio formulario, manda ese y no toca la copia compartida', () => {
  const local = store()
  const session = store()
  saveFormState({ ...FORM, amount: '7' }, NOW, session)
  saveHandoff(FORM2, NOW, local)
  assert.equal(loadFormState({ now: NOW + 1000, storage: session, local }).amount, '7')
  assert.equal(local.has(HANDOFF_KEY), true)
})

test('copia compartida: el destinatario solo se copia si eligió «otra dirección»', () => {
  const local = store()
  saveHandoff({ ...FORM2, recipient: '0xabc0000000000000000000000000000000000001', sendToOther: false }, NOW, local)
  assert.equal(JSON.parse(local.getItem(HANDOFF_KEY)).recipient, '')
  saveHandoff({ ...FORM2, recipient: '0xabc0000000000000000000000000000000000001', sendToOther: true }, NOW, local)
  assert.equal(JSON.parse(local.getItem(HANDOFF_KEY)).recipient, '0xabc0000000000000000000000000000000000001')
  clearHandoff(local)
  assert.equal(local.has(HANDOFF_KEY), false)
})

test('orden en envío: la pestaña nueva la ve por la copia compartida (15 min) y se borra de las dos', () => {
  const session = store()
  const local = store()
  savePendingOrder({ quote: QUOTE, summary: SUMMARY }, NOW, session, local)
  assert.ok(local.has(SHARED_PENDING_KEY))
  const nueva = loadPendingOrder({ now: NOW + 120_000, storage: store(), local })
  assert.equal(nueva.reference.id, 'ticket-1')
  assert.equal(nueva.pending, true)
  assert.equal(loadPendingOrder({ now: NOW + SHARED_PENDING_TTL_MS + 1, storage: store(), local }), null)
  savePendingOrder({ quote: QUOTE, summary: SUMMARY }, NOW, session, local)
  clearPendingOrder(session, local)
  assert.equal(local.has(SHARED_PENDING_KEY), false)
  assert.equal(session.has(PENDING_ORDER_KEY), false)
})
