import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseUsdc } from '@silentswap/sdk'
import {
  amountToInput,
  exceedsBalance,
  formatUsd,
  initialBudget,
  nativeGasReserve,
  nextPayBudget,
  parsePayInput,
  percentOfBalance,
  requestPayQuote,
  requestSimplePayQuote,
  sourceDebit,
  tokensForUsd,
  unitPriceText,
  usdForTokens,
  usdModeAvailable,
  withinTolerance,
} from './payAmount.js'

const SQ = { symbol: 'SQGROW', decimals: 9, address: '0xb72E76cCf005313868DB7b48070901a44629da98', viaSourceToken: true }
const ETH_CHAIN = { id: 1, kind: 'evm', name: 'Ethereum' }
const USDC_BASE = { key: 'usdc-8453', kind: 'evm', symbol: 'USDC', chainId: 8453, decimals: 6, chainName: 'Base' }
const PH = '0x1111111111111111111111111111111111111111'
const TOK = (n) => BigInt(Math.round(n * 1e9)) // SQGROW (9 dec)

// Mercado falso parecido al real (6 dic 2026): ~345 SQGROW por USDC, con un
// poco de no linealidad, y quote.amount = presupuesto × 1,01 (comisiones).
function fakeMarket({ perUsdc = 345, curve = 0.00002, minBudget = 0n } = {}) {
  const calls = []
  async function quoteFn(req) {
    const budget = req.outputs[0].amount
    calls.push(budget)
    if (budget < minBudget) {
      const e = new Error('below'); e.code = 'amount_below_minimum'; e.limitAmount = minBudget.toString(); throw e
    }
    const usdc = Number(budget) / 1e18
    const tokens = usdc * perUsdc * (1 + curve * usdc)
    const debit = TOK(tokens)
    return {
      privacy: true,
      amount: ((budget * 101n) / 100n).toString(),
      payoutAmount: budget.toString(),
      sourceInput: { amount: debit.toString(), decimals: 9, asset: 'SQGROW' },
      bridge: { sourceAmount: debit.toString() },
      dest: { expectedDestAmount: String(Math.floor(usdc * 0.99 * 1e6)), assetDecimals: 6, assetSymbol: 'USDC' },
    }
  }
  return { quoteFn, calls }
}

const base = { sourceChain: ETH_CHAIN, sourceToken: SQ, destination: USDC_BASE, recipient: PH, inputAddress: PH, sleepFn: async () => {} }

test('cálculo inverso en tokens: nunca cobra más de lo escrito y queda a ≤0,75 %', async () => {
  const m = fakeMarket()
  const target = TOK(138924.2311) // 50 % de 277,848.4622
  const r = await requestPayQuote({ ...base, mode: 'token', target, hints: new Map(), quoteFn: m.quoteFn })
  assert.ok(r.debit <= target, 'no se pasa del monto pagado')
  assert.ok(withinTolerance(r.debit, target), `cerca del objetivo: ${r.debit} vs ${target}`)
  assert.ok(r.passes <= 3 && m.calls.length <= 3)
  assert.equal(m.calls[0], parseUsdc('50'), 'sin precio previo, la primera es la sonda de 50 USDC')
})

test('con precio reciente del mismo par basta 1–2 cotizaciones', async () => {
  const hints = new Map()
  const m = fakeMarket()
  await requestPayQuote({ ...base, mode: 'token', target: TOK(100000), hints, quoteFn: m.quoteFn })
  const m2 = fakeMarket()
  const r = await requestPayQuote({ ...base, mode: 'token', target: TOK(120000), hints, quoteFn: m2.quoteFn })
  assert.ok(m2.calls.length <= 2, `usó ${m2.calls.length}`)
  assert.ok(r.debit <= TOK(120000))
})

test('modo USD: target en USDC, 1 cotización sin sonda y sin pasarse', async () => {
  const m = fakeMarket()
  const target = parseUsdc('148.7')
  const r = await requestPayQuote({ ...base, mode: 'usd', target, hints: new Map(), quoteFn: m.quoteFn })
  assert.equal(m.calls.length, 1)
  assert.ok(r.usd <= target && withinTolerance(r.usd, target))
})

