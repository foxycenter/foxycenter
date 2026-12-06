import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccount, useWalletClient } from 'wagmi'
import { getPublicClient, getWalletClient, switchChain as switchChainAction } from '@wagmi/core'
import { isBtcPsbtDeposit, isUtxoDeposit } from '@silentswap/sdk'
import CurrencyPicker from './components/CurrencyPicker.jsx'
import WalletSheet from './components/WalletSheet.jsx'
import InAppBrowserBanner from './components/InAppBrowserBanner.jsx'
import { shouldTreatAsInApp } from './lib/injected.js'
import { useWalletAutoConnect } from './lib/useWalletAutoConnect.js'
import { useDisconnectWallet, useWalletConnectResume } from './lib/useWalletConnectResume.js'
import { readWcRetry } from './lib/wcUriTimeout.js'
import { appUrl } from './lib/wallets.js'
import Review from './components/Review.jsx'
import Tracking from './components/Tracking.jsx'
import {
  DESTINATIONS,
  DEST_CURRENCY_ITEMS,
  DEST_NETWORK_CHIPS,
  SOURCE_CHAINS,
  SOURCE_CURRENCY_ITEMS,
  findDestination,
  findSourceChain,
  sourceTokensForChain,
} from './lib/chains.js'
import { loadIntegratorConfig } from './lib/config.js'
import { connectBitcoinWallet, detectBitcoinWallet, isLikelyBitcoinAddress } from './lib/bitcoin.js'
import {
  canReuseLiveQuote,
  createClient,
  effectiveRecipient,
  isConnectedWithAddress,
  isValidEvmAddress,
  liveQuotePlan,
  QuoteAbortedError,
  createQuoteCache,
  requestQuote,
} from './lib/swap.js'
import { approveExactIfNeeded } from './lib/allowance.js'
import { ensureWalletOnChain } from './lib/walletChain.js'
import { summarizeQuote } from './lib/quoteSummary.js'
import { readWalletConnectWallet, walletOpenLink } from './lib/wcRequestRedirect.js'
import { walletLabel } from './lib/injected.js'
import { isMobileBrowser } from './components/WalletSheet.jsx'
import { wagmiConfig } from './wagmi.js'
import { translateError } from './lib/errors.js'
import { checkSourceBalance } from './lib/balanceCheck.js'
import { createWalletWait, shouldWatchSilence } from './lib/walletWait.js'
import { clearOrder, loadOrder, saveOrder } from './lib/orders.js'
import {
  isPendingPairingActive,
  markWalletRequestSent,
  readWalletConnectPairingStarted,
  resumeWalletConnectSession,
} from './lib/walletConnectResume.js'
import { logRequestError } from './lib/connDiagWiring.js'
import { isDiagEnabled, logDiag } from './lib/connDiag.js'
import DiagPanel from './components/DiagPanel.jsx'
import UpdateBanner from './components/UpdateBanner.jsx'
import { useVersionCheck } from './lib/useVersionCheck.js'
import { versionBusyLevel } from './lib/versionCheck.js'
import { readWalletRequestSent } from './lib/walletConnectResume.js'
import {
  clearPendingOrder,
  clearHandoff,
  loadFormState,
  loadPendingOrder,
  pendingOrderConfirmed,
  savePendingOrder,
  saveFormState,
  saveHandoff,
} from './lib/inflight.js'
import { formatBalanceAmount, formatUnitsTrim, formatUsdcAmount, normalizeAmountInput, shortAddress, trimDecimal } from './lib/format.js'
import { canShowSourceBalance, formatSourceBalanceLabel, readDevPreviewSaldo } from './lib/sourceBalance.js'
import { useSourceBalance } from './components/SourceBalance.jsx'
import {
  USDC_WIRE_DECIMALS,
  amountToInput,
  exceedsBalance,
  formatUsd,
  nativeGasReserve,
  parsePayInput,
  payHintKey,
  payHints,
  percentOfBalance,
  requestPayQuote,
  requestSimplePayQuote,
  tokensForUsd,
  unitPriceText,
  usdForTokens,
  usdModeAvailable,
  DIFF_WARN_BPS,
  feeUsdValue,
  formatDiff,
  receiveUsdValue,
  usdDiffBps,
} from './lib/payAmount.js'
import { devMockQuote } from './lib/devMockQuote.js'

// Números largos: letra más chica para que quepan junto al selector (móvil).
function amountFontSize(text) {
  const n = String(text ?? '').length
  if (n <= 7) return undefined
  if (n <= 9) return 'clamp(20px, 6vw, 30px)'
  if (n <= 12) return 'clamp(17px, 5vw, 26px)'
  return 'clamp(15px, 4.2vw, 22px)'
}

function TokenWithBadge({ tokenIcon, chainIcon }) {
  return (
    <span className="token-badge-wrap sm">
      {tokenIcon && <img src={tokenIcon} alt="" className="token-icon" />}
      {chainIcon && <img src={chainIcon} alt="" className="network-badge" />}
    </span>
  )
}

// Cotizaciones idénticas en pocos segundos (misma consulta) y consultas iguales en
// curso se comparten: menos llamadas a SilentSwap y menos 429.
const liveQuoteCache = createQuoteCache({ ttlMs: 8000 })
const LIVE_QUOTE_DEBOUNCE_MS = 1200

