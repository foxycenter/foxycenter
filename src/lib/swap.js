import { parseUnits, isAddress } from 'viem'
import { createSilentSwapClient, parseUsdc } from '@silentswap/sdk'
import { createBitcoinAdapter } from './bitcoin.js'
import { sdkBaseUrl } from './config.js'

export function createClient({ integratorId, walletClient, btcAddress }) {
  return createSilentSwapClient({
    baseUrl: sdkBaseUrl(),
    ...(integratorId ? { integratorId } : {}),
    ...(walletClient ? { walletClient } : {}),
    ...(btcAddress ? { walletAdapters: { bitcoin: createBitcoinAdapter(btcAddress) } } : {}),
  })
}

export function isValidEvmAddress(value) {
  return isAddress(String(value ?? '').trim())
}

// wagmi puede marcar "conectado" un instante sin cuentas; sin dirección válida
// la página se comporta como desconectada.
export function isConnectedWithAddress(isConnected, address) {
  return Boolean(isConnected) && isValidEvmAddress(address)
}

// Construye la solicitud de cotización según el modo.
// - Privado + EVM: el monto es el valor en USDC que recibe el destinatario
//   (con integratorId, SilentSwap no acepta monto de entrada exacto en EVM).
// - Privado + BTC origen: monto exacto en BTC (satoshis).
// - Sin privacidad (Simple Bridge): monto exacto de entrada en el token de origen.
export function buildQuoteRequest({
  privacy,
  sourceChain,
  sourceToken,
  sourceAmount,
  receiveUsdc,
  destination,
  recipient,
  inputAddress,
  outputAmount,
  sourceAmountExact,
}) {
  const output = { address: recipient, chainId: destination.chainId }
  if (destination.kind === 'btc') output.dest = destination.btcDest
  else if (destination.dest) output.dest = { ...destination.dest }

  if (!privacy) {
    if (destination.privateOnly) {
      throw new Error('Este destino solo está disponible con PRIVATE activado.')
    }
    const sbOutput = { address: recipient, chainId: destination.chainId }
    if (destination.kind === 'btc') {
      sbOutput.dest = destination.btcDest
    } else {
      // Simple Bridge: destino explícito = USDC en la cadena destino.
      const usdc = destination
      sbOutput.dest = {
        kind: 'evm',
        chainId: usdc.chainId,
        assetId: usdc.usdcAddress,
        assetSymbol: 'USDC',
        assetDecimals: usdc.decimals,
      }
    }
    const req = {
      privacy: false,
      sourceChainId: sourceChain.id,
      amount: sourceAmountExact ?? parseUnits(sourceAmount, sourceToken.decimals),
      outputs: [sbOutput],
    }
    if (inputAddress) req.inputAddress = inputAddress
    if (sourceToken.viaSourceToken) {
      req.sourceToken = {
        address: sourceToken.address,
        decimals: sourceToken.decimals,
        symbol: sourceToken.symbol,
      }
    } else {
      req.sourceAsset = sourceToken.symbol
    }
    return req
  }

  if (sourceChain.kind === 'btc') {
    return {
      privacy: true,
      inputAddress,
      sourceAsset: 'BTC',
      sourceChainId: sourceChain.id,
      amount: parseUnits(sourceAmount, 8),
      outputs: [output],
    }
  }

  const req = {
    privacy: true,
    inputAddress,
    sourceChainId: sourceChain.id,
    outputs: [{ ...output, amount: outputAmount ?? parseUsdc(receiveUsdc) }],
  }
  if (sourceToken.viaSourceToken) {
    req.sourceToken = {
      address: sourceToken.address,
      decimals: sourceToken.decimals,
      symbol: sourceToken.symbol,
    }
  } else {
    req.sourceAsset = sourceToken.symbol
  }
  return req
}


const USDC_DECIMALS = 18
const MAX_QUOTE_PASSES = 3
const PASS_GAP_MS = 1200
const RETRY_GAP_MS = 2500

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function scaleDecimals(amount, fromDecimals, toDecimals) {
  const value = BigInt(amount)
  const from = Number(fromDecimals)
  const to = Number(toDecimals)
  if (from === to) return value
  if (from < to) return value * 10n ** BigInt(to - from)
  return value / 10n ** BigInt(from - to)
}

