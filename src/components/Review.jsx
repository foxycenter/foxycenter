import { formatExpiry, secondsUntil, shortAddress } from '../lib/format.js'
import { summarizeQuote } from '../lib/quoteSummary.js'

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

// Pantalla de revisión confiable: muestra lo que recibe el destinatario, el total
// que pagas, las comisiones y el vencimiento ANTES de llamar a placeOrder.
export default function Review({ quote, meta, onBack, onConfirm, onCancelWait, onRetryWait, walletSilent, placing, error, tick }) {
  void tick
  const privacy = quote.privacy
  const remaining = privacy ? secondsUntil(quote.expiresAt) : null
  const expired = remaining !== null && remaining <= 0
  const { btcSource, payText, receiveText, minText, fees, destCost } = summarizeQuote(quote, meta)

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
          <span className="leg-label">Recibe el destinatario {btcSource ? '(estimado)' : meta.destination.pricing ? '(esperado)' : ''}</span>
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
            {destCost && <Row label="Costo de puente y red" value={destCost} />}
            {minText && (
              <Row
                label="Mínimo que recibe"
                value={minText}
                hint={meta.destination.pricing ? 'Es el menor monto que puedes recibir según la cotización; lo normal es recibir cerca del esperado.' : undefined}
              />
            )}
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

      {privacy && !btcSource && meta.sourceAmount && (
        <p className="fine-print">
          Escribiste que el destinatario reciba {meta.sourceAmount} {meta.destination.symbol}. SilentSwap ajusta el pago para que reciba al menos eso: el costo de puente y red y las comisiones se suman a lo que pagas, y el monto que llega puede quedar unos centavos por encima.
        </p>
      )}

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
      {placing && walletSilent && (
        <div className="warning" role="status">
          <strong>¿Cerraste la ventana de tu billetera?</strong>{' '}
          {walletSilent.stage === 'order'
            ? 'Si no ves ninguna ventana abierta, toca «Cancelar» y revisa tu billetera antes de volver a intentar.'
            : 'Si no ves ninguna ventana abierta, toca «Reintentar». No se envió nada todavía.'}
          {onRetryWait && walletSilent.stage !== 'order' && (
            <button type="button" className="btn btn-primary btn-block" onClick={onRetryWait}>
              Reintentar
            </button>
          )}
        </div>
      )}
      {placing && onCancelWait && (
        <button type="button" className="btn btn-secondary btn-block" onClick={onCancelWait}>
          Cancelar
        </button>
      )}
      {expired && (
        <button type="button" className="btn btn-secondary btn-block" onClick={onBack}>
          Pedir una cotización nueva
        </button>
      )}
    </section>
  )
}
