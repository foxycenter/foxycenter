// Resumen SANITIZADO de la cadena de causas de un error (viem/wagmi/WalletConnect)
// para el panel ?diag=1. Antes solo se veía "An unknown RPC error occurred", que es
// el mensaje genérico de viem: el motivo real que devuelve la billetera viaja en
// `cause.details` / `cause.code`. Aquí se extrae sin direcciones, claves ni IDs.
import { sanitizeDiagText } from './connDiag.js'

const MAX_LEVELS = 4

function textOf(e) {
  if (e == null) return ''
  if (typeof e === 'string') return e
  return e.details || e.shortMessage || e.message || ''
}

function cleanLine(s, max = 150) {
  // Una sola línea, sin saltos; sanitizeDiagText oculta URIs wc:, tokens, hex largo y UUID.
  const oneLine = String(s ?? '').replace(/\s+/g, ' ').trim()
  // Direcciones 0x… (40 hex) y claves/hash más largos.
  const noAddr = oneLine.replace(/0x[0-9a-fA-F]{8,}/g, '0x…')
  return sanitizeDiagText(noAddr, max)
}

// Devuelve { name, code, msg, c1, c2, c3 }: campos planos y cortos.
export function describeErrorChain(error) {
  if (!error) return {}
  const out = {
    name: String(error.name || typeof error).slice(0, 40),
    code: error.code ?? '',
    msg: cleanLine(error.shortMessage || error.message || error),
  }
  let cur = error.cause
  for (let i = 1; i <= MAX_LEVELS - 1 && cur; i += 1) {
    const code = cur.code ?? ''
    const body = cleanLine(textOf(cur))
    out[`c${i}`] = cleanLine(`${cur.name || 'Error'}${code !== '' ? ` code=${code}` : ''}: ${body}`, 160)
    cur = cur.cause
  }
  return out
}
