// Carga el integratorId desde una función de Netlify (variable secreta del servidor).
// No se guarda en el repositorio ni en variables VITE_.

let cached = null

export async function loadIntegratorConfig() {
  if (cached) return cached
  const urls = ['/api/config', '/.netlify/functions/config']
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      if (!res.ok) continue
      const type = res.headers.get('content-type') ?? ''
      if (!type.includes('application/json')) continue
      const data = await res.json()
      cached = { integratorId: typeof data.integratorId === 'string' && data.integratorId ? data.integratorId : null }
      return cached
    } catch {
      // probar la siguiente URL
    }
  }
  cached = { integratorId: null }
  return cached
}

// Todas las llamadas del SDK pasan por el proxy del mismo dominio,
// porque el dominio principal foxycenter.org no está habilitado para CORS en la API.
export function sdkBaseUrl() {
  return `${window.location.origin}/api/silentswap`
}
