import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { parseUsdc } from '@silentswap/sdk'
import { findDestination } from './chains.js'
import { QuoteAbortedError, createQuoteCache, priceHints, quoteCacheKey, requestQuote, retryAfterMs } from './swap.js'

beforeEach(() => priceHints.clear())

const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const src = { id: 56, kind: 'evm' }
const tok = { symbol: 'USDC', decimals: 18 }
const noSleep = async () => {}

function http429(message = 'Rate limit exceeded, retry in 13 seconds') {
  return Object.assign(new Error('HTTP 429'), { status: 429, body: { statusCode: 429, error: 'Too Many Requests', message } })
}

// ETH a 3000 USDC, 0,5 % de costo.
function ethClient(calls, failures = []) {
  return {
    async quote(req) {
      calls.push(req.outputs[0].amount)
      const f = failures.shift()
      if (f) throw f
      const b = req.outputs[0].amount
      const wei = (b * 995n / 1000n * 10n ** 18n) / (3000n * 10n ** 18n)
      return { privacy: true, amount: b, payoutAmount: b.toString(), dest: { expectedDestAmount: wei.toString(), assetDecimals: 18, assetSymbol: 'ETH' } }
    },
  }
}

test('Retry-After: se lee del encabezado o del mensaje del limitador', () => {
  assert.equal(retryAfterMs(http429()), 13000)
  assert.equal(retryAfterMs(http429('Rate limit exceeded, retry in 1 second')), 1000)
  assert.equal(retryAfterMs(Object.assign(new Error('x'), { status: 429, retryAfter: '7' })), 7000)
  assert.equal(retryAfterMs(Object.assign(new Error('x'), { status: 429, headers: { 'retry-after': '3' } })), 3000)
  assert.equal(retryAfterMs(http429('Too many requests')), null)
  assert.equal(retryAfterMs(new Error('boom')), null)
})

test('429 en la primera consulta: se reintenta en silencio esperando lo que pide el servidor', async () => {
  const calls = []
  const waits = []
  const q = await requestQuote({
    client: ethClient(calls, [http429(), http429('Rate limit exceeded, retry in 2 seconds')]),
    privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: findDestination('eth-8453'),
    recipient: ME, inputAddress: ME, sleepFn: async (ms) => { waits.push(ms) },
  })
  assert.ok(q)
  assert.equal(waits[0], 13250) // 13 s + margen
  assert.equal(waits[1], 2250)
  assert.ok(calls.length >= 3)
})

test('429 que no se va: tras los reintentos se muestra el error (con tope de espera)', async () => {
  const waits = []
  await assert.rejects(
    requestQuote({
      client: ethClient([], [http429('retry in 120 seconds'), http429('retry in 120 seconds'), http429('retry in 120 seconds'), http429('retry in 120 seconds')]),
      privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: findDestination('eth-8453'),
      recipient: ME, inputAddress: ME, sleepFn: async (ms) => { waits.push(ms) },
    }),
    (e) => e.status === 429,
  )
  assert.equal(waits.length, 3)
  assert.ok(waits.every((w) => w <= 20_000))
})

test('too_many_address_orders (Bitcoin) no se reintenta', async () => {
  let n = 0
  const client = { async quote() { n += 1; throw Object.assign(new Error('HTTP 429'), { status: 429, body: { error: 'too_many_address_orders' } }) } }
  await assert.rejects(requestQuote({ client, privacy: true, sourceChain: src, sourceToken: tok, amount: '0.001', destination: findDestination('btc'), recipient: 'bc1qxyz', inputAddress: ME, sleepFn: noSleep }))
  assert.equal(n, 1)
})

test('llamadas por estimado: sin referencia de precio son 2; con referencia reciente, 1', async () => {
  const dest = findDestination('eth-8453')
  const c1 = []
  await requestQuote({ client: ethClient(c1), privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: dest, recipient: ME, inputAddress: ME, sleepFn: noSleep })
  assert.ok(c1.length <= 2, `primera vez: ${c1.length}`)
  assert.equal(c1[0], parseUsdc('50'))
  // Siguiente estimado (otro monto) del mismo destino: parte del precio conocido.
  const c2 = []
  const q = await requestQuote({ client: ethClient(c2), privacy: true, sourceChain: src, sourceToken: tok, amount: '0.02', destination: dest, recipient: ME, inputAddress: ME, sleepFn: noSleep })
  assert.equal(c2.length, 1, `con referencia: ${c2.length}`)
  assert.notEqual(c2[0], parseUsdc('50'))
  const got = BigInt(q.dest.expectedDestAmount)
  assert.ok(got >= 2n * 10n ** 16n && got <= 2n * 10n ** 16n * 101n / 100n)
})