export function expectedReceive(quote, destDecimals) {
  if (quote?.privacy) {
    if (quote.dest?.expectedDestAmount) return BigInt(quote.dest.expectedDestAmount)
    return scaleDecimals(quote.payoutAmount ?? '0', USDC_DECIMALS, destDecimals)
  }
  if (quote?.outputAmount != null) return BigInt(quote.outputAmount)
  return 0n
}

function nextUsdcBudget(budget, received, target) {
  if (received <= 0n) return budget
  let next = (budget * target + received - 1n) / received
  next = next + (next * 15n) / 10000n
  // Si faltó monto, el siguiente presupuesto debe subir; si sobró (sonda de
  // precio de BTC) puede bajar.
  if (received < target && next <= budget) next = budget + budget / 500n + 1n
  return next
}

function nextInputAmount(input, received, target) {
  if (received <= 0n) return input
  let next = (input * target + received - 1n) / received
  next = next + (next * 15n) / 10000n
  if (next <= input) next = input + input / 500n + 1n
  return next
}

// Error interno para cotizaciones que ya no hacen falta (el usuario siguió escribiendo).
export class QuoteAbortedError extends Error {
  constructor() {
    super('Cotización cancelada: ya hay una consulta más nueva.')
    this.name = 'QuoteAbortedError'
    this.code = 'quote_aborted'
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new QuoteAbortedError()
}

function bodyOf(err) {
  return err?.body && typeof err.body === 'object' ? err.body : {}
}

// Milisegundos que pide el servidor antes de reintentar. El SDK no expone
// Retry-After; el limitador de la API lo escribe en el mensaje
// («Rate limit exceeded, retry in 13 seconds»). null si no lo trae.
export function retryAfterMs(err) {
  const header = err?.retryAfter ?? err?.headers?.['retry-after']
  const fromHeader = Number(header)
  if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader * 1000)
  const text = `${bodyOf(err).message ?? ''} ${err?.message ?? ''}`
  const m = /retry (?:in|after)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds|s|sec|seconds)?/i.exec(text)
  if (!m) return null
  const n = Number(m[1])
  return /^ms|milli/i.test(m[2] ?? '') ? Math.ceil(n) : Math.ceil(n * 1000)
}

const MAX_RETRY_WAIT_MS = 20_000
const QUOTE_RETRIES = 3

// Reintenta en silencio la misma cotización cuando la API responde 429/502/503,
// esperando lo que pide el servidor (con tope) o un retroceso creciente.
// «too_many_address_orders» (límite de órdenes Bitcoin) no se reintenta.
export async function quoteWithRetry(client, request, { retries = QUOTE_RETRIES, signal, sleepFn = sleep } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    throwIfAborted(signal)
    try {
      return await client.quote(request)
    } catch (err) {
      if (attempt >= retries || !isRetryableQuoteError(err)) throw err
      const wait = Math.min(MAX_RETRY_WAIT_MS, (retryAfterMs(err) ?? RETRY_GAP_MS * (attempt + 1)) + 250)
      await sleepFn(wait)
      throwIfAborted(signal)
    }
  }
}

function isCoveredAndTight(quote, target, destDecimals) {
  const received = expectedReceive(quote, destDecimals)
  return received >= target && received <= target + target / 100n
}

function isRetryableQuoteError(err) {
  if (bodyOf(err).error === 'too_many_address_orders') return false
  const status = err?.status ?? err?.statusCode
  return status === 429 || status === 503 || status === 502
}

// Precio reciente por destino (USDC pagado → monto recibido): evita la sonda de
// 50 USDC y deja la mayoría de los estimados en UNA sola llamada.
const PRICE_HINT_TTL_MS = 90_000
export const priceHints = new Map()

function hintKey(destination) {
  return `${destination.key ?? destination.symbol}:${destination.chainId}`
}

// Caché de cotizaciones idénticas (misma consulta en pocos segundos) y fusión de
// consultas iguales que están en curso. Solo guarda éxitos.
export function createQuoteCache({ ttlMs = 8000, now = () => Date.now(), max = 30 } = {}) {
  const done = new Map()
  const pending = new Map()
  return {
    async run(key, fn) {
      const hit = done.get(key)
      if (hit && now() - hit.at < ttlMs) return hit.value
      if (pending.has(key)) return pending.get(key)
      const promise = (async () => {
        try {
          const value = await fn()
          done.set(key, { at: now(), value })
          if (done.size > max) done.delete(done.keys().next().value)
          return value
        } finally {
          pending.delete(key)
        }
      })()
      pending.set(key, promise)
      return promise
    },
    clear() {
      done.clear()
      pending.clear()
    },
  }
}

