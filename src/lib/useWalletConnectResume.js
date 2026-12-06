import { useCallback, useEffect } from 'react'
import { useAccount } from 'wagmi'
import { wagmiConfig } from '../wagmi.js'
import {
  clearWalletConnectPairingStarted,
  clearWalletConnectSessionActive,
  disconnectWallet,
  isActiveSessionFresh,
  isPendingPairingActive,
  markWalletConnectLastActive,
  markWalletConnectSessionActive,
  readWalletConnectPairingStarted,
  readWalletConnectSessionActive,
  resumeWalletConnectSession,
  lastResumeFailure,
  findWalletConnectConnector,
  shouldReloadForSharedSession,
  readOtherTabReloadAt,
  markOtherTabReload,
} from './walletConnectResume.js'
import { readStoredWalletConnectSessions } from './wcStorage.js'
import { logDiag } from './connDiag.js'

// Tras volver de la billetera se sigue comprobando cada 2,5 s durante 90 s: la
// aprobación puede llegar por el relay bastante después de abrir la pestaña
// (antes solo se miraba a los 0/1/3/6 s y una aprobación tardía quedaba
// guardada pero sin usar: «Conectar billetera»).
const POLL_MS = 2500
const POLL_FOR_MS = 90 * 1000

async function maybeReloadForSharedSession() {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return
  if (lastResumeFailure() !== 'no-stored-session') return
  const connector = findWalletConnectConnector(wagmiConfig)
  const provider = await connector?.getProvider?.().catch(() => null)
  let knownTopics = []
  try {
    knownTopics = provider?.signer?.client?.session?.keys ?? []
  } catch {
    knownTopics = []
  }
  const stored = await readStoredWalletConnectSessions()
  if (!shouldReloadForSharedSession({ stored, knownTopics, lastReloadAt: readOtherTabReloadAt() })) return
  logDiag('resume', { ev: 'reload-shared-session', n: stored.length })
  markOtherTabReload()
  window.location.reload()
}

// Solo retoma (a) un emparejamiento WalletConnect iniciado hace menos de 5
// minutos o (b) una sesión que ESTA pestaña tenía activa hace menos de 30
// minutos (regreso desde Trust en Android tras firmar). No reconecta una visita
// nueva ni abre ningún modal.
export function useWalletConnectResume() {
  const { isConnected, address, connector } = useAccount()
  const viaWalletConnect = isConnected && connector?.id === 'walletConnect'

  // Mientras la billetera WalletConnect está conectada, esta pestaña deja (y
  // renueva) la marca de «sesión activa». Se renueva también justo al irse a la
  // app de la billetera (la pestaña pasa a segundo plano).
  useEffect(() => {
    if (!viaWalletConnect) return undefined
    const mark = () => {
      markWalletConnectSessionActive(address)
      markWalletConnectLastActive()
    }
    mark()
    const interval = setInterval(mark, 30 * 1000)
    const onHide = () => {
      if (document.visibilityState === 'hidden') mark()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', mark)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', mark)
    }
  }, [viaWalletConnect, address])

  useEffect(() => {
    if (isConnected) {
      clearWalletConnectPairingStarted()
      return undefined
    }
    const timers = []
    let pollUntil = 0
    let pollTimer = null
    const windowOpen = () => {
      const started = readWalletConnectPairingStarted()
      const active = readWalletConnectSessionActive()
      const pairingOk = isPendingPairingActive(started)
      const activeOk = isActiveSessionFresh(active)
      if (!pairingOk && started) clearWalletConnectPairingStarted()
      if (!activeOk && active) clearWalletConnectSessionActive()
      return pairingOk || activeOk
    }
    const check = () => {
      if (!windowOpen()) return
      resumeWalletConnectSession(wagmiConfig)
        .then((ok) => {
          if (!ok) return maybeReloadForSharedSession()
          return undefined
        })
        .catch(() => {})
    }
    const poll = () => {
      pollTimer = null
      if (Date.now() > pollUntil || !windowOpen()) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      check()
      pollTimer = setTimeout(poll, POLL_MS)
    }
    const checkSoon = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      // El relay puede tardar un poco en reconectar y entregar la aprobación.
      for (const delay of [0, 1000]) {
        timers.push(setTimeout(check, delay))
      }
      pollUntil = Date.now() + POLL_FOR_MS
      if (!pollTimer) pollTimer = setTimeout(poll, POLL_MS)
    }
    // Aviso inmediato: el cliente WalletConnect de ESTA pestaña acaba de
    // guardar una sesión aprobada (aprobación que llegó aquí sin un connect()
    // pendiente, p. ej. en la pestaña nueva que abre Trust).
    let unsubscribe = () => {}
    let cancelled = false
    findWalletConnectConnector(wagmiConfig)?.getProvider?.()
      .then((provider) => {
        const client = provider?.signer?.client
        if (cancelled || !client?.on) return
        const onSession = () => {
          // Si ESTA pestaña tiene un connect() en curso, ese flujo termina solo.
          if (wagmiConfig.state?.status === 'connecting') return
          logDiag('resume', { ev: 'session-connect-event' })
          check()
        }
        client.on('session_connect', onSession)
        unsubscribe = () => {
          try { client.off?.('session_connect', onSession) } catch { /* ignorar */ }
        }
      })
      .catch(() => {})
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkSoon()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', checkSoon)
    window.addEventListener('focus', checkSoon)
    checkSoon()
    return () => {
      cancelled = true
      unsubscribe()
      timers.forEach(clearTimeout)
      if (pollTimer) clearTimeout(pollTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', checkSoon)
      window.removeEventListener('focus', checkSoon)
    }
  }, [isConnected])
}

export function useDisconnectWallet() {
  return useCallback((reason = 'user') => disconnectWallet(wagmiConfig, undefined, undefined, reason), [])
}
