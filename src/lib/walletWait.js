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
// Segundos de silencio, DESPUÉS de que la página recupera el foco, para sospechar
// que el usuario cerró la ventana de la billetera sin responder.
export const WALLET_SILENCE_MS = 12_000

// Detector de «cerraste la ventana de la billetera». Solo para billeteras de
// extensión/inyectadas: su ventana emergente le quita el foco a la página
// (blur / pestaña oculta) y se lo devuelve al cerrarse. Si la página recupera el
// foco y pasan `delayMs` sin respuesta, llama a onSilent() UNA vez por periodo
// de foco. Si el foco se va otra vez (el usuario volvió a la ventana de la
// billetera) se cancela el aviso (onActive). No cancela nada por sí mismo: solo
// avisa. Sin pérdida de foco previa no se dispara (no hay nada que sospechar).
export function watchWalletSilence({
  delayMs = WALLET_SILENCE_MS,
  onSilent,
  onActive,
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (!win || !doc || typeof win.addEventListener !== 'function') return () => {}
  let sawAway = false
  let timer = null
  let notified = false
  const isHidden = () => doc.visibilityState === 'hidden'
  const hasFocus = () => (typeof doc.hasFocus === 'function' ? doc.hasFocus() : true)
  if (isHidden() || !hasFocus()) sawAway = true

  const disarm = () => {
    if (timer) {
      clearTimer(timer)
      timer = null
    }
  }
  const away = () => {
    sawAway = true
    disarm()
    if (notified) {
      notified = false
      onActive?.()
    }
  }
  const back = () => {
    if (!sawAway || timer || notified) return
    timer = setTimer(() => {
      timer = null
      notified = true
      onSilent?.()
    }, delayMs)
  }
  const onBlur = () => away()
  const onFocus = () => back()
  const onVisibility = () => (isHidden() ? away() : back())
  win.addEventListener('blur', onBlur)
  win.addEventListener('focus', onFocus)
  doc.addEventListener('visibilitychange', onVisibility)
  // Ya se recuperó el foco pero seguimos sin respuesta (p. ej. el paso empezó con la página fuera de foco).
  if (sawAway && !isHidden() && hasFocus()) back()

  return () => {
    disarm()
    win.removeEventListener('blur', onBlur)
    win.removeEventListener('focus', onFocus)
    doc.removeEventListener('visibilitychange', onVisibility)
  }
}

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
// `silence` (opcional): { onSilent, onActive, delayMs, win, doc } activa el
// detector de ventana cerrada en cada espera (solo billeteras de extensión).
export function createWalletWait({ timeoutMs = WALLET_WAIT_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout, silence = null } = {}) {
  let cancelled = false
  let timedOut = false
  let silenced = false
  const listeners = new Set()

  function cancel() {
    if (cancelled) return
    cancelled = true
    for (const fn of [...listeners]) fn()
  }

  // run(fn, { watch }): fn({ touch }) devuelve la promesa de la billetera.
  // watch=false desactiva el detector de silencio en pasos que no abren la billetera.
  function run(fn, { watch = true } = {}) {
    if (cancelled) return Promise.reject(new WalletWaitCancelled())
    if (timedOut) return Promise.reject(new WalletWaitTimeout(timeoutMs))
    return new Promise((resolve, reject) => {
      let settled = false
      let timer = null
      let stopWatch = null
      const finish = (cb, value) => {
        if (settled) return
        settled = true
        if (timer) clearTimer(timer)
        if (stopWatch) stopWatch()
        // Si el aviso de silencio estaba visible, ya no corresponde.
        if (silence?.onActive && silenced) silence.onActive()
        silenced = false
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
      if (silence && watch) {
        stopWatch = watchWalletSilence({
          ...silence,
          onSilent: () => { if (!settled) { silenced = true; silence.onSilent?.() } },
          onActive: () => { if (!settled) { silenced = false; silence.onActive?.() } },
          setTimer,
          clearTimer,
        })
      }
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

// ¿Se usa la detección por foco? Solo con billeteras de extensión/inyectadas.
// WalletConnect (celular) hace un viaje a la app que puede tardar mucho y la
// página queda fuera de foco legítimamente: ahí nunca se avisa por silencio.
export function shouldWatchSilence(connector, isBtcSource = false) {
  if (isBtcSource || !connector) return false
  return connector.id !== 'walletConnect' && connector.type !== 'walletConnect'
}
