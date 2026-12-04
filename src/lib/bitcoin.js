// Soporte opcional de billeteras Bitcoin inyectadas (Unisat, OKX, Xverse).
// SilentSwap exige la dirección Bitcoin del remitente para cotizar BTC como origen.
// Si hay una billetera inyectada, se usa para leer la dirección y, si la cotización
// devuelve un PSBT, para firmarlo.

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function detectProvider() {
  if (typeof window === 'undefined') return null
  if (window.unisat) return { id: 'unisat', name: 'UniSat', api: window.unisat }
  if (window.okxwallet?.bitcoin) return { id: 'okx', name: 'OKX Wallet', api: window.okxwallet.bitcoin }
  const xverse = window.XverseProviders?.BitcoinProvider ?? window.BitcoinProvider
  if (xverse?.request) return { id: 'xverse', name: 'Xverse', api: xverse, xverse: true }
  return null
}

export function detectBitcoinWallet() {
  const p = detectProvider()
  return p ? { id: p.id, name: p.name } : null
}

export async function connectBitcoinWallet() {
  const p = detectProvider()
  if (!p) return null
  if (p.xverse) {
    const res = await p.api.request('getAccounts', { purposes: ['payment'] })
    const accounts = res?.result ?? res
    const payment = Array.isArray(accounts)
      ? accounts.find((a) => a.purpose === 'payment') ?? accounts[0]
      : null
    return payment?.address ? { id: p.id, name: p.name, address: payment.address } : null
  }
  const accounts = await p.api.requestAccounts()
  return accounts?.[0] ? { id: p.id, name: p.name, address: accounts[0] } : null
}

async function signAndBroadcast(psbtHex) {
  const p = detectProvider()
  if (!p) throw new Error('No se detectó una billetera Bitcoin en este navegador.')
  if (p.xverse) {
    const res = await p.api.request('signPsbt', {
      psbt: psbtHex,
      broadcast: true,
      signInputs: {},
    })
    const txid = res?.result?.txid ?? res?.txid
    if (!txid) throw new Error('La billetera Bitcoin no devolvió el identificador de la transacción.')
    return txid
  }
  const signed = await p.api.signPsbt(psbtHex)
  return p.api.pushPsbt(signed)
}

// Adaptador para el SDK. Sin billetera inyectada, la firma no está disponible;
// la dirección igual se envía para que la API acepte la cotización.
export function createBitcoinAdapter(address) {
  return {
    activeAddress: address,
    async signAndSendPsbt(audit) {
      return signAndBroadcast(toHex(audit.psbt))
    },
  }
}

export function isLikelyBitcoinAddress(value) {
  const v = String(value ?? '').trim()
  if (/^(bc1)[02-9ac-hj-np-z]{11,71}$/i.test(v)) return true
  if (/^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(v)) return true
  return false
}
