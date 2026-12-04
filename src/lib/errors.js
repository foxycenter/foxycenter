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
import { formatUsdcAmount } from './format.js'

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

function isUserRejection(error) {
  const code = error?.code ?? error?.cause?.code
  const name = error?.name ?? ''
  const msg = String(error?.shortMessage ?? error?.message ?? '').toLowerCase()
  return (
    code === 4001 ||
    name === 'UserRejectedRequestError' ||
    msg.includes('user rejected') ||
    msg.includes('user denied') ||
    msg.includes('rejected the request')
  )
}

export function translateError(error) {
  if (!error) return ''
  if (isUserRejection(error)) return 'Cancelaste la operación en tu billetera. No se envió nada.'
  if (error instanceof AmountOutOfRangeError) {
    const limit = error.limitAmount ? formatUsdcAmount(error.limitAmount) : null
    if (error.code === 'amount_below_minimum') {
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

  const msg = String(error?.shortMessage ?? error?.message ?? '')
  if (/failed to fetch|networkerror|load failed/i.test(msg))
    return 'No hay conexión con el servicio de intercambio. Revisa tu conexión e intenta de nuevo.'
  if (/insufficient funds/i.test(msg))
    return 'Saldo insuficiente en la billetera para pagar el monto y la comisión de red.'
  if (msg) return `Ocurrió un error: ${msg}`
  return 'Ocurrió un error inesperado. Intenta de nuevo.'
}
