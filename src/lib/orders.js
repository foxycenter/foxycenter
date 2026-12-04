// Persistencia local de la orden privada en curso.
// La referencia incluye `accessToken`, la única credencial de lectura de la orden.
// Se guarda SOLO en localStorage: nunca en la URL, en logs ni en analítica.

const KEY = 'foxyswap.orden.v1'

export function saveOrder(record) {
  try {
    localStorage.setItem(KEY, JSON.stringify(record))
  } catch {
    // almacenamiento no disponible (modo privado del navegador)
  }
}

export function loadOrder() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.reference?.id) return null
    return parsed
  } catch {
    return null
  }
}

export function clearOrder() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignorar
  }
}

export const STATUS_LABELS = {
  AWAITING_DEPOSIT: 'Esperando tu depósito',
  DROPPED: 'Depósito no detectado todavía',
  OPEN: 'Depósito recibido',
  FULFILLING: 'Enviando al destinatario',
  FULFILLED: 'Pago enviado',
  CLAIM_READY: 'Pago confirmado',
  COMPLETED: 'Completado',
  FAILED: 'Falló',
  ABORTED: 'Cancelado',
  UNKNOWN: 'Estado desconocido',
}

export const TERMINAL_STATUSES = new Set(['COMPLETED', 'FAILED', 'ABORTED'])

export const STATUS_STEPS = [
  { key: 'deposit', label: 'Depósito', statuses: ['AWAITING_DEPOSIT', 'DROPPED'] },
  { key: 'received', label: 'Recibido', statuses: ['OPEN'] },
  { key: 'sending', label: 'Envío', statuses: ['FULFILLING', 'FULFILLED', 'CLAIM_READY'] },
  { key: 'done', label: 'Completado', statuses: ['COMPLETED'] },
]

export function stepIndexFor(status) {
  const i = STATUS_STEPS.findIndex((s) => s.statuses.includes(status))
  return i
}
