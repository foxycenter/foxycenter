import { useEffect, useState } from 'react'
import { getPublicClient } from '@wagmi/core'
import { wagmiConfig } from '../wagmi.js'
import { readSourceBalance } from '../lib/balanceCheck.js'
import {
  canShowMax,
  canShowSourceBalance,
  formatSourceBalanceLabel,
  maxAmountInput,
} from '../lib/sourceBalance.js'

export function useSourceBalance({ enabled, account, chainId, token, refreshKey }) {
  const [value, setValue] = useState(null)

  useEffect(() => {
    if (!enabled || !account || !chainId || !token) {
      setValue(null)
      return
    }
    let cancelled = false
    setValue(null)
    const publicClient = getPublicClient(wagmiConfig, { chainId })
    readSourceBalance({ account, publicClient, token }).then((have) => {
      if (!cancelled) setValue(have)
    })
    return () => {
      cancelled = true
    }
  }, [enabled, account, chainId, token?.address, token?.isNative, token?.symbol, refreshKey])

  return value
}

export function SourceBalanceLine({ text, showMax, onMax }) {
  if (!text) return null
  return (
    <p className="source-balance">
      <span>Saldo: {text}</span>
      {showMax ? (
        <button type="button" className="source-balance-max" onClick={onMax} aria-label="Usar el saldo completo">
          Máx
        </button>
      ) : null}
    </p>
  )
}

export function SourceBalance({
  connected,
  isBtcSource,
  amountMode,
  account,
  chainId,
  token,
  refreshKey,
  preview,
  onMax,
}) {
  const show = canShowSourceBalance({ connected: connected || Boolean(preview), isBtcSource, token })
  const live = useSourceBalance({
    enabled: show && !preview,
    account,
    chainId,
    token,
    refreshKey,
  })
  const value = preview ? preview.value : live
  if (!show || value === null || value === undefined) return null
  const decimals = preview ? preview.decimals : token.decimals
  const symbol = preview ? preview.symbol : token.symbol
  const text = formatSourceBalanceLabel(value, decimals, symbol)
  const showMax = canShowMax({ amountMode, isNative: Boolean(preview ? preview.isNative : token.isNative) })
  return (
    <SourceBalanceLine
      text={text}
      showMax={showMax}
      onMax={() => onMax?.(maxAmountInput(value, decimals))}
    />
  )
}
