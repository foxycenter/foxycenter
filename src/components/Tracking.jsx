import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { STATUS_LABELS, STATUS_STEPS, TERMINAL_STATUSES, stepIndexFor } from '../lib/orders.js'
import { shortAddress } from '../lib/format.js'
import { NO_DEPOSIT_STATUSES } from '../lib/inflight.js'

function DepositPanel({ deposit }) {
  const [qr, setQr] = useState('')
  const uri = `bitcoin:${deposit.address}?amount=${encodeURIComponent(deposit.amount)}`
  useEffect(() => {
    let alive = true
    QRCode.toDataURL(uri, { margin: 1, width: 220, color: { dark: '#0b0b0f', light: '#ffffff' } })
      .then((d) => alive && setQr(d))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [uri])

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // sin portapapeles
    }
  }

  return (
    <div className="deposit-panel">
      <h3>Envía {deposit.amount} {String(deposit.asset).toUpperCase()} a esta dirección</h3>
      {qr && <img className="qr" src={qr} alt="Código QR de la dirección de depósito" />}
      <code className="deposit-address">{deposit.address}</code>
      <div className="row-actions">
        <button type="button" className="btn btn-secondary" onClick={() => copy(deposit.address)}>
          Copiar dirección
        </button>
        <a className="btn btn-secondary" href={uri}>
          Abrir en billetera Bitcoin
        </a>
      </div>
      <p className="fine-print">Envía exactamente el monto indicado desde cualquier billetera o exchange.</p>
    </div>
  )
}

export default function Tracking({ order, state, error, onNewSwap }) {
  const status = state?.status ?? (order?.externalDeposit ? 'AWAITING_DEPOSIT' : 'OPEN')
  const stepIndex = stepIndexFor(status)
  const failed = status === 'FAILED' || status === 'ABORTED'
  const done = TERMINAL_STATUSES.has(status)
  // Orden retomada tras recargar la página mientras se firmaba: si aún no se ve
  // el depósito, puede que no se haya firmado y no se haya movido nada.
  const resumedUnconfirmed = Boolean(order?.pending) && (!state?.status || NO_DEPOSIT_STATUSES.has(state.status)) && !done

  return (
    <section className="card tracking" aria-labelledby="tracking-title">
      <div className="card-head">
        <h2 id="tracking-title">Estado de tu swap</h2>
      </div>

      <ol className="steps-progress">
        {STATUS_STEPS.map((s, i) => (
          <li key={s.key} className={`${i <= stepIndex && !failed ? 'is-done' : ''} ${i === stepIndex ? 'is-current' : ''}`}>
            <span className="dot" />
            <span>{s.label}</span>
          </li>
        ))}
      </ol>

      <p className={`status-pill ${failed ? 'is-failed' : done ? 'is-ok' : ''}`}>
        {STATUS_LABELS[status] ?? status}
      </p>

      {resumedUnconfirmed && (
        <div className="warning" role="status">
          <p>
            La página se recargó mientras firmabas. Estamos revisando si tu envío alcanzó a salir.
            Si no llegaste a confirmar en tu billetera, no se movió nada de tus fondos.
          </p>
          <button type="button" className="btn btn-secondary" onClick={onNewSwap}>
            No firmé: empezar de nuevo
          </button>
        </div>
      )}

      {order?.externalDeposit && !done && <DepositPanel deposit={order.externalDeposit} />}

      {order?.summary && (
        <div className="review-rows">
          <div className="review-row">
            <span className="review-label">Envías</span>
            <span className="review-value">{order.summary.send}</span>
          </div>
          <div className="review-row">
            <span className="review-label">Recibe</span>
            <span className="review-value">{order.summary.receive}</span>
          </div>
          <div className="review-row">
            <span className="review-label">Destinatario</span>
            <span className="review-value">{shortAddress(order.summary.recipient, 8)}</span>
          </div>
        </div>
      )}

      {error && <p className="error-text">{error}</p>}

      <p className="fine-print">
        Puedes cerrar esta página: al volver desde este mismo navegador retomaremos el seguimiento.
      </p>

      {done && (
        <button type="button" className="btn btn-primary btn-block" onClick={onNewSwap}>
          Hacer otro swap
        </button>
      )}
    </section>
  )
}
