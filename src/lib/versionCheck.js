// Detección de «hay una versión nueva» para pestañas que llevan mucho abiertas.
//
// Chrome Android deja pestañas vivas con JS antiguo; una de esas (de antes del
// PR #7) llegó a bloquear WalletConnect en pestañas nuevas. No se puede arreglar
// el código que ya está cargado, pero sí evitar que vuelva a pasar: cada build
// lleva un id (__BUILD_ID__, también en /version.json) y la página lo compara con
// el del servidor al volver a verse y cada ~5 min.
//
// Si difiere: con la página libre se guarda el formulario y se recarga (una vez
// por versión); si hay una operación en curso se muestra un aviso discreto y se
// recarga cuando termine. Nunca conecta ni desconecta nada: la recarga usa la
// misma recuperación de sesión de siempre. Errores de red: en silencio.

export const VERSION_URL = '/version.json'
export const RELOAD_GUARD_KEY = 'foxyswap.version.reloadedFor'
export const CHECK_INTERVAL_MS = 5 * 60 * 1000
export const MIN_GAP_MS = 20 * 1000
export const FETCH_TIMEOUT_MS = 8000
// Una petición a la billetera hace menos de esto = firma probablemente pendiente.
export const WALLET_REQUEST_BUSY_MS = 90 * 1000

const VERSION_RE = /^[A-Za-z0-9._-]{1,64}$/

// Id de este bundle (lo define Vite; en dev y en tests es 'dev' y no se comprueba).
export const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev' // eslint-disable-line no-undef

export function parseVersionPayload(payload) {
  const v = payload && typeof payload === 'object' ? payload.version : null
  return typeof v === 'string' && VERSION_RE.test(v) ? v : null
}

// Lee /version.json. null ante cualquier fallo (red, 404, HTML del fallback SPA, JSON roto).
export async function fetchServerVersion({ fetchImpl = globalThis.fetch, url = VERSION_URL, timeoutMs = FETCH_TIMEOUT_MS, now = Date.now } = {}) {
  let timer = null
  try {
    if (typeof fetchImpl !== 'function') return null
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null
    if (ctrl) timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const res = await fetchImpl(`${url}?_=${now()}`, { cache: 'no-store', credentials: 'omit', signal: ctrl?.signal })
    if (!res || !res.ok) return null
    const type = String(res.headers?.get?.('content-type') ?? '')
    if (type && !/json/i.test(type)) return null
    return parseVersionPayload(await res.json())
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ¿Ocupada la página? 'hard' = operación que NO se puede interrumpir (ni por el
// toque del usuario en el aviso); 'soft' = el usuario está en medio de algo
// (revisando la cotización, escribiendo) y solo se recarga cuando lo pida.
export function versionBusyLevel({
  placing = false,
  orderPending = false,
  walletStatus = '',
  pairingActive = false,
  walletRequestAt = null,
  walletSheetOpen = false,
  quoting = false,
  step = 'form',
  typing = false,
  now = Date.now(),
} = {}) {
  const requestFresh = Boolean(walletRequestAt) && walletRequestAt <= now + 60_000 && now - walletRequestAt <= WALLET_REQUEST_BUSY_MS
  if (placing || orderPending || requestFresh || pairingActive || walletSheetOpen) return 'hard'
  if (walletStatus === 'connecting' || walletStatus === 'reconnecting') return 'hard'
  if (quoting || step === 'review' || typing) return 'soft'
  return 'none'
}

// Decisión pura. action: 'skip' | 'reload' | 'banner'.
export function decideVersionAction({ current, server, busy = false, reloadedFor = null } = {}) {
  if (!server) return { action: 'skip', why: 'no-server' }
  if (!current || current === 'dev') return { action: 'skip', why: 'dev' }
  if (server === current) return { action: 'skip', why: 'same' }
  if (reloadedFor === server) return { action: 'skip', why: 'already-reloaded' }
  if (busy) return { action: 'banner', why: 'busy' }
  return { action: 'reload', why: 'new-version' }
}

function readGuard(storage) {
  try {
    return storage?.getItem(RELOAD_GUARD_KEY) ?? null
  } catch {
    return null
  }
}

function writeGuard(storage, value) {
  try {
    if (!storage) return false
    storage.setItem(RELOAD_GUARD_KEY, value)
    return storage.getItem(RELOAD_GUARD_KEY) === value
  } catch {
    return false
  }
}

// Vigilante con dependencias inyectadas (testeable sin navegador).
export function createVersionWatcher({
  current = BUILD_ID,
  fetchVersion = fetchServerVersion,
  getBusy = (_trigger) => 'none',
  saveBeforeReload = () => {},
  reload = () => globalThis.location?.reload?.(),
  onBanner = () => {},
  log = () => {},
  storage = null,
  now = Date.now,
  minGapMs = MIN_GAP_MS,
} = {}) {
  let lastCheckAt = -Infinity
  let inflight = false
  let pending = null // versión nueva detectada con la página ocupada
  let lastLogged = ''

  function note(server, action, why, trigger) {
    const line = `${current}|${server}|${action}|${why}`
    if (line === lastLogged) return
    lastLogged = line
    try {
      log({ current, server: server ?? 'n/a', action, why, via: trigger })
    } catch {
      // ignorar
    }
  }

  function doReload(server) {
    // Sin poder anotar la guarda no se recarga (evita bucles): aviso en su lugar.
    if (!writeGuard(storage, server)) {
      pending = server
      onBanner(server)
      return 'banner'
    }
    try {
      saveBeforeReload()
    } catch {
      // ignorar: se recarga igual, el formulario es solo comodidad
    }
    reload()
    return 'reload'
  }

  function evaluate(server, trigger) {
    const busy = getBusy(trigger) !== 'none'
    const d = decideVersionAction({ current, server, busy, reloadedFor: readGuard(storage) })
    let action = d.action
    if (action === 'reload') {
      action = doReload(server)
      note(server, action, d.why, trigger)
      return action
    }
    if (action === 'banner') {
      pending = server
      onBanner(server)
    }
    note(server, action, d.why, trigger)
    return action
  }

  return {
    async check(trigger = 'manual') {
      if (inflight) return 'skip'
      if (now() - lastCheckAt < minGapMs) return 'skip'
      inflight = true
      lastCheckAt = now()
      try {
        const server = await fetchVersion()
        if (!server) return 'skip'
        return evaluate(server, trigger)
      } catch {
        return 'skip'
      } finally {
        inflight = false
      }
    },
    // La operación terminó: si había una versión nueva esperando, recargar ahora.
    notifyIdle() {
      if (!pending || getBusy('idle') !== 'none') return null
      const server = pending
      pending = null
      return evaluate(server, 'idle')
    },
    // Toque en el aviso: recarga salvo que haya una operación que no se puede cortar.
    apply() {
      if (!pending) return false
      if (getBusy('tap') === 'hard') return false
      const server = pending
      writeGuard(storage, server) // si no se puede anotar, la recarga manual igual es segura
      try {
        saveBeforeReload()
      } catch {
        // ignorar
      }
      reload()
      return true
    },
    get pending() {
      return pending
    },
  }
}
