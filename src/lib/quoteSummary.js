// Textos de una cotización (monto que pagas, lo que recibe el destinatario,
// comisiones) compartidos por la revisión y el estimado en vivo del formulario.
import { formatUsdc } from '@silentswap/sdk'
import { formatUnitsTrim, formatUsdcAmount } from './format.js'
import { scaleDecimals } from './swap.js'

export function destCostFromQuote(quote) {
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

// meta: { sourceChain, sourceToken, destination, sourceAmount }
export function summarizeQuote(quote, meta) {
  const privacy = Boolean(quote?.privacy)
  const btcSource = meta?.sourceChain?.kind === 'btc'
  let payText = ''
  let receiveText = ''
  let minText = null
  if (privacy) {
    if (quote.sourceInput) {
      payText = `${formatUnitsTrim(quote.sourceInput.amount, quote.sourceInput.decimals, 6)} ${quote.sourceInput.asset}`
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
  return { privacy, btcSource, payText, receiveText, minText, fees, destCost: destCostFromQuote(quote) }
}

// Nota bajo el resumen (modo privado, origen no BTC). El monto que escribe el
// usuario es lo que PAGA (pay-first): lo que recibe el destinatario sale de la
// cotización. Antes decía "el destinatario reciba <monto escrito> <moneda destino>",
// que confundía el monto a pagar con la moneda de destino (p. ej. "5000 ETH").
export function payFirstNote(quote, meta) {
  const { privacy, btcSource, payText } = summarizeQuote(quote, meta)
  if (!privacy || btcSource) return null
  return `Pagas ${payText}: es lo que descuenta tu billetera (la cotización puede ajustar lo que escribiste hasta un 0,75 % para cuadrar el cobro). Lo que recibe el destinatario ya tiene descontados el costo de puente y red y las comisiones.`
}
