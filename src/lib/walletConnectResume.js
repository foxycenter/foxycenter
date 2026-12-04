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
// Aquí, al volver a la página (visible / pageshow / focus) y al cargar:
//  1. Si wagmi ya está conectado, no se hace nada.
//  2. Si el proveedor no tiene sesión pero el cliente guardó una aprobada
//     después de iniciar el emparejamiento, se le entrega al proveedor
//     (igual que hace al iniciarse) y se crean sus proveedores de namespace.
//  3. Se pide a wagmi reconectar SOLO el conector WalletConnect.
import { reconnect } from '@wagmi/core'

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

// ¿La sesión guardada corresponde al emparejamiento que el usuario inició
// (y no a una sesión vieja)?
export function isSessionFromPendingPairing(session, pendingStartedAt, now = Date.now()) {
  if (!session || !pendingStartedAt) return false
  const expiryMs = Number(session.expiry) * 1000
  if (!Number.isFinite(expiryMs) || expiryMs <= now) return false
  if (pendingStartedAt > now + CLOCK_SKEW_MS) return false
  return now - pendingStartedAt <= PROPOSAL_TTL_MS + CLOCK_SKEW_MS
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
  if (provider.session) return true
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
  const connector = findWalletConnectConnector(config)
  if (!connector) return false
  const pendingStartedAt = readWalletConnectPairingStarted()
  const provider = await connector.getProvider?.().catch(() => null)
  if (!provider) return false
  if (!provider.session) {
    if (!pendingStartedAt) return false
    const adopted = await adoptStoredWalletConnectSession(provider, pendingStartedAt)
    if (!adopted) return false
  }
  if (config.state?.status === 'connected') return true
  await reconnect(config, { connectors: [connector] }).catch(() => [])
  const connected = config.state?.status === 'connected'
  if (connected) clearWalletConnectPairingStarted()
  return connected
}
