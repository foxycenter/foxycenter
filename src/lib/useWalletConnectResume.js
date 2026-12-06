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
} from './walletConnectResume.js'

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
    const check = () => {
      const started = readWalletConnectPairingStarted()
      const active = readWalletConnectSessionActive()
      const pairingOk = isPendingPairingActive(started)
      const activeOk = isActiveSessionFresh(active)
      if (!pairingOk && started) clearWalletConnectPairingStarted()
      if (!activeOk && active) clearWalletConnectSessionActive()
      if (!pairingOk && !activeOk) return
      resumeWalletConnectSession(wagmiConfig).catch(() => {})
    }
    const checkSoon = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      // El relay puede tardar un poco en reconectar y entregar la aprobación.
      for (const delay of [0, 1000, 3000, 6000]) {
        timers.push(setTimeout(check, delay))
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkSoon()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', checkSoon)
    window.addEventListener('focus', checkSoon)
    checkSoon()
    return () => {
      timers.forEach(clearTimeout)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', checkSoon)
      window.removeEventListener('focus', checkSoon)
    }
  }, [isConnected])
}

export function useDisconnectWallet() {
  return useCallback((reason = 'user') => disconnectWallet(wagmiConfig, undefined, undefined, reason), [])
}
