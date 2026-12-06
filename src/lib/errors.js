import { insufficientBalanceMessage } from './balanceCheck.js'
import {
  AmountOutOfRangeError,
  DepositRevertedError,
  DepositSimulationError,
  ExactInputMismatchError,
  HttpError,
  MaintenanceModeError,
  WalletAdapterRequiredError,
  WalletAddressMismatchError,
} from '@silentswap/sdk'
import { formatUnitsTrim, formatUsdcAmount } from './format.js'
import { WalletChainError } from './walletChain.js'

const API_ERRORS = {
  amount_below_minimum: 'El monto es menor que el mínimo permitido para esta ruta.',
  amount_above_maximum: 'El monto supera el máximo permitido para esta ruta.',
  maintenance_mode: 'SilentSwap está en mantenimiento. Intenta de nuevo en unos minutos.',
  unsupported_source_chain: 'Esta cadena de origen no está disponible en este momento.',
  utxo_source_address_required:
    'Para enviar Bitcoin, SilentSwap necesita la dirección de la billetera Bitcoin que enviará los fondos.',
  utxo_integrator_fee_unsupported:
    'La comisión de integración no aplica a depósitos de Bitcoin por dirección.',
  too_many_address_orders:
    'Hay demasiadas órdenes de Bitcoin en curso desde esta red. Intenta de nuevo en unos minutos.',
  arbitrary_dest_disabled: 'El destino elegido no está habilitado en este momento.',
  invalid_dest_asset_id: 'El activo de destino no está disponible.',
  order_access_required: 'No se pudo leer el estado de la orden. Vuelve a abrirla desde este dispositivo.',
  simple_bridge_quote_failed:
    'No se pudo cotizar esta ruta sin privacidad. Prueba activando PRIVATE u otra combinación.',
  bridge_quote_failed: 'No se pudo cotizar la ruta en este momento. Intenta de nuevo.',
}

const BRIDGE_CODES = {
  INSUFFICIENT_FUNDS:
    'La dirección Bitcoin indicada no tiene fondos disponibles (UTXO) para esta cotización. Revisa el saldo de esa billetera.',
  BLOCKED_WALLET_ADDRESS: 'Esta dirección está bloqueada y no puede usarse.',
  INVALID_OUTPUT_CURRENCY: 'Esta combinación de destino no está disponible en el modo elegido.',
}

// Variantes con las que las billeteras informan «el usuario canceló»:
// - código 4001 (EIP-1193), ACTION_REJECTED (ethers), 5000 (WalletConnect/EIP-1193 «user rejected»)
// - UserRejectedRequestError (viem/wagmi)
// - Trust y otras extensiones: a veces -32603 / -32000 con mensajes como
//   «User rejected the request», «Rejected by user», «User denied transaction
//   signature», «Request rejected», «cancelled», «declined».
const REJECTION_CODES = new Set([4001, 5000, 'ACTION_REJECTED'])
const REJECTION_TEXT = /user (rejected|denied|declined|cancell?ed|refused|closed|dismissed)|(rejected|denied|declined|cancell?ed|refused|dismissed) (by|from) (the )?(user|wallet)|request (was )?(rejected|denied|declined|cancell?ed)|transaction (was )?(rejected|denied|declined|cancell?ed)|rejected the request|signature (was )?(rejected|denied)|denied (message|transaction|typed data)|action[_ ]rejected|user rejection|\bcancell?ed\b|\bdeclined\b|\brejected\b/i

export function isUserRejection(error) {
  const seen = new Set()
  const visit = (e, depth) => {
    if (!e || depth > 5) return false
    if (typeof e === 'string') return REJECTION_TEXT.test(e)
    if (typeof e !== 'object' || seen.has(e)) return false
    seen.add(e)
    if (REJECTION_CODES.has(e.code) || REJECTION_CODES.has(e.error?.code)) return true
    if (e.name === 'UserRejectedRequestError') return true
    const texts = [e.shortMessage, e.message, e.reason, e.details]
    if (texts.some((t) => typeof t === 'string' && REJECTION_TEXT.test(t))) return true
    return [e.cause, e.error, e.data, e.originalError, e.info].some((n) => visit(n, depth + 1))
  }
  return visit(error, 0)
}

export const CANCELLED_MESSAGE = 'Cancelaste la operación en tu billetera. No se envió nada.'
export const WALLET_CANCEL_MESSAGE =
  'Cancelaste la espera. Desde FoxySwap no se envió nada. Si tu billetera todavía muestra una solicitud, recházala o ciérrala antes de volver a intentar.'
export const WALLET_TIMEOUT_MESSAGE =
  'Tu billetera no respondió en 3 minutos. No se envió nada. Revisa si la solicitud sigue abierta en la billetera, ciérrala y vuelve a intentar.'

export const SIGN_RETRY_MESSAGE = 'No se pudo firmar, intenta de nuevo. Tu billetera sigue conectada y no se envió nada nuevo.'

