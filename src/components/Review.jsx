import { formatUnitsTrim, formatUsdcAmount, formatExpiry, secondsUntil, shortAddress } from '../lib/format.js'
import { formatUsdc } from '@silentswap/sdk'
import { scaleDecimals } from '../lib/swap.js'

function Row({ label, value, strong, hint }) {
  return (
    <div className={`review-row ${strong ? 'is-strong' : ''}`}>
      <span className="review-label">{label}</span>
      <span className="review-value">
        {value}
        {hint && <span className="review-hint">{hint}</span>}
      </span>
    </div>
  )
}

function destCostFromQuote(quote) {
  if (!quote?.privacy || !quote.dest) return null
  const symbol = String(quote.dest.assetSymbol ?? '').toUpperCase()
  if (symbol === 'USDC') {
    const expected18 = scaleDecimals(quote.dest.expectedDestAmount ?? '0', quote.dest.assetDecimals, 18)
    const cost = BigInt(quote.payoutAmount ?? '0') - expected18
    if (cost > 0n) return `${formatUsdcAmount(cost.toString())} USDC`
    return null
  }
  if (quote.dest.destGasUsd != null && Number(quote.dest.destGasUsd) > 0) {
    return `≈ $${Number(quote.dest.destGasUsd).toFixed(2)}`
  }
  if (quote.dest.destQuoteUsd != null) {
    const payoutUsd = Number(formatUsdc(quote.payoutAmount ?? '0'))
    const cost = payoutUsd - Number(quote.dest.destQuoteUsd)
    if (cost > 0.004) return `≈ $${cost.toFixed(2)}`
  }
  return null
}

// Pantalla de revisión confiable: muestra lo que recibe el destinatario, el total
// que pagas, las comisiones y el vencimiento ANTES de llamar a placeOrder.
export default function Review({ quote, meta, onBack, onConfirm, placing, error, tick }) {
  void tick
  const privacy = quote.privacy
  const remaining = privacy ? secondsUntil(quote.expiresAt) : null
  const expired = remaining !== null && remaining <= 0
  const btcSource = meta.sourceChain.kind === 'btc'
  const destCost = destCostFromQuote(quote)

  let payText = ''
  let receiveText = ''
  let minText = null
  if (privacy) {
    if (quote.sourceInput) {
      payText = `${formatUnitsTrim(quote.sourceInput.amount, quote.sourceInput.decimals, 8)} ${quote.sourceInput.asset}`
    } else if (btcSource) {
      payText = `${meta.sourceAmount} BTC`
    } else {
      payText = `${formatUsdcAmount(quote.amount)} USDC`
    }
    if (quote.dest) {
      receiveText = `${formatUnitsTrim(quote.dest.expectedDestAmount, quote.dest.assetDecimals, 8)} ${quote.dest.assetSymbol}`
      minText = `${formatUnitsTrim(quote.dest.minDestAmount, quote.dest.assetDecimals, 8)} ${quote.dest.assetSymbol}`
    } else {
      receiveText = `${formatUsdcAmount(quote.payoutAmount)} USDC`
    }
  } else {
    payText = `${quote.inputFormatted} ${meta.sourceToken.symbol}`
    receiveText = `${quote.outputFormatted} ${meta.destination.symbol}`
  }

  const fees = privacy
    ? {
        service: formatUsdcAmount(quote.serviceFee ?? '0'),
        integrator: formatUsdcAmount(quote.integratorFee ?? '0'),
      }
    : quote.fees ?? null

  return (
    <section className="card review" aria-labelledby="review-title">
      <div className="card-head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Volver">
          ←
        </button>
        <h2 id="review-title">Revisa antes de confirmar</h2>
      </div>

      <div className="review-summary">
        <div className="review-leg">
          <span className="leg-label">Recibe el destinatario {btcSource ? '(estimado)' : ''}</span>
          <span className="leg-amount accent">{receiveText}</span>
          <span className="leg-chain">{meta.destination.chainName}</span>
        </div>
        <div className="review-arrow" aria-hidden="true">↓</div>
        <div className="review-leg">
          <span className="leg-label">Tú pagas en total</span>
          <span className="leg-amount">{payText}</span>
          <span className="leg-chain">{meta.sourceChain.name}</span>
        </div>
      </div>

      <div className="review-rows">
        <Row label="Destinatario" value={shortAddress(meta.recipient, 8)} />
        <Row label="Modo" value={privacy ? 'Privado (PRIVATE activado)' : 'Sin privacidad (Simple Bridge)'} />
        {privacy && (
          <>
            <Row label="Comisión de servicio" value={`${fees.service} USDC`} />
            <Row
              label="Comisión de integración"
              value={`${fees.integrator} USDC`}
              hint={btcSource ? 'No aplica a depósitos de Bitcoin' : undefined}
            />
            {destCost && (
              <Row
                label="Costo de puente y red"
                value={destCost}
                hint="Incluido en el total que pagas; no es una comisión de FoxySwap."
              />
            )}
            {minText && <Row label="Mínimo a recibir" value={minText} hint="Piso de la cotización si el puente varía." />}
            <Row
              label="Vence"
              value={formatExpiry(quote.expiresAt)}
              hint={remaining !== null ? (expired ? 'Cotización vencida' : `en ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`) : undefined}
            />
          </>
        )}
        {!privacy && fees && (
          <>
            <Row label="Comisiones de red y ruta (aprox.)" value={`$${Number(fees.totalFeeUsd ?? 0).toFixed(2)}`} />
            {(fees.bridgeUsd > 0 || fees.destinationGasUsd > 0 || fees.gasUsd > 0) && (
              <Row
                label="Detalle de red"
                value={`Puente $${Number(fees.bridgeUsd ?? 0).toFixed(2)} · Destino $${Number(fees.destinationGasUsd ?? 0).toFixed(2)} · Gas $${Number(fees.gasUsd ?? 0).toFixed(2)}`}
              />
            )}
          </>
        )}
      </div>

      {btcSource && (
        <p className="fine-print">
          Con Bitcoin como origen la cotización es por el monto que envías, no por un monto exacto de destino. Lo que recibe el destinatario es un estimado.
        </p>
      )}

      <div className="warning" role="note">
        <strong>Atención:</strong> los swaps usan fondos reales. Revisa el destinatario, los montos y las comisiones antes de firmar. Las transacciones en blockchain no se pueden revertir.
      </div>

      {error && <p className="error-text">{error}</p>}

      <button type="button" className="btn btn-primary btn-block btn-lg" disabled={placing || expired} onClick={onConfirm}>
        {placing ? 'Esperando tu billetera…' : expired ? 'Cotización vencida' : 'Confirmar swap'}
      </button>
      {expired && (
        <button type="button" className="btn btn-secondary btn-block" onClick={onBack}>
          Pedir una cotización nueva
        </button>
      )}
    </section>
  )
}
