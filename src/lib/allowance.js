// Aprobación EXACTA del token antes de placeOrder (en vez de «ilimitada»).
//
// @silentswap/sdk 2.3.0, SilentSwap.ensureAllowance (src/client.ts): si la
// asignación no alcanza, firma approve(spender, maxUint256) — fijo en el SDK,
// sin opción para cambiarlo. Pero placeOrder primero llama a hasAllowance y,
// si la asignación ya alcanza, no pide ninguna aprobación. Por eso FoxySwap
// aprueba antes exactamente el monto que el SDK va a exigir, con el mismo
// token, spender, cadena y monto que usa el SDK (allowanceTarget/hasAllowance).
import { isAddress } from 'viem'
import { WalletChainError } from './walletChain.js'
import { ERC20_ALLOWANCE_ABI, NATIVE_TOKEN_SENTINEL, isBtcPsbtDeposit, isUtxoDeposit } from '@silentswap/sdk'

// Igual que SilentSwap.allowanceTarget + el monto de hasAllowance. Solo para
// cotizaciones privadas; null si no hay que aprobar nada (nativo, BTC, etc.).
export function allowanceRequirement(quote) {
  if (!quote?.privacy || !quote.deposit) return null
  if (isUtxoDeposit(quote.deposit) || isBtcPsbtDeposit(quote.deposit)) return null
  if (quote.bridge) {
    if (quote.bridge.sourceToken === NATIVE_TOKEN_SENTINEL) return null
    if (!isAddress(quote.bridge.sourceToken)) return null
    return {
      token: quote.bridge.sourceToken,
      spender: quote.deposit.to,
      chainId: Number(quote.bridge.sourceChainId),
      amount: BigInt(quote.bridge.sourceAmount),
    }
  }
  if (!quote.usdc || !quote.gateway) return null
  return {
    token: quote.usdc,
    spender: quote.gateway,
    chainId: Number(quote.deposit.chainId),
    amount: BigInt(quote.amount),
  }
}

// Aprueba exactamente `amount` si la asignación actual no alcanza.
// publicClient: cliente de lectura en la cadena del token. walletClient: viem.
// resolveChain(chainId) devuelve la cadena viem del token a aprobar. La red NUNCA
// se toma de walletClient.chain (puede venir desactualizada, p. ej. Ethereum).
export async function approveExactIfNeeded({ quote, walletClient, publicClient, resolveChain, onStatus }) {
  const need = allowanceRequirement(quote)
  if (!need) return { approved: false, reason: 'not-needed' }
  const chain = resolveChain?.(need.chainId)
  if (!chain || Number(chain.id) !== need.chainId) {
    throw new WalletChainError('no-chain', need.chainId, `Red ${need.chainId} no disponible`)
  }
  const account = walletClient?.account
  if (!account || !publicClient) return { approved: false, reason: 'no-wallet' }
  const read = () =>
    publicClient.readContract({
      address: need.token,
      abi: ERC20_ALLOWANCE_ABI,
      functionName: 'allowance',
      args: [account.address, need.spender],
    })
  const current = BigInt(await read())
  if (current >= need.amount) return { approved: false, reason: 'sufficient', requirement: need }

  // Igual que el SDK: algunos tokens (USDT) revierten approve(N) si la
  // asignación actual no es cero. Primero se lleva a cero.
  if (current > 0n) {
    onStatus?.('reset')
    const resetHash = await walletClient.writeContract({
      account,
      chain,
      address: need.token,
      abi: ERC20_ALLOWANCE_ABI,
      functionName: 'approve',
      args: [need.spender, 0n],
    })
    await publicClient.waitForTransactionReceipt({ hash: resetHash, timeout: 120_000 })
  }

  onStatus?.('approve')
  const hash = await walletClient.writeContract({
    account,
    chain,
    address: need.token,
    abi: ERC20_ALLOWANCE_ABI,
    functionName: 'approve',
    args: [need.spender, need.amount],
  })
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 })
  if (receipt?.status === 'reverted') {
    const err = new Error('La aprobación del token fue revertida en la cadena.')
    err.approveTxHash = hash
    throw err
  }
  // Espera a que el RPC de lectura vea la nueva asignación (puede ir un bloque atrás),
  // para que placeOrder no pida una aprobación ilimitada por un dato viejo.
  for (let i = 0; i < 6; i += 1) {
    if (BigInt(await read()) >= need.amount) break
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return { approved: true, approveTxHash: hash, requirement: need }
}