export function quoteCacheKey({ privacy, sourceChain, sourceToken, amount, destination, recipient, inputAddress }) {
  return JSON.stringify([
    Boolean(privacy), sourceChain?.id, sourceToken?.symbol, sourceToken?.address ?? null,
    String(amount), destination?.key, destination?.chainId, recipient, inputAddress,
  ])
}

// Cotiza para que el destinatario reciba al menos `amount` (unidad del activo de destino),
// usando exact-output del SDK en EVM privado y, si hace falta, 2–3 ajustes.
// Bitcoin como origen es exact-input: no se itera.
export async function requestQuote({
  client,
  privacy,
  sourceChain,
  sourceToken,
  amount,
  destination,
  recipient,
  inputAddress,
  maxPasses = MAX_QUOTE_PASSES,
  signal,
  sleepFn = sleep,
  hints = priceHints,
  now = () => Date.now(),
}) {
  const passes = Math.max(1, Math.min(MAX_QUOTE_PASSES, Number(maxPasses) || 1))
  const base = {
    privacy,
    sourceChain,
    sourceToken,
    sourceAmount: amount,
    receiveUsdc: amount,
    destination,
    recipient,
    inputAddress,
  }

  if (privacy && sourceChain.kind === 'btc') {
    return quoteWithRetry(client, buildQuoteRequest(base), { signal, sleepFn })
  }

  const destDecimals = destination.decimals
  const target = parseUnits(String(amount), destDecimals)
  let last = null

  if (privacy) {
    // Destino con precio que se mueve (BTC, ETH, POL, BNB): el monto escrito está
    // en esa moneda. La primera cotización (50 USDC) solo sirve para conocer el
    // precio; luego se ajusta el presupuesto en USDC al monto escrito.
    // Stablecoins distintas de USDC (USDT…): se parte del monto escrito (≈ 1 USD)
    // y se ajusta, pero sin sonda de precio.
    const toBtc = destination.kind === 'btc' || destination.pricing === 'floating'
    const needsTight = toBtc || destination.pricing === 'stable'
    let budget = toBtc ? parseUsdc('50') : scaleDecimals(target, destDecimals, USDC_DECIMALS)
    // Referencia de precio: (presupuesto USDC → monto recibido). Viene del último
    // estimado de este destino (hasta 90 s) o de la cotización anterior de esta consulta.
    let ref = null
    const hk = hintKey(destination)
    const hint = needsTight ? hints.get(hk) : null
    if (hint && now() - hint.at < PRICE_HINT_TTL_MS && hint.received > 0n && hint.budget > 0n) {
      ref = { budget: hint.budget, received: hint.received }
      budget = nextUsdcBudget(hint.budget, hint.received, target)
    }
    for (let pass = 0; pass < passes; pass += 1) {
      if (pass > 0) await sleepFn(PASS_GAP_MS)
      throwIfAborted(signal)
      const used = budget
      try {
        last = await quoteWithRetry(client, buildQuoteRequest({ ...base, outputAmount: budget }), { signal, sleepFn })
      } catch (err) {
        // Con 429/5xx en un ajuste, USDC conserva la cotización anterior. En los
        // demás destinos la anterior puede ser la sonda de 50 USDC (muy lejos de
        // lo escrito): solo se reutiliza si ya cubre el monto sin pasarse de 1 %.
        if (last && isRetryableQuoteError(err) && (!needsTight || isCoveredAndTight(last, target, destDecimals))) return last
        if (needsTight && ref && err?.code === 'amount_below_minimum' && err.limitAmount) {
          // Mínimo expresado en la moneda de destino (con el precio de la referencia).
          err.minDest = { raw: (ref.received * BigInt(err.limitAmount)) / ref.budget, decimals: destDecimals, symbol: destination.symbol }
        }
        throw err
      }
      const received = expectedReceive(last, destDecimals)
      if (received > 0n && needsTight) {
        ref = { budget: used, received }
        hints.set(hk, { budget: used, received, at: now() })
      }
      // USDC (flujo original): basta con cubrir el monto. Resto de destinos:
      // además no pasarse más de 1 %.
      const covered = received >= target
      const tight = !needsTight || received <= target + target / 100n
      if (covered && tight) return last
      if (received <= 0n) return last
      budget = nextUsdcBudget(budget, received, target)
    }
    return last
  }

  let input = parseUnits(String(amount), sourceToken.decimals)
  for (let pass = 0; pass < passes; pass += 1) {
    if (pass > 0) await sleepFn(PASS_GAP_MS)
    throwIfAborted(signal)
    try {
      last = await quoteWithRetry(client, buildQuoteRequest({ ...base, sourceAmountExact: input }), { signal, sleepFn })
    } catch (err) {
      if (last && isRetryableQuoteError(err)) return last
      throw err
    }
    const received = expectedReceive(last, destDecimals)
    if (received >= target) return last
    input = nextInputAmount(input, received, target)
  }
  return last
}

