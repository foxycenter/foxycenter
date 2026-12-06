// Recupera una sesión WalletConnect que la billetera ya aprobó pero que la
// página no registró porque Chrome recargó la pestaña mientras el usuario
// estaba en la app de la billetera (Android).
//
// Qué pasa en ese caso (comprobado con @walletconnect 2.26.1 + wagmi 3.7.x):
//  - El cliente WalletConnect SÍ guarda la sesión aprobada en IndexedDB.
//  - Pero el proveedor (UniversalProvider) solo toma esa sesión al iniciarse o
//    cuando termina su propia promesa de conexión, que se perdió al recargar.
//    Resultado: provider.session queda vacío y wagmi muestra "sin conectar".
//  - Además, con isNewChainsStale (por defecto true) wagmi borra esa sesión
//    guardada en la siguiente carga porque no hay "requestedChains".
//
// REGLA (José): ninguna billetera queda "pegada" ni se reconecta en una visita
// nueva. Solo se retoma un emparejamiento que el usuario inició en ESTA pestaña
// hace menos de 5 minutos: la marca vive en sessionStorage (muere con la
// pestaña, también con una Chrome Custom Tab) y se consume al conectar. Al
// cargar sin marca vigente se borra la sesión guardada (ver guardWalletSession).
import { disconnect, reconnect } from '@wagmi/core'
import { clearStaleWalletConnectData, clearWalletConnectLocalKeys, deleteWalletConnectDatabase } from './wcStorage.js'
import { allowWalletConnection, blockWalletConnection } from './connectGate.js'
import { forgetWalletConnectWallet } from './wcRequestRedirect.js'
import { logDiag } from './connDiag.js'

export const WC_PENDING_KEY = 'foxyswap.wc.pendingPairingAt'

// Margen por desfase de reloj entre el dispositivo y el registro de la sesión.
const CLOCK_SKEW_MS = 60 * 1000

function safeStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

// La marca de "conexión en curso" vive en sessionStorage: es de esta pestaña y
// desaparece al cerrarla. localStorage (compartido entre visitas) NO se usa.
function safeSessionStorage() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

export function markWalletConnectPairingStarted(now = Date.now(), storage = safeSessionStorage()) {
  try {
    storage?.setItem(WC_PENDING_KEY, String(now))
  } catch {
    // almacenamiento no disponible: se pierde la marca, no la conexión en curso
  }
}

