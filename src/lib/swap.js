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

  if (!privacy) {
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
  if (next <= budget) next = budget + budget / 500n + 1n
  return next
}

function nextInputAmount(input, received, target) {
  if (received <= 0n) return input
  let next = (input * target + received - 1n) / received
  next = next + (next * 15n) / 10000n
  if (next <= input) next = input + input / 500n + 1n
  return next
}

function isRetryableQuoteError(err) {
  const status = err?.status ?? err?.statusCode
  return status === 429 || status === 503 || status === 502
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
    return client.quote(buildQuoteRequest(base))
  }

  const destDecimals = destination.decimals
  const target = parseUnits(String(amount), destDecimals)
  let last = null

  if (privacy) {
    let budget =
      destination.kind === 'btc' ? parseUsdc('50') : scaleDecimals(target, destDecimals, USDC_DECIMALS)
    for (let pass = 0; pass < passes; pass += 1) {
      if (pass > 0) await sleep(PASS_GAP_MS)
      try {
        last = await client.quote(buildQuoteRequest({ ...base, outputAmount: budget }))
      } catch (err) {
        if (last && isRetryableQuoteError(err)) return last
        throw err
      }
      const received = expectedReceive(last, destDecimals)
      if (received >= target) return last
      budget = nextUsdcBudget(budget, received, target)
    }
    return last
  }

  let input = parseUnits(String(amount), sourceToken.decimals)
  for (let pass = 0; pass < passes; pass += 1) {
    if (pass > 0) await sleep(PASS_GAP_MS)
    try {
      last = await client.quote(buildQuoteRequest({ ...base, sourceAmountExact: input }))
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
  connectedAddress,
  recipient,
  btcSender,
  isBtcAddress,
}) {
  const value = Number(amount)
  if (!amount || !Number.isFinite(value) || value <= 0) return { skip: 'amount' }
  if (!privacy && (destinationKind === 'btc' || sourceKind === 'btc')) return { skip: 'unsupported' }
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
