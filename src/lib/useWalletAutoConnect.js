import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccount, useConnect, useConnectors } from 'wagmi'
import { connectorForWallet, KNOWN_WALLETS } from './wallets.js'
import {
  detectWalletDappBrowser,
  hasInjectedProvider,
  readConnectQuery,
  waitForInjectedWallet,
  walletLabel,
} from './injected.js'

export function useWalletAutoConnect() {
  const { isConnected } = useAccount()
  const connectors = useConnectors()
  const { connect, isPending, error, variables } = useConnect()
  const [walletId, setWalletId] = useState(() => readConnectQuery() || detectWalletDappBrowser())
  const [ready, setReady] = useState(() => hasInjectedProvider())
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

  const connectInWallet = useCallback(() => {
    if (!connector || isConnected) return
    connect({ connector })
  }, [connector, isConnected, connect])

  useEffect(() => {
    if (!ready || tried.current || isConnected || !walletId || !connector) return
    tried.current = true
    connect({ connector })
  }, [ready, isConnected, walletId, connector, connect])

  return {
    walletId,
    walletName: wallet?.name || (walletId ? walletLabel(walletId) : ''),
    shortName: walletId ? walletLabel(walletId) : '',
    inWallet: Boolean(walletId),
    ready,
    connector,
    connectInWallet,
    isPending,
    error,
    variables,
  }
}
