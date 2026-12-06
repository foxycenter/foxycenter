// «Escribe cuánto pagas»: con Integrator ID, SilentSwap NO acepta monto de
// origen exacto en EVM privado (la API responde 400 «sourceAmount is not
// supported on integrator orders», probado el 6 dic 2026 con el SDK 2.3.0).
// Por eso se cotiza en exact-output (outputs[].amount = presupuesto en USDC)
// y se busca el presupuesto cuyo cobro real quede JUSTO por debajo de lo que
// el usuario quiere pagar:
//   - modo token: cobro = tokens de origen que se descuentan (sourceInput/bridge)
//   - modo USD:   cobro = quote.amount (USDC que vale lo que pagas, ≈ USD)
// Nunca se acepta una cotización que cobre más de lo escrito.
import { formatUnits, parseUnits } from 'viem'
import { parseUsdc } from '@silentswap/sdk'
import { buildQuoteRequest, expectedReceive, QuoteAbortedError, quoteWithRetry } from './swap.js'
import { formatUnitsTrim } from './format.js'

export const USDC_WIRE_DECIMALS = 18 // unidades de outputs[].amount / quote.amount (parseUsdc)
export const PAY_MAX_PASSES = 3
export const PAY_TOLERANCE_BPS = 75n // aceptar si cobra entre 99,25 % y 100 % de lo escrito
export const PAY_SAFETY_BPS = 30n // al corregir, apuntar 0,3 % por debajo
const PAY_PASS_GAP_MS = 1200
const PROBE_USDC = '50'
const HINT_TTL_MS = 90_000
const STABLES = new Set(['USDC', 'USDT', 'DAI', 'USDC.E', 'USDBC', 'FDUSD'])

export const payHints = new Map()

export class PayAmountError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PayAmountError'
    this.code = code
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Tokens de origen que se descuentan con esta cotización (unidades base).
export function sourceDebit(quote) {
  if (!quote) return 0n
  try {
    if (quote.sourceInput?.amount != null) return BigInt(quote.sourceInput.amount)
    if (quote.bridge?.sourceAmount != null) return BigInt(quote.bridge.sourceAmount)
    if (quote.privacy && quote.amount != null) return BigInt(quote.amount)
    if (quote.inputAmount != null) return BigInt(quote.inputAmount)
  } catch {
    return 0n
  }
  return 0n
}

// Valor en USDC (≈ USD) de lo que pagas, según la cotización privada. null si no hay.
export function quoteUsdValue(quote) {
  if (!quote?.privacy || quote.amount == null) return null
  try {
    return BigInt(quote.amount)
  } catch {
    return null
  }
}

// ¿Hay un precio en USD fiable? Solo en privado EVM (la cotización trae quote.amount).
export function usdModeAvailable({ privacy, isBtcSource }) {
  return Boolean(privacy) && !isBtcSource
}

export function parsePayInput(text, decimals) {
  const t = String(text ?? '').trim()
  if (!t || !/^\d*\.?\d*$/.test(t) || t === '.') return null
  try {
    const v = parseUnits(t, decimals)
    return v > 0n ? v : null
  } catch {
    return null
  }
}

function mulDiv(a, b, c) {
  return c === 0n ? 0n : (a * b) / c
}

function pairKey({ sourceChain, sourceToken, destination }) {
  return `${sourceChain?.id}:${(sourceToken?.address ?? sourceToken?.symbol ?? '').toLowerCase()}>${destination?.key ?? destination?.symbol}`
}

function isStable(token) {
  return STABLES.has(String(token?.symbol ?? '').toUpperCase())
}

