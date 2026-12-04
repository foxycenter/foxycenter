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
// Solo se retoma un emparejamiento iniciado hace menos de 5 minutos (el usuario
// aprobó en Trust y Chrome recargó la pestaña). Una visita nueva, aunque quede
// una sesión vieja en el almacenamiento, no se reconecta sola.
import { disconnect, reconnect } from '@wagmi/core'
import { clearStaleWalletConnectData } from './wcStorage.js'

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

export function markWalletConnectPairingStarted(now = Date.now(), storage = safeStorage()) {
  try {
    storage?.setItem(WC_PENDING_KEY, String(now))
  } catch {
    // almacenamiento no disponible: se pierde la marca, no la conexión en curso
  }
}

export function readWalletConnectPairingStarted(storage = safeStorage()) {
  try {
    const raw = storage?.getItem(WC_PENDING_KEY)
    const value = raw ? Number(raw) : NaN
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function clearWalletConnectPairingStarted(storage = safeStorage()) {
  try {
    storage?.removeItem(WC_PENDING_KEY)
  } catch {
    // ignorar
  }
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
export async function adoptStoredWalletConnectSession(provider, pendingStartedAt) {
  if (!provider) return false
  if (provider.session) return isSessionFromPendingPairing(provider.session, pendingStartedAt)
  const sessions = storedSessions(provider)
  if (!sessions.length) return false
  const candidate = sessions[sessions.length - 1]
  if (!isSessionFromPendingPairing(candidate, pendingStartedAt)) return false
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

let running = null

export function resumeWalletConnectSession(config) {
  if (running) return running
  running = doResume(config).finally(() => {
    running = null
  })
  return running
}

async function doResume(config) {
  if (!config || config.state?.status === 'connected') return false
  const pendingStartedAt = readWalletConnectPairingStarted()
  if (!isPendingPairingActive(pendingStartedAt)) {
    if (pendingStartedAt) clearWalletConnectPairingStarted()
    return false
  }
  const connector = findWalletConnectConnector(config)
  if (!connector) return false
  const provider = await connector.getProvider?.().catch(() => null)
  if (!provider) return false
  if (provider.session) {
    if (!isSessionFromPendingPairing(provider.session, pendingStartedAt)) return false
  } else {
    const adopted = await adoptStoredWalletConnectSession(provider, pendingStartedAt)
    if (!adopted) return false
  }
  if (config.state?.status === 'connected') return true
  await reconnect(config, { connectors: [connector] }).catch(() => [])
  const connected = config.state?.status === 'connected'
  if (connected) clearWalletConnectPairingStarted()
  return connected
}

// Cierra la conexión en la página y borra la sesión WalletConnect guardada.
export async function disconnectWallet(config, storage = safeStorage()) {
  clearWalletConnectPairingStarted(storage)
  const current = config?.state?.connections?.get?.(config.state.current)
  const usingWalletConnect = current?.connector?.id === 'walletConnect'
  const connector = usingWalletConnect ? findWalletConnectConnector(config) : null
  const provider = connector ? await connector.getProvider?.().catch(() => null) : null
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
}
