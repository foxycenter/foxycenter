// Copia los archivos propios de Cloudflare Pages (cloudflare/) dentro de dist/
// después de `npm run build`. No afecta al build de Netlify.
import { cpSync, existsSync } from 'node:fs'

if (!existsSync('dist/index.html')) {
  console.error('Falta dist/: ejecuta primero `npm run build`.')
  process.exit(1)
}
for (const f of ['_worker.js', '_routes.json', '_headers', '404.html']) {
  cpSync(`cloudflare/${f}`, `dist/${f}`)
}
console.log('dist/ listo para Cloudflare Pages')