// Primer presupuesto (USDC del destinatario) para el monto escrito.
// - USD: quote.amount = presupuesto + comisiones (~1 %) → target / 1,01.
// - token con precio reciente: proporción del último presupuesto/cobro.
// - stablecoin: ≈ 1 USD por token, menos 1,5 %.
// - otro token sin precio: sonda de 50 USDC (solo para conocer el precio).
export function initialBudget({ mode, target, sourceToken, hint }) {
  if (hint && hint.budget > 0n) {
    const ref = mode === 'usd' ? hint.usd : hint.debit
    if (ref > 0n) return { budget: shave(mulDiv(hint.budget, target, ref)), probe: false }
  }
  if (mode === 'usd') return { budget: shave((target * 10000n) / 10100n), probe: false }
  if (isStable(sourceToken)) {
    const asUsdc = scaleUnits(target, sourceToken.decimals, USDC_WIRE_DECIMALS)
    return { budget: (asUsdc * 9850n) / 10000n, probe: false }
  }
  return { budget: parseUsdc(PROBE_USDC), probe: true }
}

function scaleUnits(v, from, to) {
  if (from === to) return v
  return from < to ? v * 10n ** BigInt(to - from) : v / 10n ** BigInt(from - to)
}

function shave(v) {
  return v - (v * PAY_SAFETY_BPS) / 10000n
}

// Siguiente presupuesto: corrección proporcional hacia el objetivo, un poco por debajo.
export function nextPayBudget(budget, charged, target) {
  if (charged <= 0n) return budget
  return shave(mulDiv(budget, target, charged))
}

export function withinTolerance(charged, target) {
  return charged <= target && charged >= target - (target * PAY_TOLERANCE_BPS) / 10000n
}

// Cotiza para que lo cobrado (tokens o USDC según `mode`) quede ≤ `target` y lo
// más cerca posible. Máximo `maxPasses` cotizaciones (sonda incluida).
// Devuelve { quote, charged, debit, usd, passes }.
export async function requestPayQuote({
  client,
  sourceChain,
  sourceToken,
  destination,
  recipient,
  inputAddress,
  mode = 'token',
  target,
  maxPasses = PAY_MAX_PASSES,
  hints = payHints,
  signal,
  sleepFn = sleep,
  now = () => Date.now(),
  quoteFn,
}) {
  if (!target || target <= 0n) throw new PayAmountError('pay_amount', 'Monto inválido')
  const passes = Math.max(1, Math.min(PAY_MAX_PASSES, Number(maxPasses) || 1))
  const key = pairKey({ sourceChain, sourceToken, destination })
  const cached = hints.get(key)
  const hint = cached && now() - cached.at < HINT_TTL_MS ? cached : null
  let { budget } = initialBudget({ mode, target, sourceToken, hint })
  const doQuote = quoteFn ?? ((req) => quoteWithRetry(client, req, { signal, sleepFn }))
  let best = null
  let ref = hint ? { budget: hint.budget, charged: mode === 'usd' ? hint.usd : hint.debit } : null
  let used = 0
  for (let pass = 0; pass < passes; pass += 1) {
    if (signal?.aborted) throw new QuoteAbortedError()
    if (pass > 0) await sleepFn(PAY_PASS_GAP_MS)
    if (signal?.aborted) throw new QuoteAbortedError()
    if (budget <= 0n) break
    const req = buildQuoteRequest({
      privacy: true,
      sourceChain,
      sourceToken,
      destination,
      recipient,
      inputAddress,
      outputAmount: budget,
    })
    let q
    try {
      used += 1
      q = await doQuote(req)
    } catch (err) {
      if (err?.code === 'amount_below_minimum' && err.limitAmount && mode === 'usd' && !ref) {
        // En USD, quote.amount = presupuesto × 1,01: el mínimo se traduce directo.
        err.minPay = { raw: (BigInt(err.limitAmount) * 101n) / 100n + 1n, decimals: USDC_WIRE_DECIMALS, unit: 'USD' }
      } else if (err?.code === 'amount_below_minimum' && err.limitAmount && ref?.charged > 0n && ref.budget > 0n) {
        const minBudget = BigInt(err.limitAmount)
        err.minPay = {
          raw: mulDiv(ref.charged, minBudget, ref.budget) + 1n,
          decimals: mode === 'usd' ? USDC_WIRE_DECIMALS : sourceToken.decimals,
          unit: mode === 'usd' ? 'USD' : sourceToken.symbol,
        }
      }
      if (best && err?.code !== 'amount_below_minimum') break
      throw err
    }
    const debit = sourceDebit(q)
    const usd = quoteUsdValue(q) ?? 0n
    const charged = mode === 'usd' ? usd : debit
    if (debit > 0n && usd > 0n) hints.set(key, { budget, debit, usd, at: now() })
    if (charged <= 0n) break
    ref = { budget, charged }
    if (charged <= target && (!best || charged > best.charged)) {
      best = { quote: q, charged, debit, usd }
    }
    if (withinTolerance(charged, target)) break
    budget = nextPayBudget(budget, charged, target)
  }
  if (!best) throw new PayAmountError('pay_not_reached', 'No se pudo ajustar la cotización al monto que pagas.')
  return { ...best, passes: used }
}

