import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { buildVersionPlugin, resolveBuildId } from './scripts/buildId.mjs'

const UPSTREAM = 'https://api.silentswap.com'

// En desarrollo local imita la función de Netlify /api/config.
// Lee SILENTSWAP_INTEGRATION_ID del entorno o de .env.local (ignorado por git).
function localConfigEndpoint(integratorId) {
  return {
    name: 'foxyswap-local-config',
    configureServer(server) {
      server.middlewares.use('/api/config', (_req, res) => {
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(JSON.stringify({ integratorId: integratorId || null }))
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const integratorId = process.env.SILENTSWAP_INTEGRATION_ID || env.SILENTSWAP_INTEGRATION_ID || ''
  return {
    plugins: [react(), localConfigEndpoint(integratorId), buildVersionPlugin(resolveBuildId())],
    base: './',
    server: {
      port: 3000,
      strictPort: true,
      // En desarrollo local imita el proxy de borde de Netlify hacia la API.
      proxy: {
        '/api/silentswap': {
          target: UPSTREAM,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/silentswap/, ''),
          configure(proxy) {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.removeHeader('origin')
              proxyReq.removeHeader('referer')
            })
          },
        },
      },
    },
  }
})