test('la referencia de precio caduca (90 s) y no se comparte entre destinos', async () => {
  const dest = findDestination('eth-8453')
  const t0 = 1_000_000
  await requestQuote({ client: ethClient([]), privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: dest, recipient: ME, inputAddress: ME, sleepFn: noSleep, now: () => t0 })
  const old = []
  await requestQuote({ client: ethClient(old), privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: dest, recipient: ME, inputAddress: ME, sleepFn: noSleep, now: () => t0 + 91_000 })
  assert.equal(old[0], parseUsdc('50'), 'referencia vencida: vuelve la sonda')
  const other = []
  await requestQuote({ client: ethClient(other), privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: findDestination('eth-1'), recipient: ME, inputAddress: ME, sleepFn: noSleep, now: () => t0 + 91_500 })
  assert.equal(other[0], parseUsdc('50'), 'otro destino: sin referencia')
})

test('mínimo en la moneda de destino se calcula también con referencia (sin sonda)', async () => {
  const { AmountOutOfRangeError } = await import('@silentswap/sdk')
  const dest = findDestination('eth-8453')
  await requestQuote({ client: ethClient([]), privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: dest, recipient: ME, inputAddress: ME, sleepFn: noSleep })
  const client = { async quote() { throw new AmountOutOfRangeError('amount_below_minimum', { payoutAmount: '1', minPayoutAmount: parseUsdc('12').toString(), usdcDecimals: 18 }) } }
  await assert.rejects(
    requestQuote({ client, privacy: true, sourceChain: src, sourceToken: tok, amount: '0.0005', destination: dest, recipient: ME, inputAddress: ME, sleepFn: noSleep }),
    (e) => e.minDest?.symbol === 'ETH' && e.minDest.raw > 0n,
  )
})

test('una consulta nueva cancela la anterior: no pide más ajustes a la API', async () => {
  const ctrl = new AbortController()
  let n = 0
  const client = { async quote(req) { n += 1; ctrl.abort(); const b = req.outputs[0].amount; return { privacy: true, amount: b, payoutAmount: b.toString(), dest: { expectedDestAmount: '1', assetDecimals: 18, assetSymbol: 'ETH' } } } }
  await assert.rejects(
    requestQuote({ client, privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: findDestination('eth-8453'), recipient: ME, inputAddress: ME, sleepFn: noSleep, signal: ctrl.signal }),
    (e) => e instanceof QuoteAbortedError,
  )
  assert.equal(n, 1)
  // ya cancelada desde el inicio: no llama a la API
  n = 0
  await assert.rejects(requestQuote({ client, privacy: true, sourceChain: src, sourceToken: tok, amount: '0.01', destination: findDestination('eth-8453'), recipient: ME, inputAddress: ME, sleepFn: noSleep, signal: ctrl.signal }), QuoteAbortedError)
  assert.equal(n, 0)
})

test('caché: la misma consulta en pocos segundos no vuelve a llamar; en curso se fusiona', async () => {
  let t = 0
  const cache = createQuoteCache({ ttlMs: 8000, now: () => t })
  let calls = 0
  let release
  const gate = new Promise((r) => { release = r })
  const fn = async () => { calls += 1; await gate; return { id: calls } }
  const a = cache.run('k', fn)
  const b = cache.run('k', fn) // llega mientras la primera sigue en curso
  release()
  assert.deepEqual(await a, await b)
  assert.equal(calls, 1)
  t = 5000
  assert.deepEqual(await cache.run('k', fn), { id: 1 })
  assert.equal(calls, 1)
  t = 8001
  assert.deepEqual(await cache.run('k', fn), { id: 2 })
  assert.equal(calls, 2)
  // consultas distintas no se mezclan
  assert.deepEqual(await cache.run('otra', async () => ({ id: 'x' })), { id: 'x' })
})

test('caché: los errores no se guardan (se puede reintentar)', async () => {
  const cache = createQuoteCache({ ttlMs: 8000 })
  let n = 0
  await assert.rejects(cache.run('k', async () => { n += 1; throw new Error('429') }))
  assert.equal(await cache.run('k', async () => { n += 1; return 'ok' }), 'ok')
  assert.equal(n, 2)
})

test('clave de caché: cambia con monto, destino, token de origen y direcciones', () => {
  const base = { privacy: true, sourceChain: src, sourceToken: tok, amount: '20', destination: findDestination('usdc-8453'), recipient: ME, inputAddress: ME }
  const k = quoteCacheKey(base)
  assert.equal(quoteCacheKey({ ...base }), k)
  assert.notEqual(quoteCacheKey({ ...base, amount: '21' }), k)
  assert.notEqual(quoteCacheKey({ ...base, destination: findDestination('eth-8453') }), k)
  assert.notEqual(quoteCacheKey({ ...base, sourceToken: { symbol: 'USDT', decimals: 18 } }), k)
  assert.notEqual(quoteCacheKey({ ...base, recipient: '0x1111111111111111111111111111111111111111' }), k)
  assert.notEqual(quoteCacheKey({ ...base, privacy: false }), k)
})
