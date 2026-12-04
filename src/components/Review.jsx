import { formatUnitsTrim, formatUsdcAmount, formatExpiry, secondsUntil, shortAddress } from '../lib/format.js'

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

// Pantalla de revisión confiable: muestra salidas, activos, comisiones y vencimiento
// ANTES de llamar a placeOrder.
export default function Review({ quote, meta, onBack, onConfirm, placing, error, tick }) {
  void tick
  const privacy = quote.privacy
  const remaining = privacy ? secondsUntil(quote.expiresAt) : null
  const expired = remaining !== null && remaining <= 0

  let sendText = ''
  let receiveText = ''
  if (privacy) {
    if (quote.sourceInput) {
      sendText = `${formatUnitsTrim(quote.sourceInput.amount, quote.sourceInput.decimals, 8)} ${quote.sourceInput.asset}`
    } else if (meta.sourceChain.kind === 'btc') {
      sendText = `${meta.sourceAmount} BTC`
    }
    if (quote.dest) {
      receiveText = `${formatUnitsTrim(quote.dest.expectedDestAmount, quote.dest.assetDecimals, 8)} ${quote.dest.assetSymbol}`
    } else {
      receiveText = `${formatUsdcAmount(quote.payoutAmount)} USDC`
    }
  } else {
    sendText = `${quote.inputFormatted} ${meta.sourceToken.symbol}`
    receiveText = `${quote.outputFormatted} ${meta.destination.symbol}`
  }

  const fees = privacy
    ? {
        service: formatUsdcAmount(quote.serviceFee ?? '0'),
        integrator: formatUsdcAmount(quote.integratorFee ?? '0'),
      }
    : null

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
          <span className="leg-label">Envías</span>
          <span className="leg-amount">{sendText}</span>
          <span className="leg-chain">{meta.sourceChain.name}</span>
        </div>
        <div className="review-arrow" aria-hidden="true">↓</div>
        <div className="review-leg">
          <span className="leg-label">Recibe el destinatario {privacy && meta.sourceChain.kind === 'btc' ? '(estimado)' : ''}</span>
          <span className="leg-amount accent">{receiveText}</span>
          <span className="leg-chain">{meta.destination.chainName}</span>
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
              hint={meta.sourceChain.kind === 'btc' ? 'No aplica a depósitos de Bitcoin' : undefined}
            />
            {quote.dest && (
              <Row
                label="Mínimo a recibir"
                value={`${formatUnitsTrim(quote.dest.minDestAmount, quote.dest.assetDecimals, 8)} ${quote.dest.assetSymbol}`}
              />
            )}
            <Row
              label="Vence"
              value={formatExpiry(quote.expiresAt)}
              hint={remaining !== null ? (expired ? 'Cotización vencida' : `en ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`) : undefined}
            />
          </>
        )}
        {!privacy && quote.fees && (
          <Row label="Comisiones de red y ruta (aprox.)" value={`$${Number(quote.fees.totalFeeUsd ?? 0).toFixed(2)}`} />
        )}
      </div>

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
