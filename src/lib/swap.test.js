import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { priceHints } from './swap.js'
import { AmountOutOfRangeError, parseUsdc } from '@silentswap/sdk'
import {
  ESTIMATE_PLACEHOLDER_BTC,
  ESTIMATE_PLACEHOLDER_EVM,
  effectiveRecipient,
  isBelowKnownMinimum,
  isConnectedWithAddress,
  liveQuotePlan,
  minimumFromError,
  requestQuote,
} from './swap.js'

const ME = '0xf104000000000000000000000000000000001f81'
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const isBtc = (v) => /^bc1[a-z0-9]{20,}$/.test(v)

test('conectado solo con dirección válida', () => {
  assert.equal(isConnectedWithAddress(true, ME), true)
  assert.equal(isConnectedWithAddress(true, undefined), false)
  assert.equal(isConnectedWithAddress(true, ''), false)
  assert.equal(isConnectedWithAddress(false, ME), false)
})

test('destinatario: EVM usa la billetera conectada salvo «Enviar a otra dirección»', () => {
  assert.equal(effectiveRecipient({ destinationKind: 'evm', sendToOther: false, typedRecipient: '', connectedAddress: ME }), ME)
  assert.equal(effectiveRecipient({ destinationKind: 'evm', sendToOther: false, typedRecipient: OTHER, connectedAddress: ME }), ME)
  assert.equal(effectiveRecipient({ destinationKind: 'evm', sendToOther: true, typedRecipient: ` ${OTHER} `, connectedAddress: ME }), OTHER)
  assert.equal(effectiveRecipient({ destinationKind: 'evm', sendToOther: false, typedRecipient: '', connectedAddress: undefined }), '')
  assert.equal(effectiveRecipient({ destinationKind: 'btc', sendToOther: false, typedRecipient: 'bc1qxyz', connectedAddress: ME }), 'bc1qxyz')
})

test('cotización en vivo: sin monto no cotiza', () => {
  assert.deepEqual(liveQuotePlan({ amount: '', privacy: true, sourceKind: 'evm', destinationKind: 'evm' }), { skip: 'amount' })
  assert.deepEqual(liveQuotePlan({ amount: '0', privacy: true, sourceKind: 'evm', destinationKind: 'evm' }), { skip: 'amount' })
})

test('cotización en vivo: sin billetera usa direcciones de relleno', () => {
  const plan = liveQuotePlan({ amount: '20', privacy: true, sourceKind: 'evm', destinationKind: 'evm', connectedAddress: null, recipient: '' })
  assert.deepEqual(plan, { inputAddress: ESTIMATE_PLACEHOLDER_EVM, recipient: ESTIMATE_PLACEHOLDER_EVM })
})

test('cotización en vivo: con billetera usa la dirección conectada', () => {
  const plan = liveQuotePlan({ amount: '20', privacy: true, sourceKind: 'evm', destinationKind: 'evm', connectedAddress: ME, recipient: '' })
  assert.deepEqual(plan, { inputAddress: ME, recipient: ME })
  const other = liveQuotePlan({ amount: '20', privacy: true, sourceKind: 'evm', destinationKind: 'evm', connectedAddress: ME, recipient: OTHER })
  assert.equal(other.recipient, OTHER)
})

test('cotización en vivo: destino BTC sin dirección usa relleno; origen BTC exige remitente', () => {
  const toBtc = liveQuotePlan({ amount: '0.001', privacy: true, sourceKind: 'evm', destinationKind: 'btc', connectedAddress: ME, recipient: '', isBtcAddress: isBtc })
  assert.equal(toBtc.recipient, ESTIMATE_PLACEHOLDER_BTC)
  const fromBtc = liveQuotePlan({ amount: '0.001', privacy: true, sourceKind: 'btc', destinationKind: 'evm', btcSender: '', isBtcAddress: isBtc })
  assert.deepEqual(fromBtc, { skip: 'btc-sender' })
  assert.deepEqual(liveQuotePlan({ amount: '5', privacy: false, sourceKind: 'evm', destinationKind: 'btc' }), { skip: 'unsupported' })
})

test('mínimo leído del error real del SDK', () => {
  const err = new AmountOutOfRangeError('amount_below_minimum', {
    payoutAmount: parseUsdc('5').toString(),
    minPayoutAmount: parseUsdc('13').toString(),
    usdcDecimals: 18,
  })
  const min = minimumFromError(err)
  assert.equal(min.raw, parseUsdc('13'))
  assert.equal(isBelowKnownMinimum('12.99', min), true)
  assert.equal(isBelowKnownMinimum('13', min), false)
  assert.equal(isBelowKnownMinimum('100', min), false)
  assert.equal(minimumFromError(new Error('x')), null)
  assert.equal(isBelowKnownMinimum('1', null), false)
})

test('requestQuote con maxPasses 1 pide una sola cotización (estimado en vivo)', async () => {
  let calls = 0
  const client = {
    async quote() {
      calls += 1
      return { privacy: true, payoutAmount: parseUsdc('99').toString(), amount: parseUsdc('101').toString() }
    },
  }
  const q = await requestQuote({
    client,
    privacy: true,
    sourceChain: { id: 56, kind: 'evm' },
    sourceToken: { symbol: 'USDC', decimals: 18 },
    amount: '100',
    destination: { chainId: 8453, kind: 'evm', decimals: 6 },
    recipient: ME,
    inputAddress: ME,
    maxPasses: 1,
  })
  assert.equal(calls, 1)
  assert.ok(q)
})

