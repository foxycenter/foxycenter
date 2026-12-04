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
      amount: parseUnits(sourceAmount, sourceToken.decimals),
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
    outputs: [{ ...output, amount: parseUsdc(receiveUsdc) }],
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