// ---- Saldo, porcentajes y MAX ------------------------------------------------

// Reserva de gas para MAX en tokens nativos (unidades base, 18 decimales).
// Mínimo fijo por red; si se conoce el gasPrice, 400 000 gas × 2 de margen.
const GAS_FLOOR = {
  1: 2_000_000_000_000_000n, // 0,002 ETH
  56: 2_000_000_000_000_000n, // 0,002 BNB
  137: 500_000_000_000_000_000n, // 0,5 POL
  43114: 50_000_000_000_000_000n, // 0,05 AVAX
}
const L2_FLOOR = 300_000_000_000_000n // 0,0003 ETH (Base, Arbitrum, Optimism…)

export function nativeGasReserve(chainId, gasPrice) {
  const floor = GAS_FLOOR[Number(chainId)] ?? L2_FLOOR
  let byPrice = 0n
  try {
    if (gasPrice != null) byPrice = BigInt(gasPrice) * 400_000n * 2n
  } catch {
    byPrice = 0n
  }
  return byPrice > floor ? byPrice : floor
}

// Monto para 25 / 50 / 100 (MAX). En nativos nunca toca la reserva de gas.
export function percentOfBalance(balance, pct, { isNative = false, reserve = 0n } = {}) {
  if (balance == null || balance <= 0n) return 0n
  const spendable = isNative ? (balance > reserve ? balance - reserve : 0n) : balance
  if (pct >= 100) return spendable
  const part = (balance * BigInt(pct)) / 100n
  return part < spendable ? part : spendable
}

// Texto para el campo: siempre redondea HACIA ABAJO (nunca supera el saldo).
export function amountToInput(value, decimals, maxFraction = 8) {
  if (value == null || value <= 0n) return ''
  const t = formatUnitsTrim(value, decimals, Math.min(decimals, maxFraction))
  return t === '—' ? '' : t
}

export function exceedsBalance(payUnits, balance) {
  if (payUnits == null || balance == null) return false
  return payUnits > balance
}

// ---- Conversión token ⇄ USD con el precio implícito de la cotización ---------

// rate = { debit, usd } de la última cotización de este par.
export function usdForTokens(tokens, rate) {
  if (!rate || !rate.debit || rate.debit <= 0n || tokens == null) return null
  return mulDiv(tokens, rate.usd, rate.debit)
}

export function tokensForUsd(usd, rate) {
  if (!rate || !rate.usd || rate.usd <= 0n || usd == null) return null
  return mulDiv(usd, rate.debit, rate.usd)
}