// Fallas del canal WalletConnect (relay, sesión, petición vencida), no del usuario.
const WALLET_TRANSPORT_TEXT = /no matching key|missing or invalid|session (topic )?(doesn't exist|does not exist|not found)|session_request|request expired|relay|websocket|socket (closed|hang up)|stalled|pairing/i
export function isWalletTransportError(error) {
  const msg = String(error?.shortMessage ?? error?.message ?? '') + ' ' + String(error?.cause?.message ?? '')
  return WALLET_TRANSPORT_TEXT.test(msg)
}

export function translateError(error) {
  if (!error) return ''
  if (error?.code === 'wallet_wait_cancelled') return WALLET_CANCEL_MESSAGE
  if (error?.code === 'wallet_wait_timeout') return WALLET_TIMEOUT_MESSAGE
  if (error?.code === 'insufficient_balance') return insufficientBalanceMessage(error)
  if (isUserRejection(error)) return CANCELLED_MESSAGE
  if (error instanceof AmountOutOfRangeError) {
    const limit = error.limitAmount ? formatUsdcAmount(error.limitAmount) : null
    if (error.code === 'amount_below_minimum') {
      if (error.minDest && limit) {
        return `El monto es menor que el mínimo: ${limit} USDC, unos ${formatUnitsTrim(error.minDest.raw, error.minDest.decimals, 8)} ${error.minDest.symbol}. Sube el monto.`
      }
      return limit
        ? `El monto es menor que el mínimo: ${limit} USDC por destinatario.`
        : API_ERRORS.amount_below_minimum
    }
    return limit
      ? `El monto supera el máximo permitido: ${limit} USDC.`
      : API_ERRORS.amount_above_maximum
  }
  if (error instanceof MaintenanceModeError) return API_ERRORS.maintenance_mode
  if (error instanceof DepositSimulationError)
    return 'La simulación del depósito falló. No se firmó ni se envió nada.'
  if (error instanceof DepositRevertedError)
    return 'La transacción de depósito fue revertida en la cadena. Revisa el explorador antes de reintentar.'
  if (error instanceof ExactInputMismatchError)
    return 'La cotización cambió respecto al monto que aprobaste. Pide una cotización nueva.'
  if (error instanceof WalletAdapterRequiredError)
    return 'Se necesita una billetera compatible para firmar esta operación.'
  if (error instanceof WalletAddressMismatchError)
    return 'La cuenta conectada no coincide con la dirección usada en la cotización. Pide una cotización nueva.'

  if (error instanceof HttpError) {
    const body = error.body && typeof error.body === 'object' ? error.body : {}
    if (body.errorCode && BRIDGE_CODES[body.errorCode]) return BRIDGE_CODES[body.errorCode]
    if (body.error && API_ERRORS[body.error]) return API_ERRORS[body.error]
    if (error.status === 429) return 'Demasiadas solicitudes seguidas. Espera un momento y vuelve a intentar.'
    if (error.status === 401) return API_ERRORS.order_access_required
    if (error.status === 403) return 'El servicio rechazó la solicitud desde este dominio.'
    if (error.status >= 500) return 'El servicio de intercambio no respondió correctamente. Intenta de nuevo en unos minutos.'
    if (typeof body.message === 'string' && body.message) return `No se pudo completar la solicitud: ${body.message}`
    return `No se pudo completar la solicitud (código ${error.status}).`
  }

  if (error instanceof WalletChainError) {
    if (error.code === 'still-wrong-chain' || error.code === 'client-wrong-chain')
      return 'Tu billetera sigue en otra red. Cambia a la red de origen en la billetera y vuelve a intentar.'
    return 'No se pudo cambiar la red de la billetera. Cámbiala a la red de origen y vuelve a intentar.'
  }

  const msg = String(error?.shortMessage ?? error?.message ?? '')
  const code = error?.code ?? error?.cause?.code
  if (/does not match the target chain|chain mismatch|ChainMismatch|ConnectorChainMismatch/i.test(msg) || error?.name === 'ChainMismatchError')
    return 'Tu billetera está en una red distinta a la de origen. Cambia de red en la billetera y vuelve a intentar.'
  if (code === 4902 || /unrecognized chain|chain.*not (been )?added|ChainNotConfigured/i.test(msg))
    return 'Tu billetera no tiene esa red agregada. Agrégala en la billetera y vuelve a intentar.'
  if (code === -32002 || /already pending|request.*pending/i.test(msg))
    return 'Ya hay una solicitud abierta en tu billetera. Ábrela y confírmala o recházala, y vuelve a intentar.'
  if (/connector not connected|ConnectorNotConnected|not connected/i.test(msg))
    return 'La billetera no está conectada. Conéctala y vuelve a intentar.'
  if (isWalletTransportError(error)) return SIGN_RETRY_MESSAGE
  if (/unknown rpc error/i.test(msg))
    return 'Tu billetera rechazó la solicitud sin mostrar el motivo. No se envió nada. Abre la billetera, confirma que está en la red de origen y vuelve a intentar; si se repite, desconéctala y vuelve a conectarla.'
  if (/allowance|approve/i.test(msg) && /revert/i.test(msg))
    return 'La aprobación del token no se completó. No se envió el swap. Vuelve a intentar.'
  if (/gas required exceeds|exceeds the balance|insufficient funds for gas/i.test(msg))
    return 'No alcanza el saldo para pagar la comisión de red (gas) en esa red.'
  if (/timeout|timed out/i.test(msg))
    return 'La operación tardó demasiado. Revisa tu billetera e intenta de nuevo.'
  if (/failed to fetch|networkerror|load failed/i.test(msg))
    return 'No hay conexión con el servicio de intercambio. Revisa tu conexión e intenta de nuevo.'
  if (/insufficient funds/i.test(msg))
    return 'Saldo insuficiente en la billetera para pagar el monto y la comisión de red.'
  if (msg && typeof console !== 'undefined') console.warn('[FoxySwap] error sin traducción:', msg)
  if (msg) return 'Ocurrió un error inesperado y no se envió nada. Intenta de nuevo; si se repite, recarga la página.'
  return 'Ocurrió un error inesperado. Intenta de nuevo.'
}
