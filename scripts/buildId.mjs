// Identificador de versión de cada build (sin secretos: solo commit + hora).
// Se escribe en el bundle (__BUILD_ID__) y en /version.json; la página compara
// ambos para detectar que una pestaña vieja necesita recargarse.
import { execSync } from 'node:child_process'

const SAFE = /[^A-Za-z0-9._-]/g

export function resolveBuildId({ env = process.env, now = Date.now(), gitSha } = {}) {
  const override = String(env.FOXYSWAP_BUILD_ID || '').replace(SAFE, '').slice(0, 64)
  if (override) return override
  let sha = String(env.COMMIT_REF || env.GITHUB_SHA || gitSha || '').trim()
  if (!sha) {
    try {
      sha = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    } catch {
      sha = ''
    }
  }
  sha = sha.replace(SAFE, '').slice(0, 7)
  const stamp = Math.floor(now / 1000).toString(36)
  return sha ? `${sha}.${stamp}` : `t${stamp}`
}

export function versionJson(id, now = Date.now()) {
  return `${JSON.stringify({ version: id, builtAt: new Date(now).toISOString() })}\n`
}

// Plugin de Vite: define __BUILD_ID__ y emite version.json en `vite build`.
export function buildVersionPlugin(id) {
  return {
    name: 'foxyswap-build-version',
    config: (_cfg, { command }) => ({
      define: { __BUILD_ID__: JSON.stringify(command === 'build' ? id : 'dev') },
    }),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: versionJson(id) })
    },
  }
}