export function formatUsd(usdUnits) {
  if (usdUnits == null) return ''
  const n = Number(formatUnits(usdUnits, USDC_WIRE_DECIMALS))
  if (!Number.isFinite(n)) return ''
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// «1 SQGROW ≈ 0.0000022091 ETH» con el precio implícito de la cotización.
export function unitPriceText(quote, { sourceSymbol, sourceDecimals, destDecimals }) {
  const debit = sourceDebit(quote)
  const received = expectedReceive(quote, destDecimals)
  const destSymbol = quote?.dest?.assetSymbol ?? (quote?.privacy ? 'USDC' : '')
  if (debit <= 0n || received <= 0n || !destSymbol) return ''
  const dDec = quote?.dest?.assetDecimals ?? destDecimals
  const ratio = Number(formatUnits(received, dDec)) / Number(formatUnits(debit, sourceDecimals))
  if (!Number.isFinite(ratio) || ratio <= 0) return ''
  const text = ratio.toLocaleString('en-US', { maximumSignificantDigits: 5, useGrouping: false })
  return `1 ${sourceSymbol} ≈ ${text} ${destSymbol}`
}

export function payHintKey(args) {
  return pairKey(args)
}

// Simple Bridge (PRIVATE OFF): la API sí acepta monto de entrada exacto. Una sola cotización.
export async function requestSimplePayQuote({ client, sourceChain, sourceToken, destination, recipient, inputAddress, target, signal, sleepFn = sleep, quoteFn }) {
  if (!target || target <= 0n) throw new PayAmountError('pay_amount', 'Monto inválido')
  const req = buildQuoteRequest({
    privacy: false,
    sourceChain,
    sourceToken,
    destination,
    recipient,
    inputAddress,
    sourceAmountExact: target,
  })
  const doQuote = quoteFn ?? ((r) => quoteWithRetry(client, r, { signal, sleepFn }))
  const q = await doQuote(req)
  return { quote: q, charged: target, debit: target, usd: null, passes: 1 }
}

// ---- Valor en USD de lo que recibes y diferencia con lo que pagas ------------

// USD (unidades de 18 decimales) de lo que recibe el destinatario, solo con dato
// de la cotización: destino USDC → su monto esperado; otro destino →
// dest.destQuoteUsd que trae SilentSwap. Sin dato, null (no se inventa).
export function receiveUsdValue(quote) {
  if (!quote?.privacy) return null
  const d = quote.dest
  try {
    if (d) {
      if (String(d.assetSymbol ?? '').toUpperCase() === 'USDC' && d.expectedDestAmount != null) {
        return scaleUnits(BigInt(d.expectedDestAmount), Number(d.assetDecimals), USDC_WIRE_DECIMALS)
      }
      const n = Number(d.destQuoteUsd)
      if (d.destQuoteUsd != null && Number.isFinite(n) && n > 0) return parseUnits(n.toFixed(6), USDC_WIRE_DECIMALS)
      return null
    }
    if (quote.payoutAmount != null) return BigInt(quote.payoutAmount) // USDC directo
  } catch {
    return null
  }
  return null
}

// Diferencia en puntos básicos (recibido vs pagado): -800 = -8,00 %.
export function usdDiffBps(payUsd, receiveUsd) {
  if (payUsd == null || receiveUsd == null || payUsd <= 0n) return null
  return Number(((receiveUsd - payUsd) * 10000n) / payUsd)
}

export const DIFF_WARN_BPS = -500 // aviso discreto si se pierde más de 5 %

export function formatDiff(bps) {
  if (bps == null) return ''
  const sign = bps > 0 ? '+' : bps < 0 ? '-' : ''
  return `(${sign}${(Math.abs(bps) / 100).toFixed(2)}%)`
}

// Comisión estimada en USD: servicio + integración (USDC) + gas de destino si viene.
export function feeUsdValue(quote) {
  if (!quote?.privacy) return null
  try {
    let fee = BigInt(quote.serviceFee ?? '0') + BigInt(quote.integratorFee ?? '0')
    const gas = Number(quote.dest?.destGasUsd)
    if (Number.isFinite(gas) && gas > 0) fee += parseUnits(gas.toFixed(6), USDC_WIRE_DECIMALS)
    return fee > 0n ? fee : null
  } catch {
    return null
  }
}
