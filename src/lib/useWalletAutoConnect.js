import { useCallback, useEffect, useMemo, useState } from 'react'
import { useConnect, useConnectors } from 'wagmi'
import { connectorForWallet, KNOWN_WALLETS } from './wallets.js'
import {
  describeEnvironment,
  getRequestProvider,
  hasInjectedProvider,
  readConnectQuery,
  requestAccounts,
  waitForInjectedWallet,
  walletBrowserIdForPage,
  walletLabel,
} from './injected.js'
import { allowWalletConnection } from './connectGate.js'
import { detectEnvironment } from './browsers.js'

// Detecta si la página está dentro del navegador de una billetera móvil para
// ofrecer «Conectar con <billetera>». NUNCA conecta sola: la conexión solo se
// pide cuando el usuario toca el botón (connectInWallet).
export function useWalletAutoConnect() {
  const connectors = useConnectors()
  const { connect, isPending, error, variables } = useConnect()
  const [walletId, setWalletId] = useState(() => walletBrowserIdForPage())
  const [ready, setReady] = useState(() => hasInjectedProvider() || Boolean(getRequestProvider()))
  const [connectError, setConnectError] = useState('')
  const [requesting, setRequesting] = useState(false)

  useEffect(() => {
    let cancelled = false
    // En escritorio no hace falta esperar a un provider tardío de una app móvil.
    if (detectEnvironment().os === 'desktop') {
      setReady(true)
      return undefined
    }
    const prefer = readConnectQuery()
    waitForInjectedWallet({ timeout: 3000, prefer }).then((info) => {
      if (cancelled) return
      const id = walletBrowserIdForPage() || (info?.id ?? null) || prefer
      if (id) setWalletId(id)
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const wallet = useMemo(() => KNOWN_WALLETS.find((item) => item.id === walletId) ?? null, [walletId])
  const connector = useMemo(
    () => (walletId ? connectorForWallet(wallet || { id: walletId, name: walletLabel(walletId), rdns: [] }, connectors, walletId) : null),
    [wallet, walletId, connectors],
  )

  // Solo desde un clic del usuario.
  const connectInWallet = useCallback(async () => {
    setConnectError('')
    const provider = getRequestProvider(walletId)
    if (!provider) {
      setConnectError(`No se encontró la billetera inyectada. ${describeEnvironment()}`)
      return
    }
    allowWalletConnection()
    setRequesting(true)
    try {
      await requestAccounts(provider)
      const chosen = connector || connectors.find((item) => item.id === 'injected')
      if (chosen) connect({ connector: chosen })
    } catch (err) {
      setConnectError(err?.message || `No se pudo conectar. ${describeEnvironment()}`)
    } finally {
      setRequesting(false)
    }
  }, [walletId, connector, connectors, connect])

  return {
    walletId,
    walletName: wallet?.name || (walletId ? walletLabel(walletId) : ''),
    shortName: walletId ? walletLabel(walletId) : '',
    inWallet: Boolean(walletId),
    ready,
    connector,
    connectInWallet,
    isPending: isPending || requesting,
    error,
    connectError,
    variables,
  }
}
