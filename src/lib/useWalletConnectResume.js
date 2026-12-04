import { useEffect } from 'react'
import { useAccount } from 'wagmi'
import { wagmiConfig } from '../wagmi.js'
import { clearWalletConnectPairingStarted, resumeWalletConnectSession } from './walletConnectResume.js'

// Al volver a la pestaña (Android: el usuario aprueba en Trust y regresa a
// Chrome a mano) y al cargar, revisa si hay una sesión WalletConnect aprobada
// que la página todavía no registró, y la conecta en wagmi.
export function useWalletConnectResume() {
  const { isConnected } = useAccount()

  useEffect(() => {
    if (isConnected) {
      clearWalletConnectPairingStarted()
      return undefined
    }
    const timers = []
    const check = () => {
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
