// Cloudflare Pages (modo "advanced"): equivale a las funciones de Netlify.
//   /api/config          <- netlify/functions/config.mjs
//   /api/silentswap/*    <- netlify/edge-functions/silentswap-proxy.js
// El resto de rutas lo atiende _routes.json directamente con los archivos
// estáticos (este Worker solo se ejecuta para /api/*).
// El integratorId viene de la variable SECRETA SILENTSWAP_INTEGRATION_ID del
// proyecto de Cloudflare Pages. No se guarda en el repositorio.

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

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extra },
  })
}

async function proxy(request) {
  const url = new URL(request.url)
  const path = url.pathname.slice(PREFIX.length) || '/'

  if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (!ALLOWED.some((re) => re.test(path))) return json({ error: 'ruta_no_permitida' }, 404)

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
    return json({ error: 'servicio_no_disponible' }, 502)
  }

  const outHeaders = new Headers()
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) outHeaders.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders })
}

// Netlify añade HSTS a todas las respuestas; aquí se añade a las del Worker
// (los archivos estáticos lo reciben desde _headers).
function withHsts(response) {
  const out = new Response(response.body, response)
  out.headers.set('strict-transport-security', 'max-age=31536000')
  return out
}

async function handle(request, env) {
  const { pathname } = new URL(request.url)

  if (pathname === '/api/config') {
    const integratorId = (env && env.SILENTSWAP_INTEGRATION_ID) || null
    return new Response(JSON.stringify({ integratorId }), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  }

  if (pathname === PREFIX || pathname.startsWith(`${PREFIX}/`)) return proxy(request)

  if (pathname.startsWith('/api/')) return json({ error: 'ruta_no_permitida' }, 404)

  return env.ASSETS.fetch(request)
}

export default {
  async fetch(request, env) {
    return withHsts(await handle(request, env))
  },
}
