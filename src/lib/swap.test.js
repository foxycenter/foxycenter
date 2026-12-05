import { test } from 'node:test'
import assert from 'node:assert/strict'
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
