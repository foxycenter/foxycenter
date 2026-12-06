// Saldo del token de origen: reglas puras (sin UI) y la vista previa de desarrollo.
import { formatBalanceAmount } from './format.js'

// Saldo de prueba para capturas locales: 277,848.4622 SQGROW (9 decimales).
export const PREVIEW_SALDO_AMOUNT = 277_848_462_200_000n
export const PREVIEW_SALDO_DECIMALS = 9
export const PREVIEW_SALDO_SYMBOL = 'SQGROW'
export const PREVIEW_SALDO_ADDRESS = '0xF104000000000000000000000000000000001F81'

// Solo con billetera conectada, origen EVM y un token elegido.
export function canShowSourceBalance({ connected, isBtcSource, token }) {
  if (!connected || isBtcSource || !token) return false
  return Boolean(token.isNative || token.address)
}

export function formatSourceBalanceLabel(value, decimals, symbol, maxFraction = 6) {
  if (value === undefined || value === null) return ''
  const amount = formatBalanceAmount(value, decimals, maxFraction)
  if (!amount || amount === '—') return ''
  return symbol ? `${amount} ${symbol}` : amount
}

// Flag de vista previa local: solo si el llamador lo habilita (import.meta.env.DEV
// en la app). En producción enabled queda en false y esto siempre devuelve null.
export function readDevPreviewSaldo(search = '', { enabled = false } = {}) {
  if (!enabled) return null
  const raw = String(search ?? '')
  const query = raw.startsWith('?') ? raw.slice(1) : raw
  const params = new URLSearchParams(query.split('#')[0])
  if (params.get('previewSaldo') !== '1') return null
  const dest = params.get('dest')
  return {
    address: PREVIEW_SALDO_ADDRESS,
    chainId: 1,
    tokenSymbol: PREVIEW_SALDO_SYMBOL,
    value: PREVIEW_SALDO_AMOUNT,
    decimals: PREVIEW_SALDO_DECIMALS,
    symbol: PREVIEW_SALDO_SYMBOL,
    isNative: false,
    destKey: dest && /^[a-z0-9-]{1,40}$/.test(dest) ? dest : null,
  }
}