// Direcciones de relleno SOLO para la cotización en vivo (estimado) cuando aún
// no hay billetera conectada o destinatario. Nunca se usan para una orden: la
// cotización final («Cotizar swap») exige la billetera conectada.
// (La API rechaza 0x…dEaD con HTTP 400; esta dirección sí cotiza.)
export const ESTIMATE_PLACEHOLDER_EVM = '0x1111111111111111111111111111111111111111'
export const ESTIMATE_PLACEHOLDER_BTC = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

// Destinatario efectivo: en EVM, si el usuario no eligió «Enviar a otra
// dirección», es su billetera conectada. Bitcoin siempre exige una dirección.
export function effectiveRecipient({ destinationKind, sendToOther, typedRecipient, connectedAddress }) {
  const typed = String(typedRecipient ?? '').trim()
  if (destinationKind === 'btc') return typed
  if (sendToOther) return typed
  return isValidEvmAddress(connectedAddress) ? connectedAddress : ''
}

// Parámetros de la cotización en vivo, o { skip: motivo } si aún no se puede pedir.
export function liveQuotePlan({
  amount,
  privacy,
  sourceKind,
  destinationKind,
  destinationPrivateOnly,
  connectedAddress,
  recipient,
  btcSender,
  isBtcAddress,
}) {
  const value = Number(amount)
  if (!amount || !Number.isFinite(value) || value <= 0) return { skip: 'amount' }
  if (!privacy && (destinationKind === 'btc' || destinationPrivateOnly || sourceKind === 'btc')) return { skip: 'unsupported' }
  let inputAddress
  if (sourceKind === 'btc') {
    const sender = String(btcSender ?? '').trim()
    if (!sender || !isBtcAddress?.(sender)) return { skip: 'btc-sender' }
    inputAddress = sender
  } else {
    inputAddress = isValidEvmAddress(connectedAddress) ? connectedAddress : ESTIMATE_PLACEHOLDER_EVM
  }
  let to = String(recipient ?? '').trim()
  if (destinationKind === 'btc') {
    if (!to || !isBtcAddress?.(to)) to = ESTIMATE_PLACEHOLDER_BTC
  } else if (!isValidEvmAddress(to)) {
    to = isValidEvmAddress(connectedAddress) ? connectedAddress : ESTIMATE_PLACEHOLDER_EVM
  }
  return { inputAddress, recipient: to }
}

// Mínimo por destinatario (USDC) a partir de un AmountOutOfRangeError del SDK.
export function minimumFromError(error) {
  if (!error || error.code !== 'amount_below_minimum' || !error.limitAmount) return null
  try {
    const decimals = Number.isFinite(error.usdcDecimals) ? error.usdcDecimals : USDC_DECIMALS
    return { raw: BigInt(error.limitAmount), decimals }
  } catch {
    return null
  }
}

// ¿El monto escrito (en USDC) está bajo un mínimo ya conocido?
export function isBelowKnownMinimum(amount, minimum) {
  if (!minimum || !amount) return false
  try {
    return parseUnits(String(amount), minimum.decimals) < minimum.raw
  } catch {
    return false
  }
}

// ¿Se puede usar la cotización en vivo como cotización de la revisión? Solo si
// es la misma consulta (mismos montos y direcciones reales), es privada y le
// quedan al menos `minSeconds` de vigencia: así la revisión muestra los mismos
// números que el estimado.
export function canReuseLiveQuote({ live, key, realInput, realRecipient, now = Date.now(), minSeconds = 60 }) {
  if (!live || live.status !== 'ready' || !live.quote || !key || live.key !== key) return false
  if (!live.quote.privacy || !realInput || !realRecipient) return false
  const exp = Number(live.quote.expiresAt)
  if (!Number.isFinite(exp) || exp <= 0) return false
  const expMs = exp > 1e12 ? exp : exp * 1000
  return expMs - now >= minSeconds * 1000
}
