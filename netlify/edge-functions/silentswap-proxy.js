// Proxy del mismo dominio hacia la API de SilentSwap.
// Motivo: https://foxycenter.org (dominio principal) no está habilitado para CORS
// en api.silentswap.com; las llamadas servidor a servidor no necesitan CORS.
// Solo reenvía las rutas que usa el SDK y transmite respuestas en streaming (SSE).

const UPSTREAM = 'https://api.silentswap.com'
const PREFIX = '/api/silentswap'

const ALLOWED = [
  /^\/orders$/,
  /^\/order\/0x[0-9a-fA-F]+$/,
  /^\/order\/0x[0-9a-fA-F]+\/events$/,
  /^\/order\/0x[0-9a-fA-F]+\/deposit-tx$/,
  /^\/order\/0x[0-9a-fA-F]+\/reject-psbt$/,
  /^\/dest-assets$/,
  /^\/health$/,
  /^\/simple-bridge\/quote$/,
  /^\/simple-bridge\/status$/,
]

const FORWARD_REQUEST_HEADERS = ['content-type', 'accept', 'authorization']
const FORWARD_RESPONSE_HEADERS = ['content-type', 'cache-control']

export default async (request) => {
  const url = new URL(request.url)
  const path = url.pathname.slice(PREFIX.length) || '/'

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204 })
  }
  if (!ALLOWED.some((re) => re.test(path))) {
    return new Response(JSON.stringify({ error: 'ruta_no_permitida' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    })
  }

  const headers = new Headers()
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }

  const init = { method: request.method, headers, redirect: 'manual' }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer()
  }

  let upstream
  try {
    upstream = await fetch(`${UPSTREAM}${path}${url.search}`, init)
  } catch {
    return new Response(JSON.stringify({ error: 'servicio_no_disponible' }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    })
  }

  const outHeaders = new Headers()
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) outHeaders.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders })
}

export const config = {
  path: '/api/silentswap/*',
}
