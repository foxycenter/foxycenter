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
}) {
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
    for (let pass = 0; pass < MAX_QUOTE_PASSES; pass += 1) {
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
  for (let pass = 0; pass < MAX_QUOTE_PASSES; pass += 1) {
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