// ---- BTC como destino y consistencia estimado/revisión ----
import { canReuseLiveQuote } from './swap.js'

beforeEach(() => priceHints.clear())

function btcClient(priceUsdcPerBtc, seen) {
  // Cotiza exact-output: devuelve los satoshis que equivalen al presupuesto en USDC.
  return {
    async quote(req) {
      const budget = req.outputs[0].amount // USDC 18 dec
      seen.push(budget)
      const sats = (budget * 100_000_000n) / (BigInt(priceUsdcPerBtc) * 10n ** 18n)
      return { privacy: true, amount: budget, payoutAmount: budget.toString(), dest: { expectedDestAmount: sats.toString(), assetDecimals: 8, assetSymbol: 'BTC' } }
    },
  }
}
const btcDest = { kind: 'btc', chainId: 20000000000001, decimals: 8, symbol: 'BTC', btcDest: { kind: 'utxo' } }
const evmSrc = { id: 56, kind: 'evm' }
const usdcTok = { symbol: 'USDC', decimals: 18 }

test('BTC destino: 0.001 BTC se cotiza por su equivalente en USDC, no por 50 USDC fijos', async () => {
  const seen = []
  const q = await requestQuote({
    client: btcClient(100_000, seen), privacy: true, sourceChain: evmSrc, sourceToken: usdcTok,
    amount: '0.001', destination: btcDest, recipient: 'bc1qxyz', inputAddress: ME,
  })
  const final = seen[seen.length - 1]
  assert.equal(seen[0], parseUsdc('50')) // sonda de precio
  assert.ok(final >= parseUsdc('100') && final < parseUsdc('101.5'), `final=${final}`) // 0.001 BTC ≈ 100 USDC
  const got = BigInt(q.dest.expectedDestAmount)
  assert.ok(got >= 100_000n && got <= 101_000n, `sats=${got}`)
})

test('BTC destino: un monto chico no se infla al piso de 50 USDC', async () => {
  const seen = []
  const q = await requestQuote({
    client: btcClient(100_000, seen), privacy: true, sourceChain: evmSrc, sourceToken: usdcTok,
    amount: '0.0002', destination: btcDest, recipient: 'bc1qxyz', inputAddress: ME,
  })
  assert.ok(BigInt(q.dest.expectedDestAmount) <= 20_200n)
  assert.ok(seen[seen.length - 1] < parseUsdc('21'))
})

test('BTC destino bajo el mínimo: el error trae el mínimo en BTC', async () => {
  let n = 0
  const client = {
    async quote(req) {
      n += 1
      if (n === 1) return { privacy: true, amount: req.outputs[0].amount, payoutAmount: req.outputs[0].amount.toString(), dest: { expectedDestAmount: '50000', assetDecimals: 8, assetSymbol: 'BTC' } }
      throw new AmountOutOfRangeError('amount_below_minimum', { payoutAmount: '1', minPayoutAmount: parseUsdc('10').toString(), usdcDecimals: 18 })
    },
  }
  await assert.rejects(
    requestQuote({ client, privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '0.00001', destination: btcDest, recipient: 'bc1qxyz', inputAddress: ME }),
    (e) => e.minDest?.symbol === 'BTC' && e.minDest.raw === 10000n,
  )
})

test('revisión reutiliza el estimado solo si es la misma consulta y sigue vigente', () => {
  const now = 1_800_000_000_000
  const live = { status: 'ready', key: 'k', quote: { privacy: true, expiresAt: now / 1000 + 120 } }
  const ok = { live, key: 'k', realInput: ME, realRecipient: ME, now }
  assert.equal(canReuseLiveQuote(ok), true)
  assert.equal(canReuseLiveQuote({ ...ok, key: 'otra' }), false)
  assert.equal(canReuseLiveQuote({ ...ok, realInput: null }), false)
  assert.equal(canReuseLiveQuote({ ...ok, now: now + 100_000 }), false) // vence en < 60 s
  assert.equal(canReuseLiveQuote({ ...ok, live: { ...live, status: 'loading' } }), false)
  assert.equal(canReuseLiveQuote({ ...ok, live: { ...live, quote: { privacy: false } } }), false)
})

test('EVM: la cotización itera hasta cubrir lo escrito (estimado = revisión)', async () => {
  const dest = { kind: 'evm', chainId: 8453, decimals: 6, symbol: 'USDC' }
  // El destino recibe 0.4 % menos que el presupuesto (costo de puente).
  const client = {
    async quote(req) {
      const budget = req.outputs[0].amount
      const got = ((budget * 996n) / 1000n) / 10n ** 12n
      return { privacy: true, amount: budget, payoutAmount: budget.toString(), dest: { expectedDestAmount: got.toString(), assetDecimals: 6, assetSymbol: 'USDC' } }
    },
  }
  const q = await requestQuote({ client, privacy: true, sourceChain: evmSrc, sourceToken: usdcTok, amount: '20', destination: dest, recipient: ME, inputAddress: ME })
  assert.ok(BigInt(q.dest.expectedDestAmount) >= 20_000_000n)
})