test('mínimo de SilentSwap: se traduce a tokens con el precio de la sonda', async () => {
  const m = fakeMarket({ minBudget: parseUsdc('10') })
  await assert.rejects(
    requestPayQuote({ ...base, mode: 'token', target: TOK(500), hints: new Map(), quoteFn: m.quoteFn }),
    (err) => err.code === 'amount_below_minimum' && err.minPay && err.minPay.unit === 'SQGROW' && err.minPay.raw > TOK(3000),
  )
})

test('si ninguna cotización queda por debajo, error (nunca se acepta una que cobre de más)', async () => {
  const quoteFn = async (req) => ({ privacy: true, amount: '1', sourceInput: { amount: (TOK(1e9)).toString() } })
  await assert.rejects(
    requestPayQuote({ ...base, mode: 'token', target: TOK(10), hints: new Map(), quoteFn, maxPasses: 2 }),
    (err) => err.code === 'pay_not_reached',
  )
})

test('presupuesto inicial: stablecoin ≈ 1 USD menos 1,5 %; USD ÷ 1,01', () => {
  const usdcBsc = { symbol: 'USDC', decimals: 18 }
  assert.equal(initialBudget({ mode: 'token', target: 100n * 10n ** 18n, sourceToken: usdcBsc }).budget, parseUsdc('98.5'))
  const usd = initialBudget({ mode: 'usd', target: parseUsdc('101'), sourceToken: SQ }).budget
  assert.ok(usd < parseUsdc('100') && usd > parseUsdc('99.6'))
  assert.equal(initialBudget({ mode: 'token', target: TOK(1), sourceToken: SQ }).probe, true)
})

test('nextPayBudget baja si cobró de más y sube si cobró de menos', () => {
  assert.ok(nextPayBudget(1000n, 1100n, 1000n) < 1000n)
  assert.ok(nextPayBudget(1000n, 900n, 1000n) > 1000n)
})

test('porcentajes 25 / 50 / MAX sobre el saldo', () => {
  const bal = TOK(277848.4622)
  assert.equal(percentOfBalance(bal, 25), bal / 4n)
  assert.equal(percentOfBalance(bal, 50), bal / 2n)
  assert.equal(percentOfBalance(bal, 100), bal)
  assert.equal(amountToInput(percentOfBalance(bal, 50), 9), '138924.2311')
  assert.equal(percentOfBalance(0n, 50), 0n)
})

test('MAX en nativo deja la reserva de gas; 50 % nunca se come la reserva', () => {
  const one = 10n ** 18n
  const reserve = nativeGasReserve(1)
  assert.equal(reserve, 2_000_000_000_000_000n)
  assert.equal(percentOfBalance(one, 100, { isNative: true, reserve }), one - reserve)
  const tiny = 3_000_000_000_000_000n // 0,003 ETH
  assert.equal(percentOfBalance(tiny, 50, { isNative: true, reserve }), tiny - reserve)
  assert.equal(percentOfBalance(1_000_000_000_000_000n, 100, { isNative: true, reserve }), 0n)
  // con gasPrice alto, la reserva crece (400k gas × 2)
  assert.equal(nativeGasReserve(1, 10_000_000_000n), 8_000_000_000_000_000n)
  assert.equal(nativeGasReserve(8453), 300_000_000_000_000n)
})

test('amountToInput redondea hacia abajo (nunca supera el saldo)', () => {
  assert.equal(amountToInput(123456789123456789n, 18), '0.12345678')
  assert.equal(amountToInput(0n, 18), '')
})

test('saldo insuficiente en vivo', () => {
  assert.equal(exceedsBalance(TOK(10), TOK(9)), true)
  assert.equal(exceedsBalance(TOK(9), TOK(9)), false)
  assert.equal(exceedsBalance(TOK(9), null), false)
  assert.equal(parsePayInput('1.5', 9), 1_500_000_000n)
  assert.equal(parsePayInput('', 9), null)
  assert.equal(parsePayInput('abc', 9), null)
  assert.equal(parsePayInput('0', 9), null)
})

