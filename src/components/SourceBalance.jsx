import { useEffect, useState } from 'react'
import { getPublicClient } from '@wagmi/core'
import { wagmiConfig } from '../wagmi.js'
import { readSourceBalance } from '../lib/balanceCheck.js'

// Lee el saldo del token de origen al cambiar billetera, red, token o tras un
// swap (refreshKey). Sin polling. Si falla: { balance: null } y no se muestra nada.
// En nativos también lee el gasPrice (para la reserva de MAX); si falla, null.
export function useSourceBalance({ enabled, account, chainId, token, refreshKey }) {
  const [state, setState] = useState({ balance: null, gasPrice: null })

  useEffect(() => {
    if (!enabled || !account || !chainId || !token) {
      setState({ balance: null, gasPrice: null })
      return undefined
    }
    let cancelled = false
    setState({ balance: null, gasPrice: null })
    let publicClient
    try {
      publicClient = getPublicClient(wagmiConfig, { chainId })
    } catch {
      return undefined
    }
    const gas = token.isNative && publicClient?.getGasPrice
      ? publicClient.getGasPrice().then((g) => BigInt(g)).catch(() => null)
      : Promise.resolve(null)
    Promise.all([readSourceBalance({ account, publicClient, token }), gas]).then(([balance, gasPrice]) => {
      if (!cancelled) setState({ balance, gasPrice })
    })
    return () => {
      cancelled = true
    }
  }, [enabled, account, chainId, token?.address, token?.isNative, token?.symbol, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  return state
}
