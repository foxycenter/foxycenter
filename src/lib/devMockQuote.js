// ⚠️ SOLO DESARROLLO (vite dev + ?previewSaldo=1). Cotizaciones SIMULADAS para
// las capturas locales: no llaman a SilentSwap y nunca llegan a producción
// (App solo las usa detrás de import.meta.env.DEV). Precios aproximados del
// 6 dic 2026: ~345 SQGROW por USDC; 1 ETH ≈ 1.422 USDC; comisiones 0,5 % + 0,5 %.
export const DEV_MOCK_MARKER = 'DEV_MOCK_QUOTE'

export async function devMockQuote(req) {
  await new Promise((r) => setTimeout(r, 150))
  const out = req.outputs[0]
  const budget = BigInt(out.amount) // USDC del destinatario (18 decimales)
  const usdc = Number(budget) / 1e18
  const tokens = usdc * 345 * (1 + 0.00002 * usdc)
  const debit = BigInt(Math.round(tokens * 1e9))
  const toEth = out.dest?.assetSymbol === 'ETH'
  const expected = toEth ? BigInt(Math.floor((usdc * 0.9925 / 1422) * 1e18)) : BigInt(Math.floor(usdc * 0.9925 * 1e6))
  return {
    mock: DEV_MOCK_MARKER,
    privacy: true,
    id: 'dev-mock',
    amount: ((budget * 101n) / 100n).toString(),
    payoutAmount: budget.toString(),
    serviceFee: (budget / 200n).toString(),
    integratorFee: (budget / 200n).toString(),
    expiresAt: Math.floor(Date.now() / 1000) + 600,
    sourceInput: { amount: debit.toString(), decimals: 9, asset: 'SQGROW', chainId: 1 },
    bridge: { sourceAmount: debit.toString(), sourceChainId: 1, sourceToken: '0xb72E76cCf005313868DB7b48070901a44629da98' },
    dest: {
      expectedDestAmount: expected.toString(),
      minDestAmount: ((expected * 97n) / 100n).toString(),
      assetDecimals: toEth ? 18 : 6,
      assetSymbol: toEth ? 'ETH' : 'USDC',
      ...(toEth ? { destQuoteUsd: Number(((usdc * 0.9925) * 0.998).toFixed(2)) } : {}),
    },
  }
}
