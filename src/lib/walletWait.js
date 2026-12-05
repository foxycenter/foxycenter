// Espera de una acción de la billetera (aprobar, firmar, cambiar de red) con
// salida garantizada: el usuario puede cancelar la espera y hay un tope de tiempo.
//
// Motivo: la extensión de Trust Wallet, al pulsar «Cancelar» en el permiso del
// token, a veces no rechaza la promesa ni la resuelve nunca; la página se quedaba
// en «Esperando tu billetera…» sin error. Aquí la espera siempre termina:
//  - cancel(): el usuario toca «Cancelar»
//  - timeout: la billetera no responde en `timeoutMs` (3 min por defecto)
//  - touch(): el progreso real (p. ej. el permiso ya se firmó y se espera el bloque)
//    reinicia el reloj, para no cortar una aprobación lenta que sí avanza.
// Si la billetera responde DESPUÉS de cancelar o de agotar el tiempo, la respuesta
// se descarta (nunca vuelve al flujo).

export const WALLET_WAIT_TIMEOUT_MS = 180_000

export class WalletWaitCancelled extends Error {
  constructor() {
    super('Cancelaste la espera de la billetera.')
    this.name = 'WalletWaitCancelled'
    this.code = 'wallet_wait_cancelled'
  }
}

export class WalletWaitTimeout extends Error {
  constructor(ms) {
    super(`La billetera no respondió en ${Math.round(ms / 1000)} s.`)
    this.name = 'WalletWaitTimeout'
    this.code = 'wallet_wait_timeout'
    this.timeoutMs = ms
  }
}

// Un controlador por intento de confirmación. cancel() corta TODAS las esperas
// del intento, presentes y futuras (nadie debe seguir al paso siguiente).
export function createWalletWait({ timeoutMs = WALLET_WAIT_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let cancelled = false
  let timedOut = false
  const listeners = new Set()

  function cancel() {
    if (cancelled) return
    cancelled = true
    for (const fn of [...listeners]) fn()
  }

  // run(fn): fn({ touch }) devuelve la promesa de la billetera.
  function run(fn) {
    if (cancelled) return Promise.reject(new WalletWaitCancelled())
    if (timedOut) return Promise.reject(new WalletWaitTimeout(timeoutMs))
    return new Promise((resolve, reject) => {
      let settled = false
      let timer = null
      const finish = (cb, value) => {
        if (settled) return
        settled = true
        if (timer) clearTimer(timer)
        listeners.delete(onCancel)
        cb(value)
      }
      const arm = () => {
        if (timer) clearTimer(timer)
        timer = setTimer(() => {
          timedOut = true
          finish(reject, new WalletWaitTimeout(timeoutMs))
        }, timeoutMs)
      }
      const onCancel = () => finish(reject, new WalletWaitCancelled())
      listeners.add(onCancel)
      arm()
      let promise
      try {
        promise = Promise.resolve(fn({ touch: () => { if (!settled) arm() } }))
      } catch (err) {
        finish(reject, err)
        return
      }
      // Respuestas tardías: si ya se canceló, `finish` no hace nada y el error
      // posterior se traga para no ensuciar la consola.
      promise.then((v) => finish(resolve, v), (e) => finish(reject, e))
    })
  }

  return {
    run,
    cancel,
    get cancelled() { return cancelled },
    get timedOut() { return timedOut },
    get aborted() { return cancelled || timedOut },
  }
}