export default function App() {
  const { address, isConnected: wagmiConnected, chainId: walletChainId, connector: activeConnector } = useAccount()
  // Conectada solo si hay una dirección válida: nunca un botón «conectado» vacío.
  const isConnected = isConnectedWithAddress(wagmiConnected, address)
  const walletReady = isConnected
  const { data: walletClient } = useWalletClient()
  const disconnect = useDisconnectWallet()
  // Desconectar pide un segundo toque (antes un toque accidental en la dirección
  // al volver de la billetera desconectaba al instante).
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  useEffect(() => {
    if (!confirmDisconnect) return undefined
    const t = setTimeout(() => setConfirmDisconnect(false), 4000)
    return () => clearTimeout(t)
  }, [confirmDisconnect])
  const diagOn = useMemo(() => isDiagEnabled(), [])
  const autoConnect = useWalletAutoConnect()
  useWalletConnectResume()

  // Solo en `vite dev` con ?previewSaldo=1: simula saldo para capturas. Vite
  // deja esto en null en la build de producción.
  const devPreview = useMemo(
    () => (import.meta.env.DEV
      ? readDevPreviewSaldo(typeof window !== 'undefined' ? window.location.search : '', { enabled: true })
      : null),
    [],
  )

  const [integratorId, setIntegratorId] = useState(null)
  const [configLoaded, setConfigLoaded] = useState(false)

  // Si la pestaña se recargó mientras se firmaba en la billetera (Android), el
  // formulario se rellena con lo que había. Solo rellena: no conecta nada.
  const savedForm = useRef(null)
  if (savedForm.current === null) {
    savedForm.current = loadFormState({
      isValidChain: (id) => Boolean(findSourceChain(id)),
      isValidDest: (key) => DESTINATIONS.some((d) => d.key === key),
    }) ?? {}
  }
  const [privacy, setPrivacy] = useState(savedForm.current.privacy ?? true)
  const [sourceChainId, setSourceChainId] = useState(savedForm.current.sourceChainId ?? 56)
  const [sourceTokenSymbol, setSourceTokenSymbol] = useState(savedForm.current.sourceTokenSymbol ?? 'USDC')
  const [destKey, setDestKey] = useState(savedForm.current.destKey ?? 'usdc-8453')
  // Monto que PAGAS: en tokens de origen o en USD (amountUnit).
  const [amount, setAmount] = useState(savedForm.current.amount ?? '')
  const [amountUnit, setAmountUnit] = useState(savedForm.current.amountUnit ?? 'token')
  const [recipient, setRecipient] = useState(savedForm.current.recipient ?? '')
  // EVM: por defecto recibe la billetera conectada; «Enviar a otra dirección» muestra el campo.
  const [sendToOther, setSendToOther] = useState(savedForm.current.sendToOther ?? false)
  const [btcSender, setBtcSender] = useState(savedForm.current.btcSender ?? '')

  const [picker, setPicker] = useState(null) // 'source' | 'token' | 'dest'
  const [walletOpen, setWalletOpen] = useState(() => Boolean(readWcRetry()))

  const [step, setStep] = useState('form') // form | review | tracking
  const [quote, setQuote] = useState(null)
  const [quoting, setQuoting] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [placingStatus, setPlacingStatus] = useState('')
  // Aviso «¿cerraste la ventana de la billetera?» (solo extensiones/inyectadas). stage: chain | approve | order.
  const [walletSilent, setWalletSilent] = useState(null)
  const waitStageRef = useRef('')
  // Cotización en vivo (estimado) mientras se llena el formulario.
  const [live, setLive] = useState({ status: 'idle', quote: null, error: '', key: '' })
  // Mínimo de SilentSwap traducido a lo que pagas: { raw, decimals, unit, pair }.
  const [payMinimum, setPayMinimum] = useState(null)

  // Orden terminada (localStorage) o, si no hay, la que estaba en pleno envío al recargarse.
  const [order, setOrder] = useState(() => loadOrder() ?? loadPendingOrder())
  const [orderState, setOrderState] = useState(null)
  const [trackingError, setTrackingError] = useState('')
  const stopTracking = useRef(null)
  const walletWaitRef = useRef(null)
  const liveAbort = useRef(null)

  useEffect(() => {
    if (!devPreview) return
    setSourceChainId(devPreview.chainId)
    setSourceTokenSymbol(devPreview.tokenSymbol)
    if (devPreview.destKey) setDestKey(devPreview.destKey)
  }, [devPreview])


  const sourceChain = findSourceChain(sourceChainId) ?? SOURCE_CHAINS[0]
  const sourceTokens = useMemo(() => sourceTokensForChain(sourceChain), [sourceChain])
  const sourceToken = sourceTokens.find((t) => t.symbol === sourceTokenSymbol) ?? sourceTokens[0]
  const destination = findDestination(destKey)
  const sourceCurrency =
    SOURCE_CURRENCY_ITEMS.find((i) => i.chainId === sourceChain.id && i.symbol === sourceToken?.symbol) ?? null
  const destCurrency = DEST_CURRENCY_ITEMS.find((i) => i.key === destination.key) ?? null
  const isBtcSource = sourceChain.kind === 'btc'
  const btcWallet = useMemo(() => detectBitcoinWallet(), [])

  useEffect(() => {
    loadIntegratorConfig().then((c) => {
      setIntegratorId(c.integratorId)
      setConfigLoaded(true)
    })
  }, [])

  // Reloj para la cuenta regresiva de vencimiento.
  useEffect(() => {
    if (step !== 'review') return
    const t = setInterval(() => setTick((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [step])

  // Retomar seguimiento si hay una orden guardada.
  useEffect(() => {
    if (order?.reference) setStep('tracking')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (step !== 'tracking' || !order?.reference) return
    let cancelled = false
    const client = createClient({ integratorId })
    setTrackingError('')
    try {
      stopTracking.current = client.trackOrderViaWebSocket(
        order.reference,
        (state) => {
          if (!cancelled) setOrderState(state)
        },
        (err) => {
          if (!cancelled) setTrackingError(translateError(err))
        },
      )
    } catch (err) {
      setTrackingError(translateError(err))
    }
    return () => {
      cancelled = true
      try {
        stopTracking.current?.()
      } catch {
        // ignorar
      }
      stopTracking.current = null
    }
  }, [step, order, integratorId])

  // Orden retomada tras una recarga: en cuanto SilentSwap ve el depósito, deja
  // de ser «pendiente» y se guarda como cualquier otra orden.
  useEffect(() => {
    if (!order?.pending || !pendingOrderConfirmed(orderState?.status)) return
    const { pending, ...confirmed } = order
    saveOrder({ ...confirmed, status: 'submitted' })
    clearPendingOrder()
    setOrder({ ...confirmed, status: 'submitted' })
  }, [order, orderState])

  // Siempre se escribe lo que PAGAS. EVM privado: cálculo inverso (ver
  // lib/payAmount.js). PRIVATE OFF: entrada exacta. Bitcoin: entrada exacta en BTC.
  const usdAvailable = usdModeAvailable({ privacy, isBtcSource })
  const unit = usdAvailable && amountUnit === 'usd' ? 'usd' : 'token'
  const payDecimals = unit === 'usd' ? USDC_WIRE_DECIMALS : (sourceToken?.decimals ?? 18)
  const payTarget = isBtcSource ? null : parsePayInput(amount, payDecimals)
  const pairKey = payHintKey({ sourceChain, sourceToken, destination })

  // Saldo del token de origen (billetera conectada, origen EVM). Vista previa: saldo simulado.
  const balanceEnabled = !devPreview && canShowSourceBalance({ connected: isConnected, isBtcSource, token: sourceToken })
  const balanceRefresh = `${order?.reference?.id ?? ''}:${step}`
  const liveBalance = useSourceBalance({
    enabled: balanceEnabled,
    account: address,
    chainId: sourceChain.id,
    token: sourceToken,
    refreshKey: balanceRefresh,
  })
  const balance = devPreview && !isBtcSource && sourceToken?.symbol === devPreview.symbol
    ? devPreview.value
    : balanceEnabled ? liveBalance.balance : null
  const gasReserve = sourceToken?.isNative ? nativeGasReserve(sourceChain.id, liveBalance.gasPrice) : 0n
  const balanceText = balance != null ? formatBalanceAmount(balance, sourceToken.decimals, 4) : ''

  const recipientAddress = effectiveRecipient({
    destinationKind: destination.kind,
    sendToOther,
    typedRecipient: recipient,
    connectedAddress: address,
  })
  // El mínimo de SilentSwap es por destinatario en USDC; se guarda ya traducido
  // a lo que pagas (tokens o USD) con el precio de la cotización.
  const minUnit = unit === 'usd' ? 'USD' : sourceToken?.symbol
  const activeMinimum = payMinimum && payMinimum.pair === pairKey && payMinimum.unit === minUnit ? payMinimum : null
  const belowMinimum = Boolean(activeMinimum && payTarget != null && payTarget < activeMinimum.raw)
  const minimumText = activeMinimum
    ? (unit === 'usd' ? formatUsd(activeMinimum.raw) : `${formatBalanceAmount(activeMinimum.raw, activeMinimum.decimals, 4)} ${sourceToken?.symbol}`)
    : ''

  // Saldo insuficiente EN VIVO (sin abrir la billetera). En tokens se compara lo
  // escrito; en USD, lo que la cotización realmente descontaría.
  const tokenExceeds = unit === 'token' && exceedsBalance(payTarget, balance)

  const needsEvmWallet = !isBtcSource
  const liveDebitExceeds = unit === 'usd' && balance != null && live.status === 'ready' && live.debit != null && live.debit > balance
  const insufficient = tokenExceeds || liveDebitExceeds

  const validation = useMemo(() => {
    if (!amount || Number(amount) <= 0) return 'Ingresa un monto mayor que cero.'
    if (belowMinimum) return `El mínimo es ≈ ${minimumText}. Sube el monto.`
    if (insufficient) return `Saldo insuficiente: tienes ${balanceText} ${sourceToken?.symbol ?? ''}.`
    if (destination.kind === 'evm' && !sendToOther && needsEvmWallet && !isConnected) return 'Conecta tu billetera para continuar.'
    if (!recipientAddress) return destination.kind === 'btc' ? 'Ingresa la dirección Bitcoin del destinatario.' : 'Ingresa la dirección del destinatario.'
    if (destination.kind === 'btc' && !isLikelyBitcoinAddress(recipientAddress)) return 'La dirección Bitcoin del destinatario no parece válida.'
    if (destination.kind === 'evm' && !isValidEvmAddress(recipientAddress)) return 'La dirección del destinatario no parece válida.'
    if (isBtcSource && !isLikelyBitcoinAddress(btcSender)) return 'Ingresa la dirección de tu billetera Bitcoin (la que enviará los fondos).'
    if (needsEvmWallet && !isConnected) return 'Conecta tu billetera para continuar.'
    if (!privacy && destination.kind === 'btc') return 'El destino Bitcoin solo está disponible con PRIVATE activado.'
    if (!privacy && destination.privateOnly) return `Recibir ${destination.symbol} solo está disponible con PRIVATE activado.`
    if (!privacy && isBtcSource) return 'Bitcoin como origen solo está disponible con PRIVATE activado.'
    return ''
  }, [amount, belowMinimum, minimumText, insufficient, balanceText, sendToOther, recipientAddress, destination, isBtcSource, btcSender, needsEvmWallet, isConnected, privacy])

  // Cotización en vivo: estimado de lo que pagas y las comisiones apenas hay
  // monto y monedas, sin esperar el destinatario (usa la billetera conectada o
  // una dirección de relleno solo para cotizar). Con espera de 800 ms al escribir.
  const liveSeq = useRef(0)
  const livePlan = liveQuotePlan({
    amount,
    privacy,
    sourceKind: sourceChain.kind,
    destinationKind: destination.kind,
    destinationPrivateOnly: destination.privateOnly,
    connectedAddress: isConnected ? address : null,
    recipient: recipientAddress,
    btcSender,
    isBtcAddress: isLikelyBitcoinAddress,
  })
  const liveKey = livePlan.skip || belowMinimum || tokenExceeds || (!isBtcSource && payTarget == null)
    ? ''
    : JSON.stringify([amount, unit, privacy, sourceChain.id, sourceToken?.symbol, destination.key, livePlan.inputAddress, livePlan.recipient, integratorId])

  // Una sola función para el estimado y para «Cotizar swap»: misma consulta, mismos números.
  // Devuelve { quote, debit, usd }.
  async function runPayQuote({ client, recipient: to, inputAddress, signal }) {
    if (isBtcSource) {
      const q = await requestQuote({ client, privacy, sourceChain, sourceToken, amount, destination, recipient: to, inputAddress, signal })
      return { quote: q, debit: null, usd: null }
    }
    const common = {
      client,
      sourceChain,
      sourceToken,
      destination,
      recipient: to,
      inputAddress,
      target: payTarget,
      signal,
      // ⚠️ Solo `vite dev` + ?previewSaldo=1: cotizaciones simuladas (lib/devMockQuote.js).
      quoteFn: import.meta.env.DEV && devPreview ? devMockQuote : undefined,
    }
    if (!privacy) return requestSimplePayQuote(common)
    return requestPayQuote({ ...common, mode: unit })
  }

  function rememberMinimum(err) {
    if (err?.minPay) setPayMinimum({ ...err.minPay, pair: pairKey })
  }

  useEffect(() => {
    const seq = ++liveSeq.current
    // Una consulta nueva cancela la anterior: deja de pedir ajustes a la API.
    if (liveAbort.current) liveAbort.current.abort()
    const abort = new AbortController()
    liveAbort.current = abort
    if (step !== 'form' || !configLoaded || !liveKey) {
      setLive({ status: 'idle', quote: null, error: '', key: '' })
      return undefined
    }
    setLive((prev) => ({ ...prev, status: 'loading', error: '', key: liveKey }))
    const timer = setTimeout(async () => {
      try {
        const client = createClient({
          integratorId,
          btcAddress: isBtcSource ? livePlan.inputAddress : undefined,
        })
        const r = await liveQuoteCache.run(liveKey, () => runPayQuote({
          client,
          recipient: livePlan.recipient,
          inputAddress: livePlan.inputAddress,
          signal: abort.signal,
        }))
        if (seq !== liveSeq.current) return
        setLive({ status: 'ready', quote: r.quote, debit: r.debit, usd: r.usd, error: '', key: liveKey })
      } catch (err) {
        if (err instanceof QuoteAbortedError || seq !== liveSeq.current) return
        rememberMinimum(err)
        setLive({ status: 'error', quote: null, error: err?.code === 'pay_not_reached' ? 'No pudimos calcular el estimado para ese monto. Prueba otro monto.' : translateError(err), key: liveKey })
      }
    }, LIVE_QUOTE_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [liveKey, step, configLoaded]) // eslint-disable-line react-hooks/exhaustive-deps

  const liveSummary = live.status === 'ready' && live.quote
    ? summarizeQuote(live.quote, { sourceChain, sourceToken, destination, sourceAmount: amount })
    : null
  const priceText = live.status === 'ready' && live.quote && !isBtcSource && live.quote.privacy
    ? unitPriceText(live.quote, { sourceSymbol: sourceToken?.symbol, sourceDecimals: sourceToken?.decimals, destDecimals: destination.decimals })
    : ''

  // USD de lo que pagas y de lo que recibes (solo con datos de la cotización) y su diferencia.
  const liveQuote = live.status === 'ready' ? live.quote : null
  const payUsd = liveQuote && !isBtcSource ? (live.usd ?? null) : null
  const receiveUsd = liveQuote ? receiveUsdValue(liveQuote) : null
  const diffBps = usdDiffBps(payUsd, receiveUsd)
  const feeUsd = liveQuote ? feeUsdValue(liveQuote) : null
  // Monto que recibe, hasta 6 decimales (como SilentSwap).
  const receiveAmountText = (() => {
    if (!liveQuote) return ''
    if (liveQuote.privacy && liveQuote.dest) return formatBalanceAmount(liveQuote.dest.expectedDestAmount, liveQuote.dest.assetDecimals, 6)
    if (liveQuote.privacy) return formatBalanceAmount(liveQuote.payoutAmount, USDC_WIRE_DECIMALS, 6)
    return liveSummary ? liveSummary.receiveText.replace(/ [A-Za-z.]+$/, '') : ''
  })()

  // Precio implícito (tokens ⇄ USD) de la última cotización de este par.
  const rate = (() => {
    if (live.status === 'ready' && live.debit && live.usd) return { debit: live.debit, usd: live.usd }
    const h = payHints.get(pairKey)
    return h && h.debit > 0n && h.usd > 0n ? { debit: h.debit, usd: h.usd } : null
  })()
  // Línea tenue bajo el monto: en tokens, su valor en USD; en USD, los tokens que se descuentan.
  const altText = (() => {
    if (!usdAvailable || payTarget == null) return ''
    if (unit === 'token') {
      const v = live.status === 'ready' && live.usd != null ? live.usd : usdForTokens(payTarget, rate)
      return v != null ? `≈ ${formatUsd(v)}` : ''
    }
    const tk = live.status === 'ready' && live.debit != null ? live.debit : tokensForUsd(payTarget, rate)
    return tk != null ? `≈ ${formatBalanceAmount(tk, sourceToken.decimals, 4)} ${sourceToken.symbol}` : ''
  })()

  function toggleUnit() {
    const next = unit === 'usd' ? 'token' : 'usd'
    let converted = ''
    if (payTarget != null && rate) {
      converted = next === 'usd'
        ? amountToInput(usdForTokens(payTarget, rate), USDC_WIRE_DECIMALS, 2)
        : amountToInput(tokensForUsd(payTarget, rate), sourceToken.decimals, 4)
    }
    setAmountUnit(next)
    setAmount(converted)
  }

  // 25 % / 50 % / MAX: siempre en tokens (exacto) y redondeado hacia abajo.
  function applyPercent(pct) {
    if (balance == null) return
    const v = percentOfBalance(balance, pct, { isNative: Boolean(sourceToken?.isNative), reserve: gasReserve })
    setAmountUnit('token')
    setAmount(amountToInput(v, sourceToken.decimals, 6))
  }

  // Formulario en sessionStorage (foxyswap.form.v2): sobrevive a una recarga
  // mientras se firma en la billetera. Nunca claves ni datos de la billetera.
  useEffect(() => {
    if (step !== 'form' || devPreview) return
    saveFormState({ privacy, sourceChainId, sourceTokenSymbol, destKey, amount, amountUnit: unit, recipient, sendToOther, btcSender })
  }, [step, privacy, sourceChainId, sourceTokenSymbol, destKey, amount, unit, recipient, sendToOther, btcSender, devPreview])

  // Al irte a la app de la billetera (Trust) la pestaña pasa a segundo plano. Si
  // Trust te devuelve abriendo una pestaña NUEVA de Chrome, esa pestaña no ve el
  // sessionStorage de esta: por eso, SOLO mientras hay una billetera WalletConnect
  // conectada o un emparejamiento en curso, se deja una copia de corta vida
  // (10 min) del formulario y la marca «se pidió algo a la billetera» (5 min).
  // Al volver a ESTA pestaña la copia se borra.
  const formRef = useRef(null)
  formRef.current = { privacy, sourceChainId, sourceTokenSymbol, destKey, amount, amountUnit: unit, recipient, sendToOther, btcSender }
  useEffect(() => {
    const walletInvolved = () => {
      const st = wagmiConfig.state
      const conn = st.current ? st.connections.get(st.current) : null
      const wcConnected = st.status === 'connected' && conn?.connector?.id === 'walletConnect'
      return wcConnected || isPendingPairingActive(readWalletConnectPairingStarted())
    }
    const leave = () => {
      if (!walletInvolved()) return
      markWalletRequestSent()
      if (formRef.current?.amount) saveHandoff(formRef.current)
      logDiag('handoff', { saved: Boolean(formRef.current?.amount) })
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave()
      else clearHandoff()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', leave)
    }
  }, [])

  // Pestaña vieja: si el servidor ya publicó otra versión, recarga cuando la
  // página está libre (ver lib/versionCheck.js). Nunca conecta ni desconecta.
  const versionState = useRef(null)
  versionState.current = { placing, order, quoting, step, walletOpen }
  const version = useVersionCheck({
    getBusy: (trigger) => {
      const v = versionState.current
      const el = typeof document !== 'undefined' ? document.activeElement : null
      return versionBusyLevel({
        placing: v.placing,
        orderPending: Boolean(v.order?.pending) || Boolean(loadPendingOrder()),
        walletStatus: wagmiConfig.state.status,
        pairingActive: isPendingPairingActive(readWalletConnectPairingStarted()),
        walletRequestAt: readWalletRequestSent(),
        walletSheetOpen: v.walletOpen,
        quoting: v.quoting,
        step: v.step,
        // Escribiendo: solo frena la comprobación periódica (al volver a la
        // pestaña sí recarga: el formulario se guarda y se restaura).
        typing: trigger === 'interval' && Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')),
      })
    },
    saveBeforeReload: () => {
      if (formRef.current?.amount) saveFormState(formRef.current)
    },
    idleKey: `${placing}|${quoting}|${step}|${walletOpen}|${order?.pending ? 1 : 0}`,
  })

  const onSelectSource = useCallback(
    async (id) => {
      const next = findSourceChain(id)
      if (!next) return
      setSourceChainId(next.id)
      setError('')
      // El cambio de red de la billetera se pide SOLO al confirmar (ensureWalletOnChain):
      // cambiar de red aquí abriría la billetera sin que el usuario haya pedido pagar.
    },
    [],
  )

  async function handleQuote() {
    setError('')
    if (needsEvmWallet && !isConnected) {
      setError('Conecta tu billetera para continuar.')
      if (autoConnect.inWallet) autoConnect.connectInWallet()
      else setWalletOpen(true)
      return
    }
    if (validation) {
      setError(validation)
      return
    }
    // Misma consulta que el estimado y aún vigente: se usa tal cual, así la
    // revisión muestra exactamente los mismos números.
    if (canReuseLiveQuote({
      live,
      key: liveKey,
      realInput: isBtcSource ? btcSender.trim() : address,
      realRecipient: recipientAddress,
    }) && livePlan.inputAddress === (isBtcSource ? btcSender.trim() : address) && livePlan.recipient === recipientAddress) {
      setQuote(live.quote)
      setStep('review')
      return
    }
    setQuoting(true)
    try {
      const client = createClient({
        integratorId,
        walletClient: isBtcSource ? undefined : walletClient,
        btcAddress: isBtcSource ? btcSender.trim() : undefined,
      })
      const inputAddress = isBtcSource ? btcSender.trim() : address
      const r = await runPayQuote({ client, recipient: recipientAddress, inputAddress })
      // En USD, revisar que lo que se descuenta no supere el saldo (sin abrir la billetera).
      if (r.debit != null && balance != null && r.debit > balance) {
        setError(`Saldo insuficiente: tienes ${balanceText} ${sourceToken?.symbol ?? ''}.`)
        return
      }
      setQuote(r.quote)
      setStep('review')
    } catch (err) {
      rememberMinimum(err)
      setError(err?.code === 'pay_not_reached' ? 'No pudimos ajustar la cotización a ese monto. Prueba otro monto.' : translateError(err))
    } finally {
      setQuoting(false)
    }
  }

  function summarize(q) {
    let send = ''
    let receive = ''
    if (q.privacy) {
      if (q.sourceInput) send = `${formatUnitsTrim(q.sourceInput.amount, q.sourceInput.decimals, 8)} ${q.sourceInput.asset} · ${sourceChain.name}`
      else if (isBtcSource) send = `${amount} BTC · Bitcoin`
      if (q.dest) receive = `${formatUnitsTrim(q.dest.expectedDestAmount, q.dest.assetDecimals, 8)} ${q.dest.assetSymbol} · ${destination.chainName}`
      else receive = `${formatUsdcAmount(q.payoutAmount)} USDC · ${destination.chainName}`
    } else {
      send = `${q.inputFormatted} ${sourceToken.symbol} · ${sourceChain.name}`
      receive = `${q.outputFormatted} ${destination.symbol} · ${destination.chainName}`
    }
    return { send, receive, recipient: recipientAddress }
  }

  // «Cancelar» durante la espera de la billetera: corta la espera y vuelve a la
  // revisión. Lo que la billetera responda después se descarta (ver walletWait.js).
  function handleCancelWait() {
    walletWaitRef.current?.cancel()
  }

  // «Reintentar» tras el aviso de ventana cerrada: corta la espera actual (lo que
  // responda después se descarta) y repite la confirmación desde el principio.
  // Los pasos ya hechos se saltan solos (red correcta, aprobación suficiente).
  function handleRetryWait() {
    walletWaitRef.current?.cancel()
    setTimeout(() => handleConfirm(), 0)
  }

  async function handleConfirm() {
    if (!quote) return
    if (walletWaitRef.current && !walletWaitRef.current.aborted && placing) return
    // ¿Billetera de extensión/inyectada? Solo ahí se usa la detección por foco: su
    // ventana emergente quita y devuelve el foco a la página. WalletConnect (celular)
    // puede tardar mucho en el viaje a la app y nunca se corta por esto.
    const connectorNow = wagmiConfig.state.connections.get(wagmiConfig.state.current)?.connector
    const watchSilence = shouldWatchSilence(connectorNow, isBtcSource)
    // Un controlador de espera por intento: cancelar o agotar el tiempo corta
    // todos los pasos de ESTE intento y ninguno sigue al siguiente.
    const wait = createWalletWait({
      silence: watchSilence
        ? {
            onSilent: () => { if (walletWaitRef.current === wait) setWalletSilent({ stage: waitStageRef.current }) },
            onActive: () => { if (walletWaitRef.current === wait) setWalletSilent(null) },
          }
        : null,
    })
    walletWaitRef.current = wait
    setError('')
    setWalletSilent(null)
    setPlacing(true)
    try {
      // ¿Se cayó la conexión mientras estabas en la billetera? Primero se intenta
      // restaurar EN SILENCIO la sesión que ya aprobaste en esta pestaña. Nunca
      // se abre el modal ni se pide una conexión nueva desde aquí.
      if (!isBtcSource && wagmiConfig.state.status !== 'connected') {
        setPlacingStatus('Recuperando la conexión con tu billetera…')
        const ok = await resumeWalletConnectSession(wagmiConfig).catch(() => false)
        logDiag('confirm-resume', { ok })
        if (!ok || wagmiConfig.state.status !== 'connected') {
          setError('Tu billetera se desconectó. Toca «Conectar billetera» arriba para volver a conectarla y luego confirma de nuevo.')
          return
        }
      }
      // Saldo ANTES de abrir la billetera: sin saldo no se pide cambio de red ni
      // aprobación (ver lib/balanceCheck.js). Si no se puede leer, sigue el flujo.
      if (!isBtcSource && quote.privacy && address) {
        setPlacingStatus('Revisando tu saldo…')
        await wait.run(() => checkSourceBalance({
          quote,
          account: address,
          publicClient: getPublicClient(wagmiConfig, { chainId: sourceChain.id }),
          describe: {
            symbol: sourceToken?.symbol,
            decimals: sourceToken?.decimals,
            address: sourceToken?.isNative ? null : sourceToken?.address,
            chainName: sourceChain.name,
          },
        }), { watch: false })
      }
      // Billetera en la red de origen y cliente fijado a ESA red (nunca Ethereum
      // por un cliente viejo). Ver lib/walletChain.js.
      let signer
      if (!isBtcSource) {
        waitStageRef.current = 'chain'
        markWalletRequestSent()
        setPlacingStatus('Verificando la red de tu billetera…')
        signer = await wait.run(() => ensureWalletOnChain(sourceChain.id, {
          getWalletChainId: async () => {
            const conn = wagmiConfig.state.connections.get(wagmiConfig.state.current)
            return conn?.connector?.getChainId ? conn.connector.getChainId() : walletChainId
          },
          switchChain: ({ chainId }) => switchChainAction(wagmiConfig, { chainId }),
          getClient: ({ chainId }) => getWalletClient(wagmiConfig, { chainId }),
        }))
      }
      const client = createClient({
        integratorId,
        walletClient: isBtcSource ? undefined : signer,
        btcAddress: isBtcSource ? btcSender.trim() : undefined,
      })
      // Aprobación exacta (no ilimitada) antes de placeOrder; ver lib/allowance.js.
      if (!isBtcSource && quote.privacy && signer) {
        waitStageRef.current = 'approve'
        markWalletRequestSent()
        await wait.run(({ touch }) => approveExactIfNeeded({
          quote,
          walletClient: signer,
          publicClient: getPublicClient(wagmiConfig, { chainId: sourceChain.id }),
          resolveChain: (id) => findSourceChain(id)?.viemChain ?? null,
          onStatus: (st) => {
            touch()
            // Solo el paso (reset a cero o aprobar exacto) y la red: sin direcciones ni montos.
            logDiag('approve-step', { step: st, chain: sourceChain.id, sym: sourceToken.symbol })
            setPlacingStatus(st === 'reset' ? 'Primero se pone en cero la aprobación anterior…' : `Aprueba exactamente el monto a pagar en tu billetera…`)
          },
        }))
      }
      waitStageRef.current = 'order'
      setPlacingStatus('Confirma el envío en tu billetera…')
      const buildRecord = (placed) => {
        const record = {
          reference: placed.reference,
          status: placed.status,
          externalDeposit: placed.status === 'awaiting-external-deposit' ? placed.externalDeposit : null,
          summary: summarize(quote),
          createdAt: Date.now(),
        }
        // Si la cotización es de depósito externo pero placeOrder no lo devolvió, usar la cotización.
        if (!record.externalDeposit && quote.privacy && isUtxoDeposit(quote.deposit)) {
          record.externalDeposit = {
            address: quote.deposit.payinAddress,
            asset: quote.deposit.currency,
            amount: quote.deposit.expectedAmount,
          }
        }
        return record
      }
      // Anota la orden en esta pestaña ANTES de pedir la firma del depósito: si
      // Chrome recarga la página mientras firmas en la billetera, al volver se
      // muestra su seguimiento (ver lib/inflight.js).
      savePendingOrder({ quote, summary: summarize(quote) })
      markWalletRequestSent()
      const placing$ = client.placeOrder(quote)
      // Si la billetera responde tarde, después de cancelar, y la orden SÍ se creó
      // (el usuario la firmó), no se pierde: se guarda y se muestra su seguimiento.
      // Nunca se crea una orden desde aquí: solo se registra la que ya existe.
      placing$.then(
        (placed) => {
          if (!wait.aborted) return
          const record = buildRecord(placed)
          saveOrder(record)
          clearPendingOrder()
          setOrder(record)
          setStep('tracking')
        },
        () => {},
      )
      const placed = await wait.run(() => placing$)
      const record = buildRecord(placed)
      saveOrder(record)
      clearPendingOrder()
      setOrder(record)
      setStep('tracking')
    } catch (err) {
      clearPendingOrder()
      logRequestError(waitStageRef.current || 'confirm', err)
      setError(translateError(err))
    } finally {
      // Solo el intento vigente apaga el estado de espera.
      if (walletWaitRef.current === wait) {
        setPlacing(false)
        setPlacingStatus('')
        setWalletSilent(null)
      }
    }
  }

  function resetAll() {
    clearOrder()
    clearPendingOrder()
    setOrder(null)
    setOrderState(null)
    setQuote(null)
    setError('')
    setStep('form')
  }

  const quoteIsPsbt = quote?.privacy && isBtcPsbtDeposit(quote.deposit)

  // Trust u otra billetera por WalletConnect en el celular: botón para abrir la
  // app y firmar (además del salto automático de WalletConnect).
  const wcWalletId = isConnected && activeConnector?.id === 'walletConnect' ? readWalletConnectWallet() : null
  const wcOpenHref = wcWalletId && isMobileBrowser() ? walletOpenLink(wcWalletId) : null

  const inAppBrowser = shouldTreatAsInApp() && !autoConnect.inWallet


  return (
    <div className="page">
      {inAppBrowser && <InAppBrowserBanner url={appUrl()} />}
      <header className="topbar">
        <a className="brand" href="/" aria-label="FoxySwap inicio">
          <img src="./brand/foxy-head.png" alt="" className="brand-fox" />
          <span className="brand-name">
            Foxy<span className="accent">Swap</span>
          </span>
        </a>
        <div className="topbar-right">
          <span className="tag tag-region">LATAM / GLOBAL</span>
          {walletReady || devPreview ? (
            <button
              type="button"
              className={`btn btn-wallet is-connected${confirmDisconnect ? ' is-confirm' : ''}`}
              onClick={() => {
                if (!walletReady) return
                if (!confirmDisconnect) {
                  setConfirmDisconnect(true)
                  return
                }
                setConfirmDisconnect(false)
                disconnect('user-header')
              }}
              title="Desconectar"
              aria-label={confirmDisconnect ? 'Toca de nuevo para desconectar' : `Billetera ${shortAddress(address || devPreview?.address, 4)}. Toca para desconectar`}
            >
              {confirmDisconnect ? 'Desconectar ✕' : shortAddress(address || devPreview?.address, 4)}
            </button>
          ) : autoConnect.inWallet ? (
            <button
              type="button"
              className="btn btn-wallet is-cta"
              onClick={autoConnect.connectInWallet}
              disabled={autoConnect.isPending}
            >
              {autoConnect.isPending ? 'Conectando…' : `Conectar con ${autoConnect.shortName}`}
            </button>
          ) : (
            <button type="button" className="btn btn-wallet is-cta" onClick={() => setWalletOpen(true)}>
              Conectar billetera
            </button>
          )}
        </div>
      </header>
      {autoConnect.inWallet && !walletReady && (
        <div className="inwallet-connect">
          <button
            type="button"
            className="btn btn-wallet is-cta inwallet-connect-btn"
            onClick={autoConnect.connectInWallet}
            disabled={autoConnect.isPending}
          >
            {autoConnect.isPending ? 'Conectando…' : `Conectar con ${autoConnect.shortName}`}
          </button>
          {autoConnect.isPending && (
            <p className="inwallet-connect-hint">Confirma el aviso en la app para conectar tu billetera.</p>
          )}
          {autoConnect.connectError && (
            <p className="error-text" role="alert">{autoConnect.connectError}</p>
          )}
        </div>
      )}

      <main className="main">
        {step === 'form' && (
          <>
            <section className="hero">
              <span className="tag tag-region hero-tag">LATAM / GLOBAL</span>
              <h1>
                Privacidad es <span className="accent">la necesidad.</span>
              </h1>
              <p className="hero-sub">
                Private Cross Chain. Foxy Swap. Intercambia entre cadenas sin exponer tu camino. Tú revisas todo antes de firmar.
              </p>
              <div className="tags">
                <span className="tag">LATAM · ESPAÑOL</span>
                <span className="tag">PRIVATE ON/OFF</span>
                <span className="tag">FOXY SWAP x SILENTSWAP</span>
              </div>
            </section>

            <section className="card swap-card" aria-label="Formulario de swap">
              <div className="swap-toolbar">
                <span className="pill-label">Swap privado • Seguro • Sin rastreo</span>
                <label className={`toggle ${privacy ? 'is-on' : ''}`}>
                  <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
                  <span className="toggle-track" aria-hidden="true">
                    <span className="toggle-thumb" />
                  </span>
                  <span className="toggle-text">PRIVATE {privacy ? 'ON' : 'OFF'}</span>
                </label>
              </div>


              <div className="leg pay-leg">
                <div className="leg-head pay-head">
                  <label htmlFor="amount">{isBtcSource ? 'Envías (BTC)' : 'Pagas'}</label>
                  {balanceText && <span className="source-balance">Saldo {balanceText}</span>}
                </div>
                <div className="pay-row">
                  {unit === 'usd' && <span className="pay-prefix" aria-hidden="true">$</span>}
                  <input
                    id="amount"
                    className="amount-input"
                    inputMode="decimal"
                    placeholder="0.00"
                    aria-label={unit === 'usd' ? 'Monto que pagas en USD' : `Monto que pagas en ${sourceToken?.symbol ?? ''}`}
                    value={amount}
                    onChange={(e) => setAmount(normalizeAmountInput(e.target.value))}
                    autoComplete="off"
                    style={{ fontSize: amountFontSize(amount) }}
                  />
                  <button type="button" className="select-btn currency" onClick={() => setPicker('source')} aria-label="Seleccionar moneda de origen">
                    <TokenWithBadge tokenIcon={sourceCurrency?.tokenIcon} chainIcon={sourceCurrency?.chainIcon} />
                    <span className="select-text">
                      <span className="select-symbol">{sourceToken?.symbol ?? '—'}</span>
                      <span className="select-network">{sourceChain.name}</span>
                    </span>
                    <span className="chev" aria-hidden="true">▾</span>
                  </button>
                </div>
                {(usdAvailable || balance != null) && (
                  <div className="pay-sub">
                    <span className="pay-alt">
                      {altText && <span>{altText}</span>}
                      {usdAvailable && (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={toggleUnit}
                          title={unit === 'usd' ? 'Escribir en tokens' : 'Escribir en USD'}
                          aria-label={unit === 'usd' ? `Escribir el monto en ${sourceToken?.symbol ?? 'tokens'}` : 'Escribir el monto en USD'}
                        >
                          ⇅
                        </button>
                      )}
                    </span>
                    {balance != null && balance > 0n && (
                      <span className="pct-btns">
                        <button type="button" className="mini-btn" onClick={() => applyPercent(25)}>25%</button>
                        <button type="button" className="mini-btn" onClick={() => applyPercent(50)}>50%</button>
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => applyPercent(100)}
                          title={sourceToken?.isNative ? 'Deja un poco para el gas' : undefined}
                        >
                          MAX
                        </button>
                      </span>
                    )}
                  </div>
                )}
                {insufficient && (
                  <p className="error-text">Saldo insuficiente: tienes {balanceText} {sourceToken?.symbol}.</p>
                )}
                {belowMinimum && <p className="error-text">El mínimo es ≈ {minimumText}. Sube el monto.</p>}
                {isBtcSource && (
                  <p className="fine-print">
                    Con Bitcoin como origen escribes lo que envías y ves un estimado de lo que llega.
                  </p>
                )}
              </div>

              {isBtcSource && (
                <div className="leg">
                  <div className="leg-head">
                    <label htmlFor="btc-sender">Tu dirección Bitcoin (la que envía)</label>
                  </div>
                  <input
                    id="btc-sender"
                    className="text-input"
                    placeholder="bc1…"
                    value={btcSender}
                    onChange={(e) => setBtcSender(e.target.value.trim())}
                    autoComplete="off"
                    spellCheck="false"
                  />
                  {btcWallet && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        try {
                          const r = await connectBitcoinWallet()
                          if (r?.address) setBtcSender(r.address)
                        } catch (err) {
                          setError(translateError(err))
                        }
                      }}
                    >
                      Usar mi billetera {btcWallet.name}
                    </button>
                  )}
                  <p className="fine-print">SilentSwap pide la dirección Bitcoin del remitente. Si esa billetera no tiene fondos, la cotización puede fallar.</p>
                </div>
              )}

              <div className="leg">
                <div className="leg-head">
                  <span>Recibe</span>
                </div>
                <div className="pay-row">
                  <span className={`receive-amount${liveSummary ? '' : ' is-empty'}`} aria-live="polite" style={{ fontSize: amountFontSize(receiveAmountText ? `≈ ${receiveAmountText}` : '') }}>
                    {receiveAmountText ? `≈ ${receiveAmountText}` : live.status === 'loading' ? '…' : '0.00'}
                  </span>
                  <button type="button" className="select-btn currency" onClick={() => setPicker('dest')} aria-label="Seleccionar moneda de destino">
                    <TokenWithBadge tokenIcon={destCurrency?.tokenIcon} chainIcon={destCurrency?.chainIcon} />
                    <span className="select-text">
                      <span className="select-symbol">{destination.symbol}</span>
                      <span className="select-network">{destination.chainName}</span>
                    </span>
                    <span className="chev" aria-hidden="true">▾</span>
                  </button>
                </div>
                {receiveUsd != null && (
                  <div className="pay-sub">
                    <span className="pay-alt">
                      <span>≈ {formatUsd(receiveUsd)}</span>
                      {diffBps != null && <span className={diffBps < 0 ? 'diff-neg' : 'diff-pos'}>{formatDiff(diffBps)}</span>}
                    </span>
                  </div>
                )}
                {diffBps != null && diffBps < DIFF_WARN_BPS && (
                  <p className="fine-print diff-warn">Recibes bastante menos de lo que pagas {formatDiff(diffBps)}. Revisa antes de seguir.</p>
                )}
                {destination.kind === 'btc' || sendToOther ? (
                  <>
                    <input
                      className="text-input"
                      aria-label="Dirección del destinatario"
                      placeholder={destination.kind === 'btc' ? 'Dirección Bitcoin del destinatario (bc1…)' : 'Dirección del destinatario (0x…)'}
                      value={recipient}
                      onChange={(e) => setRecipient(e.target.value.trim())}
                      autoComplete="off"
                      spellCheck="false"
                    />
                    {destination.kind === 'evm' && (
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setSendToOther(false)
                          setRecipient('')
                        }}
                      >
                        Recibir en mi billetera
                      </button>
                    )}
                  </>
                ) : (
                  <div className="recipient-self">
                    <p className="fine-print">
                      {isConnected
                        ? `Lo recibes en tu billetera conectada (${shortAddress(address, 4)}).`
                        : 'Lo recibes en la billetera que conectes.'}
                    </p>
                    <button type="button" className="link-btn" onClick={() => setSendToOther(true)}>
                      Enviar a otra dirección
                    </button>
                  </div>
                )}
              </div>

              <div className="live-quote" aria-live="polite">
                {livePlan.skip === 'btc-sender' && amount && (
                  <p className="fine-print">Ingresa tu dirección Bitcoin para ver el estimado.</p>
                )}
                {live.status === 'loading' && <p className="fine-print">Calculando…</p>}
                {live.status === 'error' && <p className="error-text">{live.error}</p>}
                {liveSummary && (
                  <div className="review-rows live-rows">
                    {priceText && (
                      <div className="review-row">
                        <span className="review-label">Precio</span>
                        <span className="review-value">{priceText}</span>
                      </div>
                    )}
                    {!isBtcSource && (
                      <div className="review-row">
                        <span className="review-label">Se descuenta</span>
                        <span className="review-value">≈ {live.debit != null ? `${formatBalanceAmount(live.debit, sourceToken.decimals, 4)} ${sourceToken.symbol}` : liveSummary.payText}</span>
                      </div>
                    )}
                    {liveSummary.privacy && liveSummary.minText && (
                      <div className="review-row">
                        <span className="review-label">Mínimo que recibe</span>
                        <span className="review-value">{liveSummary.minText}</span>
                      </div>
                    )}
                    {feeUsd != null && (
                      <div className="review-row">
                        <span className="review-label">Comisión</span>
                        <span className="review-value">≈ {formatUsd(feeUsd)}</span>
                      </div>
                    )}
                    {liveSummary.privacy && liveSummary.destCost && !liveQuote?.dest?.destGasUsd && (
                      <div className="review-row">
                        <span className="review-label">Puente y red</span>
                        <span className="review-value">{liveSummary.destCost}</span>
                      </div>
                    )}
                    {!liveSummary.privacy && liveSummary.fees && (
                      <div className="review-row">
                        <span className="review-label">Comisiones de red y ruta (aprox.)</span>
                        <span className="review-value">${Number(liveSummary.fees.totalFeeUsd ?? 0).toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                )}
                {liveSummary && <p className="fine-print">Estimado. Lo que se cobra exactamente lo ves en la revisión, antes de firmar.</p>}
                {import.meta.env.DEV && devPreview && <p className="fine-print" style={{ color: '#c9a227' }}>Vista previa local · saldo y cotizaciones SIMULADOS</p>}
              </div>

              <div className="warning" role="note">
                <strong>Atención:</strong> los swaps usan fondos reales. Revisa todo antes de firmar.
              </div>

              {error && <p className="error-text">{error}</p>}

              <button type="button" className="btn btn-primary btn-block btn-lg" onClick={handleQuote} disabled={quoting}>
                {quoting ? 'Cotizando…' : 'Cotizar swap'}
              </button>

              {configLoaded && !integratorId && (
                <p className="fine-print">Aviso: la configuración de integración no está disponible; las cotizaciones no incluirán la comisión de integración.</p>
              )}
            </section>

            <a
              className="powered-by"
              href="https://silentswap.com"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Powered by SilentSwap (se abre en una pestaña nueva)"
            >
              <span className="powered-by-label">Powered by</span>
              <img src="/brand/silentswap-mark.svg" alt="" width="18" height="18" />
              <span className="powered-by-name">SilentSwap</span>
            </a>

            <section className="card how" aria-labelledby="how-title">
              <h2 id="how-title">Cómo funciona</h2>
              <ol className="how-steps">
                <li>
                  <span className="how-num">1</span>
                  <div>
                    <strong>Conecta tu billetera</strong>
                    <p>Usa MetaMask, Trust Wallet, Rabby, Coinbase Wallet u OKX.</p>
                  </div>
                </li>
                <li>
                  <span className="how-num">2</span>
                  <div>
                    <strong>Cotiza y revisa</strong>
                    <p>Ves el monto, las comisiones y el vencimiento antes de firmar.</p>
                  </div>
                </li>
                <li>
                  <span className="how-num">3</span>
                  <div>
                    <strong>Confirma y sigue el envío</strong>
                    <p>Firmas desde tu billetera y sigues el estado en vivo.</p>
                  </div>
                </li>
              </ol>
            </section>
          </>
        )}

        {step === 'review' && quote && (
          <>
            <Review
              quote={quote}
              meta={{ sourceChain, sourceToken, destination, recipient: recipientAddress, sourceAmount: amount }}
              onBack={() => {
                setStep('form')
                setError('')
              }}
              onConfirm={handleConfirm}
              onCancelWait={handleCancelWait}
              onRetryWait={handleRetryWait}
              walletSilent={walletSilent}
              placing={placing}
              error={error}
              tick={tick}
            />
            {placing && placingStatus && <p className="fine-print center">{placingStatus}</p>}
            {placing && wcOpenHref && (
              <a className="btn btn-secondary btn-block wc-open-btn" href={wcOpenHref}>
                Abrir {walletLabel(wcWalletId)} para firmar
              </a>
            )}
            {quoteIsPsbt && !btcWallet && (
              <p className="fine-print center">
                Esta cotización de Bitcoin requiere firmar desde una billetera Bitcoin compatible (UniSat, OKX o Xverse) en este navegador.
              </p>
            )}
          </>
        )}

        {step === 'tracking' && order && (
          <Tracking order={order} state={orderState} error={trackingError} onNewSwap={resetAll} />
        )}
      </main>

      <footer className="footer">
        <p className="footer-title">Swap privado • Seguro • Sin rastreo</p>
        <p>Usas tus propios fondos. FOXYCENTER no custodia fondos.</p>
      </footer>

      <CurrencyPicker
        open={picker === 'source'}
        items={SOURCE_CURRENCY_ITEMS}
        selectedKey={sourceCurrency?.key}
        onSelect={(item) => {
          setSourceTokenSymbol(item.token.symbol)
          onSelectSource(item.chainId)
        }}
        onClose={() => setPicker(null)}
      />
      <CurrencyPicker
        open={picker === 'dest'}
        items={DEST_CURRENCY_ITEMS}
        networks={DEST_NETWORK_CHIPS}
        selectedKey={destination.key}
        onSelect={(item) => setDestKey(item.key)}
        onClose={() => setPicker(null)}
      />
      <WalletSheet open={walletOpen} onClose={() => setWalletOpen(false)} autoConnect={autoConnect} />
      {version.banner && <UpdateBanner deferred={version.deferred} onApply={version.apply} />}
      {diagOn && <DiagPanel />}
    </div>
  )
}
