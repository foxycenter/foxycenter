import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccount, useConnect, useConnectors } from 'wagmi'
import { connectorForWallet, KNOWN_WALLETS } from './wallets.js'
import {
  describeEnvironment,
  detectWalletDappBrowser,
  getRequestProvider,
  hasInjectedProvider,
  readConnectQuery,
  requestAccounts,
  waitForInjectedWallet,
  walletLabel,
} from './injected.js'

export function useWalletAutoConnect() {
  const { isConnected } = useAccount()
  const connectors = useConnectors()
  const { connect, isPending, error, variables } = useConnect()
  const [walletId, setWalletId] = useState(() => readConnectQuery() || detectWalletDappBrowser())
  const [ready, setReady] = useState(() => hasInjectedProvider() || Boolean(getRequestProvider()))
  const [connectError, setConnectError] = useState('')
  const [requesting, setRequesting] = useState(false)
  const tried = useRef(false)

  useEffect(() => {
    let cancelled = false
    const prefer = readConnectQuery()
    waitForInjectedWallet({ timeout: 3000, prefer }).then((info) => {
      if (cancelled) return
      const id = info?.id || prefer || detectWalletDappBrowser()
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

  const connectInWallet = useCallback(async () => {
    setConnectError('')
    const provider = getRequestProvider(walletId)
    if (!provider) {
      setConnectError(`No se encontró la billetera inyectada. ${describeEnvironment()}`)
      return
    }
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

  useEffect(() => {
    if (!ready || tried.current || isConnected || !walletId) return
    if (!getRequestProvider(walletId) && !connector) return
    tried.current = true
    connectInWallet()
  }, [ready, isConnected, walletId, connector, connectInWallet])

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
