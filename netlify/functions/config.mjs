// Devuelve el integratorId de SilentSwap desde la variable de entorno secreta
// SILENTSWAP_INTEGRATION_ID configurada en Netlify. No se incluye en el repositorio.
export default async () => {
  const integratorId = process.env.SILENTSWAP_INTEGRATION_ID || null
  return new Response(JSON.stringify({ integratorId }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

export const config = {
  path: '/api/config',
}
