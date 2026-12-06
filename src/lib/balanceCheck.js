// Revisa el saldo ANTES de abrir la billetera: si no alcanza para pagar, no tiene
// sentido pedir el cambio de red ni la aprobación (en Trust, además, el botón
// «Aprobar» sale desactivado con saldo cero y el usuario queda esperando).
//
// Solo mira lo que el flujo va a mover: el token (o la moneda nativa) y el monto
// exactos que ya calcula allowance.js / la cotización. No incluye gas.
// Si la lectura falla, tarda o el caso no se entiende, NO bloquea: la billetera
// y el SDK siguen siendo la autoridad. Solo bloquea con un saldo leído y menor.
import { formatUnits } from 'viem'
import { NATIVE_TOKEN_SENTINEL } from '@silentswap/sdk'
import { allowanceRequirement } from './allowance.js'

export const ERC20_BALANCE_ABI = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
]

export class InsufficientBalanceError extends Error {
  constructor({ need, have, symbol, decimals, chainName }) {
    super('Saldo insuficiente')
    this.name = 'InsufficientBalanceError'
    this.code = 'insufficient_balance'
    this.need = need
    this.have = have
    this.symbol = symbol ?? null
    this.decimals = decimals ?? null
    this.chainName = chainName ?? null
  }
}

// Qué hay que tener para esta cotización: { kind: 'erc20'|'native', token, chainId, amount } o null.
export function balanceRequirement(quote) {
  if (!quote?.privacy || !quote.deposit) return null
  const erc20 = allowanceRequirement(quote)
  if (erc20) return { kind: 'erc20', token: erc20.token, chainId: erc20.chainId, amount: erc20.amount }
  if (quote.bridge && quote.bridge.sourceToken === NATIVE_TOKEN_SENTINEL) {
    try {
      return { kind: 'native', token: null, chainId: Number(quote.bridge.sourceChainId), amount: BigInt(quote.bridge.sourceAmount) }
    } catch {
      return null
    }
  }
  return null
}

function withTimeout(promise, ms) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms) }),
  ]).finally(() => clearTimeout(timer))
}

// describe: { symbol, decimals, address|null (token), chainName } del token que el usuario eligió pagar;
// solo se usa para el mensaje si coincide con el token exigido.
// Devuelve { status: 'ok'|'skipped'|'unknown', ... } o lanza InsufficientBalanceError.
export async function checkSourceBalance({ quote, account, publicClient, describe, timeoutMs = 8000 }) {
  const need = balanceRequirement(quote)
  if (!need || !need.amount || need.amount <= 0n) return { status: 'skipped' }
  if (!account || !publicClient) return { status: 'unknown' }
  let have
  try {
    have = need.kind === 'native'
      ? await withTimeout(publicClient.getBalance({ address: account }), timeoutMs)
      : await withTimeout(publicClient.readContract({ address: need.token, abi: ERC20_BALANCE_ABI, functionName: 'balanceOf', args: [account] }), timeoutMs)
    have = BigInt(have)
  } catch {
    return { status: 'unknown' }
  }
  if (have >= need.amount) return { status: 'ok', need: need.amount, have }
  const matches = describe && (need.kind === 'native'
    ? !describe.address
    : describe.address && String(describe.address).toLowerCase() === String(need.token).toLowerCase())
  throw new InsufficientBalanceError({
    need: need.amount,
    have,
    symbol: matches ? describe.symbol : null,
    decimals: matches ? describe.decimals : null,
    chainName: describe?.chainName ?? null,
  })
}

// Lee el saldo del token de origen (nativo o ERC-20). Si falla, tarda o faltan
// datos, devuelve null: la UI no muestra nada y no lanza error.
export async function readSourceBalance({ account, publicClient, token, timeoutMs = 8000 }) {
  if (!account || !publicClient || !token) return null
  const isNative = Boolean(token.isNative)
  if (!isNative && !token.address) return null
  try {
    const have = isNative
      ? await withTimeout(publicClient.getBalance({ address: account }), timeoutMs)
      : await withTimeout(publicClient.readContract({
          address: token.address,
          abi: ERC20_BALANCE_ABI,
          functionName: 'balanceOf',
          args: [account],
        }), timeoutMs)
    return BigInt(have)
  } catch {
    return null
  }
}

export function insufficientBalanceMessage(err) {
  const where = err.chainName ? ` en ${err.chainName}` : ''
  if (err.symbol && Number.isInteger(err.decimals)) {
    const trim = (v) => {
      const t = formatUnits(v, err.decimals)
      const [i, f = ''] = t.split('.')
      const cut = f.slice(0, 6).replace(/0+$/, '')
      return cut ? `${i}.${cut}` : i
    }
    return `Saldo insuficiente de ${err.symbol}${where}. Necesitas ${trim(err.need)} y tu billetera tiene ${trim(err.have)}. No se abrió la billetera ni se envió nada.`
  }
  return `Saldo insuficiente${where} para este swap. No se abrió la billetera ni se envió nada.`
}