export function readWalletConnectPairingStarted(storage = safeSessionStorage()) {
  try {
    const raw = storage?.getItem(WC_PENDING_KEY)
    const value = raw ? Number(raw) : NaN
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function clearWalletConnectPairingStarted(storage = safeSessionStorage()) {
  try {
    storage?.removeItem(WC_PENDING_KEY)
  } catch {
    // ignorar
  }
}

// ── Sesión ACTIVA de esta pestaña ───────────────────────────────────────────
// Caso de José (Android + Chrome + Trust): ya conectado, toca «Cotizar/Confirmar»,
// la página lo manda a Trust a firmar y Chrome recarga o descarta la pestaña
// mientras tanto. Al volver no hay marca de emparejamiento (se borró al
// conectar) y el arranque limpiaba la sesión: botón «Conectar billetera»,
// formulario en blanco.
//
// Solución: mientras la billetera está conectada, ESTA pestaña deja una marca
// de «sesión activa» (hora + dirección pública) en sessionStorage. Si la pestaña
// se recarga con la marca vigente, se conserva la sesión que el usuario YA
// aprobó y se restaura en silencio (sin abrir ningún modal ni pedir nada).
// Sigue valiendo la regla: pestaña nueva / cerrada = sin marca = desconectado,
// y «Desconectar» borra la marca.
export const WC_ACTIVE_KEY = 'foxyswap.wc.activeSession'

// Cuánto tiempo sin señales de vida sigue valiendo la marca. Cubre el viaje a la
// app de la billetera (aprobar + firmar + volver), no una visita distinta.
export const ACTIVE_TTL_MS = 30 * 60 * 1000

export function markWalletConnectSessionActive(address, now = Date.now(), storage = safeSessionStorage()) {
  try {
    storage?.setItem(WC_ACTIVE_KEY, JSON.stringify({ at: now, address: address ? String(address).toLowerCase() : '' }))
  } catch {
    // almacenamiento no disponible
  }
}

export function readWalletConnectSessionActive(storage = safeSessionStorage()) {
  try {
    const raw = storage?.getItem(WC_ACTIVE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const at = Number(parsed?.at)
    if (!Number.isFinite(at) || at <= 0) return null
    return { at, address: typeof parsed?.address === 'string' ? parsed.address : '' }
  } catch {
    return null
  }
}

export function clearWalletConnectSessionActive(storage = safeSessionStorage()) {
  try {
    storage?.removeItem(WC_ACTIVE_KEY)
  } catch {
    // ignorar
  }
}

// ── Marcas compartidas entre pestañas (localStorage, SOLO la hora) ──────────
// Caso: Trust devuelve al usuario abriendo foxycenter.org en una pestaña NUEVA
// (redirect de WalletConnect). Esa pestaña no tiene sessionStorage y antes
// borraba la sesión compartida: localStorage de wagmi/WalletConnect y además
// pedía borrar la IndexedDB de WalletConnect. Comprobado en el código de
// idb-keyval (lo usa @walletconnect/keyvaluestorage): deja la conexión a la base
// abierta y no atiende `versionchange`, así que, con otra pestaña viva, el
// borrado queda BLOQUEADO y toda apertura posterior de la base en la pestaña
// nueva queda en cola detrás → WalletConnect no arranca («Generando enlace
// seguro…» sin fin).
//  - lastActiveAt: alguna pestaña tuvo una sesión WalletConnect activa hace poco.
//    Una pestaña nueva NO borra nada mientras esté vigente (no se conecta: solo
//    no rompe la otra pestaña).
//  - walletRequestAt: se acaba de pedir una firma/aprobación a la billetera. Una
//    pestaña nueva abierta en ese lapso es el regreso desde la billetera:
//    restaura la sesión ya aprobada (sin modal, sin conexión nueva).
export const WC_LAST_ACTIVE_KEY = 'foxyswap.wc.lastActiveAt'
export const WC_WALLET_REQUEST_KEY = 'foxyswap.wc.walletRequestAt'
export const LAST_ACTIVE_TTL_MS = 30 * 60 * 1000
// 10 min (antes 5): Trust puede tardar en devolver al usuario y la pestaña nueva
// puede abrirse cerca del límite de la propuesta (5 min). Solo restaura una
// sesión YA aprobada que exista; nunca crea una conexión nueva.
export const WALLET_REQUEST_TTL_MS = 10 * 60 * 1000
// Con una petición a la billetera hace menos de 30 min, una pestaña nueva NO
// vacía los datos de WalletConnect (la otra pestaña o la aprobación en curso
// los necesitan). Antes el borrado quedaba bloqueado por la otra pestaña y en la
// práctica no ocurría; desde que el vaciado es real (PR #7) hay que evitarlo aquí.
export const WC_KEEP_DATA_MS = 30 * 60 * 1000

function readStamp(storage, key) {
  try {
    const v = Number(storage?.getItem(key))
    return Number.isFinite(v) && v > 0 ? v : null
  } catch {
    return null
  }
}

function writeStamp(storage, key, now) {
  try {
    storage?.setItem(key, String(now))
  } catch {
    // ignorar
  }
}

function removeStamp(storage, key) {
  try {
    storage?.removeItem(key)
  } catch {
    // ignorar
  }
}

function stampFresh(at, ttl, now) {
  if (!at) return false
  if (at > now + CLOCK_SKEW_MS) return false
  return now - at <= ttl
}

export function markWalletConnectLastActive(now = Date.now(), storage = safeStorage()) {
  writeStamp(storage, WC_LAST_ACTIVE_KEY, now)
}
export function readWalletConnectLastActive(storage = safeStorage()) {
  return readStamp(storage, WC_LAST_ACTIVE_KEY)
}
export function markWalletRequestSent(now = Date.now(), storage = safeStorage()) {
  writeStamp(storage, WC_WALLET_REQUEST_KEY, now)
}
export function readWalletRequestSent(storage = safeStorage()) {
  return readStamp(storage, WC_WALLET_REQUEST_KEY)
}
export function clearWalletRequestSent(storage = safeStorage()) {
  removeStamp(storage, WC_WALLET_REQUEST_KEY)
}
export function clearSharedWalletMarks(storage = safeStorage()) {
  removeStamp(storage, WC_LAST_ACTIVE_KEY)
  removeStamp(storage, WC_WALLET_REQUEST_KEY)
}

export function isActiveSessionFresh(active, now = Date.now()) {
  if (!active || !active.at) return false
  if (active.at > now + CLOCK_SKEW_MS) return false
  return now - active.at <= ACTIVE_TTL_MS
}

// ¿La sesión WalletConnect guardada es la que esta pestaña tenía activa?
// Debe estar vigente y, si conocemos la dirección, incluirla.
export function isSessionFromActiveSession(session, active, now = Date.now()) {
  if (!session || !isActiveSessionFresh(active, now)) return false
  const expiryMs = Number(session.expiry) * 1000
  if (!Number.isFinite(expiryMs) || expiryMs <= now) return false
  const accounts = session.namespaces?.eip155?.accounts
  if (!Array.isArray(accounts)) return false
  if (!active.address) return accounts.length > 0
  return accounts.some((a) => String(a).toLowerCase().endsWith(`:${active.address}`))
}

// Marca vieja de versiones anteriores (localStorage, compartida entre visitas):
// ya no se lee nunca; se borra para que no quede nada pegado.
export function purgeLegacyPairingMarker(storage = safeStorage()) {
  try {
    if (storage?.getItem(WC_PENDING_KEY) != null) {
      storage.removeItem(WC_PENDING_KEY)
      return true
    }
  } catch {
    // ignorar
  }
  return false
}

// Una solicitud de conexión WalletConnect vence a los 5 minutos: la sesión
// aprobada solo puede haberse creado dentro de esa ventana después de iniciar
// el emparejamiento (con margen por desfase de reloj).
const PROPOSAL_TTL_MS = 5 * 60 * 1000

export function isPendingPairingActive(pendingStartedAt, now = Date.now()) {
  if (!pendingStartedAt) return false
  if (pendingStartedAt > now + CLOCK_SKEW_MS) return false
  return now - pendingStartedAt <= PROPOSAL_TTL_MS + CLOCK_SKEW_MS
}

// ¿La sesión guardada corresponde al emparejamiento que el usuario inició
// (y no a una sesión vieja de otra visita)?
export function isSessionFromPendingPairing(session, pendingStartedAt, now = Date.now()) {
  if (!session || !isPendingPairingActive(pendingStartedAt, now)) return false
  const expiryMs = Number(session.expiry) * 1000
  return Number.isFinite(expiryMs) && expiryMs > now
}

// Una sesión guardada se acepta si viene de un emparejamiento reciente de esta
// pestaña O de la sesión activa de esta pestaña.
export function isSessionAcceptable(session, pendingStartedAt, active = null, now = Date.now()) {
  return isSessionFromPendingPairing(session, pendingStartedAt, now) || isSessionFromActiveSession(session, active, now)
}

export function findWalletConnectConnector(config) {
  return config?.connectors?.find((c) => c.id === 'walletConnect') ?? null
}

function storedSessions(provider) {
  try {
    return provider?.signer?.client?.session?.getAll?.() ?? []
  } catch {
    return []
  }
}

// Entrega al proveedor una sesión guardada por el cliente si corresponde.
// Devuelve true si el proveedor queda con sesión.
export async function adoptStoredWalletConnectSession(provider, pendingStartedAt, active = null) {
  if (!provider) return false
  if (provider.session) return isSessionAcceptable(provider.session, pendingStartedAt, active)
  const sessions = storedSessions(provider)
  if (!sessions.length) return false
  const candidate = sessions[sessions.length - 1]
  if (!isSessionAcceptable(candidate, pendingStartedAt, active)) return false
  const signer = provider.signer
  if (!signer || typeof signer.createProviders !== 'function') return false
  signer.session = candidate
  try {
    await provider.loadPersistedSession?.()
  } catch {
    // si falla, igual intentamos crear los proveedores
  }
  signer.createProviders()
  return Boolean(provider.session)
}

// Decisión al cargar la página: ¿se puede restaurar una sesión guardada?
//  - 'resume': hay una marca de ESTA pestaña, vigente (≤ 5 min + margen). Es el
//    regreso desde la billetera (Android puede recargar la pestaña).
//  - 'resume' también si ESTA pestaña tenía una sesión activa hace menos de
//    30 min (recarga mientras se firma en la billetera).
//  - 'clean': cualquier otro caso (visita nueva, otra pestaña, marca vencida).
export function decideSessionRestore(pendingStartedAt, now = Date.now(), active = null) {
  if (isPendingPairingActive(pendingStartedAt, now)) return 'resume'
  return isActiveSessionFresh(active, now) ? 'resume' : 'clean'
}

// Se ejecuta UNA vez al cargar el módulo de wagmi, ANTES de crear la
// configuración (así wagmi nunca ve la conexión guardada). Limpieza local y
// silenciosa: no envía nada a la billetera ni la abre.
export function guardWalletSession({
  session = safeSessionStorage(),
  local = safeStorage(),
  now = Date.now(),
  deleteWalletConnectDb = deleteWalletConnectDatabase,
} = {}) {
  purgeLegacyPairingMarker(local)
  const started = readWalletConnectPairingStarted(session)
  const active = readWalletConnectSessionActive(session)
  if (decideSessionRestore(started, now, active) === 'resume') {
    logDiag('guard', { decision: 'resume', why: isPendingPairingActive(started, now) ? 'pairing' : 'tab-active' })
    return { decision: 'resume', removed: [] }
  }
  // Pestaña nueva justo después de pedir una firma: es el regreso desde la
  // billetera. Se restaura la sesión ya aprobada (la marca de pestaña queda sin
  // dirección: solo se exige que la sesión siga vigente).
  const requestAt = readWalletRequestSent(local)
  if (stampFresh(requestAt, WALLET_REQUEST_TTL_MS, now)) {
    markWalletConnectSessionActive('', now, session)
    logDiag('guard', { decision: 'resume', why: 'wallet-return-new-tab', ageS: Math.round((now - requestAt) / 1000) })
    return { decision: 'resume', removed: [] }
  }
  if (started) clearWalletConnectPairingStarted(session)
  if (active) clearWalletConnectSessionActive(session)
  // Otra pestaña del mismo navegador tuvo una sesión WalletConnect ACTIVA hace
  // menos de 30 min (la marca se borra al pulsar «Desconectar»). No se borra
  // nada (borrar rompería esa pestaña y bloquearía WalletConnect aquí) y esta
  // pestaña restaura en silencio esa sesión ya aprobada: sin modal, sin pedir
  // una conexión nueva. Con la marca vencida (30 min sin uso) sí arranca limpia.
  const lastActive = readWalletConnectLastActive(local)
  if (stampFresh(lastActive, LAST_ACTIVE_TTL_MS, now)) {
    markWalletConnectSessionActive('', now, session)
    logDiag('guard', { decision: 'resume', why: 'other-tab-recent', ageS: Math.round((now - lastActive) / 1000) })
    return { decision: 'resume', removed: [] }
  }
  const removed = [...clearWagmiStorage(local), ...clearWalletConnectLocalKeys(local)]
  forgetWalletConnectWallet(local)
  if (stampFresh(requestAt, WC_KEEP_DATA_MS, now)) {
    // Visita nueva (no se conecta nada), pero hubo una petición a la billetera
    // hace poco: los datos de WalletConnect se dejan intactos.
    removeStamp(local, WC_LAST_ACTIVE_KEY)
    logDiag('guard', { decision: 'clean', removed: removed.length, wcData: 'kept', ageS: Math.round((now - requestAt) / 1000) })
    return { decision: 'clean', removed, kept: true }
  }
  clearSharedWalletMarks(local)
  // IndexedDB de WalletConnect (sesiones y emparejamientos): se VACÍA el almacén
  // (nunca se borra la base) antes de que nada la abra.
  try {
    Promise.resolve(deleteWalletConnectDb()).catch(() => {})
  } catch {
    // ignorar
  }
  logDiag('guard', { decision: 'clean', removed: removed.length })
  return { decision: 'clean', removed }
}

// Si el proveedor tiene sesión pero se quedó sin cuentas (EthereumProvider
// filtra session.namespaces.eip155.accounts por su chainId actual en
// setAccounts; si esa red no tiene cuentas queda []), wagmi lo trata como
// desconexión (onAccountsChanged([]) → onDisconnect). Se reponen las cuentas
// desde la sesión aprobada, prefiriendo la red actual del proveedor.
export function repairProviderAccounts(provider) {
  try {
    if (!provider?.session) return false
    if (Array.isArray(provider.accounts) && provider.accounts.length) return false
    const list = provider.session.namespaces?.eip155?.accounts
    if (!Array.isArray(list) || !list.length) return false
    const parsed = list
      .map((a) => String(a).split(':'))
      .filter((p) => p.length === 3 && p[2])
      .map(([, chain, addr]) => ({ chainId: Number(chain), addr }))
    if (!parsed.length) return false
    const current = Number(provider.chainId)
    const onCurrent = parsed.filter((p) => p.chainId === current)
    const pick = onCurrent.length ? onCurrent : parsed.filter((p) => p.chainId === parsed[0].chainId)
    provider.chainId = pick[0].chainId
    provider.accounts = [...new Set(pick.map((p) => p.addr))]
    logDiag('wc-repair', { chainId: provider.chainId, n: provider.accounts.length })
    return true
  } catch {
    return false
  }
}

// ── Otra pestaña recibió la aprobación ──────────────────────────────────────
// Todas las pestañas comparten la identidad del cliente WalletConnect (misma
// IndexedDB), así que el relay entrega la aprobación UNA vez: a la pestaña que
// esté despierta (en Android, la pestaña nueva que abre Trust). La pestaña
// original (congelada mientras tanto) nunca la recibe y su copia en memoria no
// ve la sesión que la otra guardó. Comprobado en Chrome headless: la pestaña
// original queda en «Conectar billetera» para siempre.
// Si en IndexedDB hay una sesión vigente que esta pestaña no conoce, la única
// forma fiable de leerla es recargar (una vez cada 10 min como máximo). Al
// recargar, la marca de esta pestaña permite restaurar esa sesión ya aprobada.
export const WC_OTHER_TAB_RELOAD_KEY = 'foxyswap.wc.otherTabReloadAt'
export const OTHER_TAB_RELOAD_GAP_MS = 10 * 60 * 1000

export function shouldReloadForSharedSession({ stored, knownTopics = [], lastReloadAt = null, now = Date.now() }) {
  if (!Array.isArray(stored) || !stored.length) return false
  if (lastReloadAt && now - lastReloadAt < OTHER_TAB_RELOAD_GAP_MS && lastReloadAt <= now + CLOCK_SKEW_MS) return false
  const known = new Set(knownTopics)
  return stored.some((s) => s.expiry * 1000 > now && !known.has(s.topic))
}

export function readOtherTabReloadAt(storage = safeSessionStorage()) {
  return readStamp(storage, WC_OTHER_TAB_RELOAD_KEY)
}
export function markOtherTabReload(now = Date.now(), storage = safeSessionStorage()) {
  writeStamp(storage, WC_OTHER_TAB_RELOAD_KEY, now)
}

let running = null
// Motivo del último intento fallido (para decidir si conviene recargar la pestaña).
let lastResumeWhy = ''
export function lastResumeFailure() {
  return lastResumeWhy
}

export function resumeWalletConnectSession(config) {
  if (running) return running
  running = doResume(config).finally(() => {
    running = null
  })
  return running
}

async function doResume(config) {
  lastResumeWhy = ''
  if (!config || config.state?.status === 'connected') return false
  const pendingStartedAt = readWalletConnectPairingStarted()
  const active = readWalletConnectSessionActive()
  const pairingOk = isPendingPairingActive(pendingStartedAt)
  const activeOk = isActiveSessionFresh(active)
  if (!pairingOk && pendingStartedAt) clearWalletConnectPairingStarted()
  if (!activeOk && active) clearWalletConnectSessionActive()
  if (!pairingOk && !activeOk) return false
  const connector = findWalletConnectConnector(config)
  if (!connector) return false
  // Única reconexión permitida sin clic: restaura lo que el usuario YA aprobó
  // en ESTA pestaña (emparejamiento de menos de 5 min o sesión activa de menos
  // de 30 min). Nunca abre un modal ni pide una conexión nueva.
  allowWalletConnection()
  const provider = await connector.getProvider?.().catch(() => null)
  if (!provider) return false
  if (provider.session) {
    if (!isSessionAcceptable(provider.session, pairingOk ? pendingStartedAt : null, activeOk ? active : null)) {
      lastResumeWhy = 'session-not-acceptable'
      logDiag('resume', { ok: false, why: 'session-not-acceptable' })
      return false
    }
  } else {
    const adopted = await adoptStoredWalletConnectSession(provider, pairingOk ? pendingStartedAt : null, activeOk ? active : null)
    if (!adopted) {
      lastResumeWhy = 'no-stored-session'
      logDiag('resume', { ok: false, why: 'no-stored-session' })
      return false
    }
  }
  repairProviderAccounts(provider)
  if (config.state?.status === 'connected') return true
  await reconnect(config, { connectors: [connector] }).catch(() => [])
  const connected = config.state?.status === 'connected'
  if (connected) clearWalletConnectPairingStarted()
  logDiag('resume', { ok: connected, via: pairingOk ? 'pairing' : 'active' })
  return connected
}

// Claves de wagmi en localStorage (prefijo "wagmi."): conexión guardada
// (wagmi.store), último conector (wagmi.recentConnectorId), cadenas pedidas por
// WalletConnect y la marca "connected" del conector inyectado. Se conservan las
// marcas "<conector>.disconnected": hacen que el próximo clic en MetaMask vuelva
// a mostrar el selector de cuentas.
export function clearWagmiStorage(storage = safeStorage()) {
  if (!storage) return []
  const removed = []
  try {
    const keys = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key) keys.push(key)
    }
    for (const key of keys) {
      if (!key.startsWith('wagmi.')) continue
      if (key.endsWith('.disconnected')) continue
      storage.removeItem(key)
      removed.push(key)
    }
  } catch {
    // almacenamiento no disponible
  }
  return removed
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))])
}

