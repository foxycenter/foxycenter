import { formatUnits } from 'viem'
import { formatUsdc } from '@silentswap/sdk'

// Formatea unidades base (string | bigint) a texto legible, recortando ceros.
export function formatUnitsTrim(value, decimals, maxFraction = 8) {
  if (value === undefined || value === null || value === '') return '—'
  let text
  try {
    text = formatUnits(BigInt(value), decimals)
  } catch {
    return String(value)
  }
  return trimDecimal(text, maxFraction)
}

export function trimDecimal(text, maxFraction = 8) {
  if (!text.includes('.')) return text
  const [int, frac = ''] = text.split('.')
  let f = frac.slice(0, maxFraction).replace(/0+$/, '')
  return f ? `${int}.${f}` : int
}

export function formatUsdcAmount(value, maxFraction = 4) {
  if (value === undefined || value === null || value === '') return '—'
  try {
    return trimDecimal(formatUsdc(value), maxFraction)
  } catch {
    return String(value)
  }
}

export function shortAddress(addr, size = 6) {
  if (!addr) return ''
  if (addr.length <= size * 2 + 2) return addr
  return `${addr.slice(0, size + 2)}…${addr.slice(-size)}`
}

// expiresAt viene en segundos Unix.
export function formatExpiry(expiresAt) {
  if (!expiresAt) return '—'
  const ms = expiresAt > 1e12 ? expiresAt : expiresAt * 1000
  return new Date(ms).toLocaleTimeString('es-419', { hour: '2-digit', minute: '2-digit' })
}

export function secondsUntil(expiresAt) {
  if (!expiresAt) return null
  const ms = expiresAt > 1e12 ? expiresAt : expiresAt * 1000
  return Math.max(0, Math.floor((ms - Date.now()) / 1000))
}

// Valida y normaliza un monto escrito por el usuario ("1,5" -> "1.5").
export function normalizeAmountInput(text) {
  return String(text ?? '')
    .replace(/\s/g, '')
    .replace(',', '.')
    .replace(/[^0-9.]/g, '')
}

// Saldo en pantalla, como en SilentSwap: miles con coma y punto decimal
// (277,848.4622), recortado con formatUnitsTrim (hasta 6 decimales).
export function formatBalanceAmount(value, decimals, maxFraction = 6) {
  const text = formatUnitsTrim(value, decimals, maxFraction)
  if (!text || text === '—' || !/^-?\d+(\.\d+)?$/.test(text)) return text
  const neg = text.startsWith('-')
  const [int, frac] = (neg ? text.slice(1) : text).split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${neg ? '-' : ''}${grouped}${frac ? `.${frac}` : ''}`
}