test('conversión token ⇄ USD con el precio implícito de la cotización', () => {
  const rate = { debit: TOK(104338.397144822), usd: parseUsdc('303') }
  const usd = usdForTokens(TOK(138924.2311), rate)
  assert.equal(formatUsd(usd), '$403.44')
  const back = tokensForUsd(usd, rate)
  assert.ok(back <= TOK(138924.2311) && back > TOK(138924.23))
  assert.equal(usdForTokens(TOK(1), null), null)
  assert.equal(tokensForUsd(parseUsdc('1'), { debit: 0n, usd: 0n }), null)
})

test('modo USD solo en privado EVM (sin precio fiable se oculta)', () => {
  assert.equal(usdModeAvailable({ privacy: true, isBtcSource: false }), true)
  assert.equal(usdModeAvailable({ privacy: false, isBtcSource: false }), false)
  assert.equal(usdModeAvailable({ privacy: true, isBtcSource: true }), false)
})

test('precio unitario y cobro de la cotización', () => {
  const q = {
    privacy: true,
    sourceInput: { amount: '104339662733949' },
    dest: { expectedDestAmount: '211004459792733160', assetDecimals: 18, assetSymbol: 'ETH' },
  }
  assert.equal(sourceDebit(q), 104339662733949n)
  assert.equal(unitPriceText(q, { sourceSymbol: 'SQGROW', sourceDecimals: 9, destDecimals: 18 }), '1 SQGROW ≈ 0.0000020223 ETH')
})

test('PRIVATE OFF: una sola cotización con monto de entrada exacto', async () => {
  const seen = []
  const quoteFn = async (req) => { seen.push(req); return { inputFormatted: '1', outputFormatted: '0.9' } }
  const r = await requestSimplePayQuote({ ...base, target: TOK(1000), quoteFn })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].privacy, false)
  assert.equal(seen[0].amount, TOK(1000))
  assert.equal(r.debit, TOK(1000))
})

import { DIFF_WARN_BPS, feeUsdValue, formatDiff, receiveUsdValue, usdDiffBps } from './payAmount.js'

test('USD de lo recibido: USDC directo o destQuoteUsd; sin dato → null', () => {
  assert.equal(receiveUsdValue({ privacy: true, dest: { assetSymbol: 'USDC', assetDecimals: 6, expectedDestAmount: '297079215' } }), parseUsdc('297.079215'))
  assert.equal(receiveUsdValue({ privacy: true, dest: { assetSymbol: 'ETH', assetDecimals: 18, expectedDestAmount: '1', destQuoteUsd: 795.44 } }), parseUsdc('795.44'))
  assert.equal(receiveUsdValue({ privacy: true, dest: { assetSymbol: 'ETH', assetDecimals: 18, expectedDestAmount: '1' } }), null)
  assert.equal(receiveUsdValue({ privacy: false }), null)
})

test('diferencia % entre pagado y recibido (como SilentSwap: -8.00%)', () => {
  const bps = usdDiffBps(parseUsdc('864.65'), parseUsdc('795.44'))
  assert.equal(bps, -800)
  assert.equal(formatDiff(bps), '(-8.00%)')
  assert.ok(bps < DIFF_WARN_BPS)
  assert.equal(formatDiff(usdDiffBps(parseUsdc('100'), parseUsdc('99'))), '(-1.00%)')
  assert.equal(usdDiffBps(null, parseUsdc('1')), null)
  assert.equal(formatDiff(null), '')
})

test('comisión en USD = servicio + integración (+ gas de destino si viene)', () => {
  assert.equal(feeUsdValue({ privacy: true, serviceFee: parseUsdc('1.5').toString(), integratorFee: parseUsdc('1.5').toString() }), parseUsdc('3'))
  assert.equal(feeUsdValue({ privacy: true, serviceFee: parseUsdc('1').toString(), integratorFee: '0', dest: { destGasUsd: 0.5 } }), parseUsdc('1.5'))
  assert.equal(feeUsdValue({ privacy: false }), null)
})