// Billeteras inyectadas (MetaMask, Rabby…): retira el permiso del sitio para
// que una visita nueva no vea la cuenta. No todas lo soportan: se ignoran los
// errores y no se espera más de 2 s.
export async function revokeInjectedPermissions(provider, timeoutMs = 2000) {
  if (!provider || typeof provider.request !== 'function') return false
  try {
    await withTimeout(
      provider.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }),
      timeoutMs,
    )
    return true
  } catch {
    return false
  }
}

// Cierra la conexión en la página y borra la sesión guardada (WalletConnect y wagmi).
export async function disconnectWallet(config, storage = safeStorage(), markerStorage = safeSessionStorage(), reason = 'user') {
  logDiag('disconnect', { by: reason })
  blockWalletConnection()
  clearSharedWalletMarks(storage)
  clearWalletConnectPairingStarted(markerStorage)
  clearWalletConnectSessionActive(markerStorage)
  forgetWalletConnectWallet(storage)
  const current = config?.state?.connections?.get?.(config.state.current)
  const usingWalletConnect = current?.connector?.id === 'walletConnect'
  const connector = usingWalletConnect ? findWalletConnectConnector(config) : null
  const provider = connector ? await connector.getProvider?.().catch(() => null) : null
  if (current?.connector && !usingWalletConnect && current.connector.type === 'injected') {
    const injectedProvider = await current.connector.getProvider?.().catch(() => null)
    await revokeInjectedPermissions(injectedProvider)
  }
  try {
    if (config?.state?.current) await disconnect(config)
  } catch {
    // ya estaba desconectado o el config es un doble de prueba
  }
  if (provider?.session) {
    await provider.disconnect().catch(() => {})
  }
  // Borra sesiones/emparejamientos guardados para que la próxima conexión
  // genere un enlace nuevo.
  const wc = findWalletConnectConnector(config)
  const wcProvider = provider ?? (wc ? await wc.getProvider?.().catch(() => null) : null)
  await clearStaleWalletConnectData(wcProvider)
  clearWagmiStorage(storage)
  // Otra vez al final: ningún latido pendiente debe dejar la marca puesta.
  clearWalletConnectSessionActive(markerStorage)
}
