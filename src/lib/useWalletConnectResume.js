import { useCallback, useEffect } from 'react'
import { useAccount } from 'wagmi'
import { wagmiConfig } from '../wagmi.js'
import {
  clearWalletConnectPairingStarted,
  disconnectWallet,
  isPendingPairingActive,
  readWalletConnectPairingStarted,
  resumeWalletConnectSession,
} from './walletConnectResume.js'

// Solo retoma un emparejamiento WalletConnect iniciado hace menos de 5 minutos
// (regreso desde Trust en Android). No reconecta una visita nueva.
export function useWalletConnectResume() {
  const { isConnected } = useAccount()

  useEffect(() => {
    if (isConnected) {
      clearWalletConnectPairingStarted()
      return undefined
    }
    const timers = []
    const check = () => {
      const started = readWalletConnectPairingStarted()
      if (!isPendingPairingActive(started)) {
        if (started) clearWalletConnectPairingStarted()
        return
      }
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
  return useCallback(() => disconnectWallet(wagmiConfig), [])
}
