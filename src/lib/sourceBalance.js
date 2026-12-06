// Lógica pura del renglón discreto de saldo / Máx. Sin UI.
import { formatBalanceAmount, formatUnitsTrim } from './format.js'

export const PREVIEW_SALDO_AMOUNT = 1_250_000n * 1_000_000_000n // 1.250.000 SQGROW (9 decimales)
export const PREVIEW_SALDO_DECIMALS = 9
export const PREVIEW_SALDO_SYMBOL = 'SQGROW'
export const PREVIEW_SALDO_ADDRESS = '0xF104000000000000000000000000000000001F81'

// Solo con billetera conectada, origen EVM y un token elegido.
export function canShowSourceBalance({ connected, isBtcSource, token }) {
  if (!connected || isBtcSource || !token) return false
  return Boolean(token.isNative || token.address)
}

// Máx rellena el campo del monto con el saldo de ORIGEN. En FoxySwap el monto
// de un swap EVM es lo que recibe el destinatario, no lo que pagas: mostrar Máx
// ahí pondría p. ej. 1.250.000 en un campo de USDC. Solo se muestra cuando el
// usuario escribe lo que paga (amountMode === 'input') y el token no es nativo
// (en nativos haría falta reservar gas).
export function canShowMax({ amountMode, isNative }) {
  return amountMode === 'input' && !isNative
}

export function formatSourceBalanceLabel(value, decimals, symbol, maxFraction = 6) {
  if (value === undefined || value === null) return ''
  const amount = formatBalanceAmount(value, decimals, maxFraction)
  if (!amount || amount === '—') return ''
  return symbol ? `${amount} ${symbol}` : amount
}

// Valor para el input: punto decimal, sin agrupar miles, recortando ceros.
export function maxAmountInput(value, decimals) {
  if (value === undefined || value === null) return ''
  const places = Number.isInteger(decimals) ? decimals : 18
  const text = formatUnitsTrim(value, places, places)
  if (!text || text === '—') return ''
  return text
}

// Flag de vista previa local: solo si el llamador lo habilita (import.meta.env.DEV
// en la app). En producción enabled queda en false y esto siempre devuelve null.
export function readDevPreviewSaldo(search = '', { enabled = false } = {}) {
  if (!enabled) return null
  const raw = String(search ?? '')
  const query = raw.startsWith('?') ? raw.slice(1) : raw
  const params = new URLSearchParams(query.split('#')[0])
  if (params.get('previewSaldo') !== '1') return null
  return {
    address: PREVIEW_SALDO_ADDRESS,
    chainId: 1,
    tokenSymbol: PREVIEW_SALDO_SYMBOL,
    value: PREVIEW_SALDO_AMOUNT,
    decimals: PREVIEW_SALDO_DECIMALS,
    symbol: PREVIEW_SALDO_SYMBOL,
    isNative: false,
  }
}
