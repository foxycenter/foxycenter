import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccount, useSwitchChain, useWalletClient } from 'wagmi'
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
  DEST_CURRENCY_ITEMS,
  SOURCE_CHAINS,
  SOURCE_CURRENCY_ITEMS,
  findDestination,
  findSourceChain,
  sourceTokensForChain,
} from './lib/chains.js'
import { loadIntegratorConfig } from './lib/config.js'
import { connectBitcoinWallet, detectBitcoinWallet, isLikelyBitcoinAddress } from './lib/bitcoin.js'
import { createClient, isValidEvmAddress, requestQuote } from './lib/swap.js'
import { translateError } from './lib/errors.js'
import { clearOrder, loadOrder, saveOrder } from './lib/orders.js'
import { formatUnitsTrim, formatUsdcAmount, normalizeAmountInput, shortAddress } from './lib/format.js'

function TokenWithBadge({ tokenIcon, chainIcon }) {
  return (
    <span className="token-badge-wrap sm">
      {tokenIcon && <img src={tokenIcon} alt="" className="token-icon" />}
      {chainIcon && <img src={chainIcon} alt="" className="network-badge" />}
    </span>
  )
}

export default function App() {
  const { address, isConnected, chainId: walletChainId } = useAccount()
  const { data: walletClient } = useWalletClient()
  const { switchChainAsync } = useSwitchChain()
  const disconnect = useDisconnectWallet()
  const autoConnect = useWalletAutoConnect()
  useWalletConnectResume()

  const [integratorId, setIntegratorId] = useState(null)
  const [configLoaded, setConfigLoaded] = useState(false)

  const [privacy, setPrivacy] = useState(true)
  const [sourceChainId, setSourceChainId] = useState(56)
  const [sourceTokenSymbol, setSourceTokenSymbol] = useState('USDC')
  const [destKey, setDestKey] = useState('usdc-8453')
  const [amount, setAmount] = useState('')
  const [recipient, setRecipient] = useState('')
  const [btcSender, setBtcSender] = useState('')

  const [picker, setPicker] = useState(null) // 'source' | 'token' | 'dest'
  const [walletOpen, setWalletOpen] = useState(() => Boolean(readWcRetry()))

  const [step, setStep] = useState('form') // form | review | tracking
  const [quote, setQuote] = useState(null)
  const [quoting, setQuoting] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  const [order, setOrder] = useState(() => loadOrder())
  const [orderState, setOrderState] = useState(null)
  const [trackingError, setTrackingError] = useState('')
  const stopTracking = useRef(null)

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

  const amountMode = isBtcSource ? 'input' : 'receive'
  const amountLabel =
    amountMode === 'receive'
      ? `Cantidad que recibe el destinatario (${destination.symbol})`
      : 'Cantidad que envías (BTC)'

  const needsEvmWallet = !isBtcSource

  const validation = useMemo(() => {
    if (!amount || Number(amount) <= 0) return 'Ingresa un monto mayor que cero.'
    if (!recipient) return 'Ingresa la dirección del destinatario.'
    if (destination.kind === 'btc' && !isLikelyBitcoinAddress(recipient)) return 'La dirección Bitcoin del destinatario no parece válida.'
    if (destination.kind === 'evm' && !isValidEvmAddress(recipient)) return 'La dirección del destinatario no parece válida.'
    if (isBtcSource && !isLikelyBitcoinAddress(btcSender)) return 'Ingresa la dirección de tu billetera Bitcoin (la que enviará los fondos).'
    if (needsEvmWallet && !isConnected) return 'Conecta tu billetera para continuar.'
    if (!privacy && destination.kind === 'btc') return 'El destino Bitcoin solo está disponible con PRIVATE activado.'
    if (!privacy && isBtcSource) return 'Bitcoin como origen solo está disponible con PRIVATE activado.'
    return ''
  }, [amount, recipient, destination, isBtcSource, btcSender, needsEvmWallet, isConnected, privacy])

  const onSelectSource = useCallback(
    async (id) => {
      const next = findSourceChain(id)
      if (!next) return
      setSourceChainId(next.id)
      setError('')
      if (next.kind === 'evm' && isConnected && walletChainId !== next.id) {
        try {
          await switchChainAsync({ chainId: next.id })
        } catch {
          // el usuario puede rechazar el cambio de red; se pedirá al confirmar
        }
      }
    },
    [isConnected, walletChainId, switchChainAsync],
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
    setQuoting(true)
    try {
      const client = createClient({
        integratorId,
        walletClient: isBtcSource ? undefined : walletClient,
        btcAddress: isBtcSource ? btcSender.trim() : undefined,
      })
      const inputAddress = isBtcSource ? btcSender.trim() : address
      const q = await requestQuote({
        client,
        privacy,
        sourceChain,
        sourceToken,
        amount,
        destination,
        recipient: recipient.trim(),
        inputAddress,
      })
      setQuote(q)
      setStep('review')
    } catch (err) {
      setError(translateError(err))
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
    return { send, receive, recipient: recipient.trim() }
  }

  async function handleConfirm() {
    if (!quote) return
    setError('')
    setPlacing(true)
    try {
      if (!isBtcSource && walletClient && walletChainId !== sourceChain.id) {
        await switchChainAsync({ chainId: sourceChain.id })
      }
      const client = createClient({
        integratorId,
        walletClient: isBtcSource ? undefined : walletClient,
        btcAddress: isBtcSource ? btcSender.trim() : undefined,
      })
      const placed = await client.placeOrder(quote)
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
      saveOrder(record)
      setOrder(record)
      setStep('tracking')
    } catch (err) {
      setError(translateError(err))
    } finally {
      setPlacing(false)
    }
  }

  function resetAll() {
    clearOrder()
    setOrder(null)
    setOrderState(null)
    setQuote(null)
    setError('')
    setStep('form')
  }

  const quoteIsPsbt = quote?.privacy && isBtcPsbtDeposit(quote.deposit)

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
          {isConnected ? (
            <button type="button" className="btn btn-wallet is-connected" onClick={() => disconnect()} title="Desconectar">
              {shortAddress(address, 4)}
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
      {autoConnect.inWallet && !isConnected && (
        <div className="inwallet-connect">
          <button
            type="button"
            className="btn btn-wallet is-cta inwallet-connect-btn"
            onClick={autoConnect.connectInWallet}
            disabled={autoConnect.isPending}
          >
            {autoConnect.isPending ? 'Conectando…' : `Conectar con ${autoConnect.shortName}`}
          </button>
          <p className="inwallet-connect-hint">Confirma el aviso en la app para conectar tu billetera.</p>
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


              <div className="leg">
                <div className="leg-head">
                  <span>{amountMode === 'receive' ? 'Pagas con' : 'Envías'}</span>
                </div>
                <div className="leg-controls">
                  <button type="button" className="select-btn currency" onClick={() => setPicker('source')} aria-label="Seleccionar moneda de origen">
                    <TokenWithBadge tokenIcon={sourceCurrency?.tokenIcon} chainIcon={sourceCurrency?.chainIcon} />
                    <span className="select-text">
                      <span className="select-symbol">{sourceToken?.symbol ?? '—'}</span>
                      <span className="select-network">{sourceChain.name}</span>
                    </span>
                    <span className="chev" aria-hidden="true">▾</span>
                  </button>
                </div>
              </div>

              <div className="leg">
                <div className="leg-head">
                  <label htmlFor="amount">{amountLabel}</label>
                </div>
                <input
                  id="amount"
                  className="amount-input"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(normalizeAmountInput(e.target.value))}
                  autoComplete="off"
                />
                {amountMode === 'receive' && (
                  <p className="fine-print">
                    Indicas cuánto recibe el destinatario. En la revisión verás el total que pagas, con comisiones y costos de red.
                  </p>
                )}
                {amountMode === 'input' && (
                  <p className="fine-print">
                    Con Bitcoin como origen no se puede fijar un monto exacto de destino: escribes lo que envías y en la revisión verás un estimado de lo que llega.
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
                <div className="leg-controls">
                  <button type="button" className="select-btn currency" onClick={() => setPicker('dest')} aria-label="Seleccionar moneda de destino">
                    <TokenWithBadge tokenIcon={destCurrency?.tokenIcon} chainIcon={destCurrency?.chainIcon} />
                    <span className="select-text">
                      <span className="select-symbol">{destination.symbol}</span>
                      <span className="select-network">{destination.chainName}</span>
                    </span>
                    <span className="chev" aria-hidden="true">▾</span>
                  </button>
                </div>
                <input
                  className="text-input"
                  placeholder={destination.kind === 'btc' ? 'Dirección Bitcoin del destinatario (bc1…)' : 'Dirección del destinatario (0x…)'}
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value.trim())}
                  autoComplete="off"
                  spellCheck="false"
                />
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
              meta={{ sourceChain, sourceToken, destination, recipient, sourceAmount: amount }}
              onBack={() => {
                setStep('form')
                setError('')
              }}
              onConfirm={handleConfirm}
              placing={placing}
              error={error}
              tick={tick}
            />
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
        selectedKey={destination.key}
        onSelect={(item) => setDestKey(item.key)}
        onClose={() => setPicker(null)}
      />
      <WalletSheet open={walletOpen} onClose={() => setWalletOpen(false)} autoConnect={autoConnect} />
    </div>
  )
}
