# FoxySwap en Cloudflare Pages (preparado, sin activar)

Esta carpeta deja el sitio listo para correr en Cloudflare Pages **sin tocar Netlify**
ni `foxycenter.org`. Nada de aquí se usa en el build de Netlify.

## Qué reglas de Netlify se portaron y cómo

| Netlify | Cloudflare Pages |
|---|---|
| `[[headers]]` `/version.json` → `no-cache, no-store, must-revalidate` + `application/json` | `cloudflare/_headers` (misma regla) |
| `/index.html` y `/` → `no-cache, must-revalidate` | `cloudflare/_headers` |
| `/assets/*` → `public, max-age=31536000, immutable` | `cloudflare/_headers` |
| HSTS (Netlify lo añade solo) | `_headers` (`/*`) + `_worker.js` para las respuestas de `/api/*` |
| Sin regla SPA `/* → /index.html` (rutas desconocidas dan 404) | `cloudflare/404.html` (desactiva el «fallback SPA» de Pages para que se comporte igual: 404) |
| Función `/api/config` (`netlify/functions/config.mjs`) | `cloudflare/_worker.js` (lee el secreto `SILENTSWAP_INTEGRATION_ID`) |
| Edge function `/api/silentswap/*` (`silentswap-proxy.js`) | `cloudflare/_worker.js` (misma lista blanca de rutas, mismos headers, streaming) |
| `VITE_WALLETCONNECT_PROJECT_ID` (público, en `netlify.toml`) | variable normal del proyecto Pages |
| `NODE_VERSION=20` | variable `NODE_VERSION=20` |

`_routes.json` hace que el Worker solo corra para `/api/*`; el resto son archivos estáticos.

## Variables / secretos del proyecto Pages

- `SILENTSWAP_INTEGRATION_ID` — **secreto**. Se crea a mano en Cloudflare (Settings → Variables and Secrets).
  Nunca en git ni en logs. Sin él el sitio funciona pero las cotizaciones no cobran la comisión.
- `VITE_WALLETCONNECT_PROJECT_ID` — público.
- `NODE_VERSION` — `20`.

## Construir y subir (manual)

```sh
npm ci
VITE_WALLETCONNECT_PROJECT_ID=<id público de netlify.toml> npm run build
node scripts/cloudflare-prepare.mjs      # copia _worker.js, _routes.json, _headers, 404.html a dist/
CLOUDFLARE_API_TOKEN=... npx wrangler pages deploy dist --project-name foxyswap --branch main
```

## WalletConnect / Reown

El proyecto de Reown tiene lista de dominios permitidos. Cada dominio nuevo (`foxyswap.pages.dev`, etc.)
debe agregarse en cloud.reown.com → proyecto → Domain allowlist; si no, el relay responde
`Unauthorized: origin not allowed` y no se puede conectar ninguna billetera por WalletConnect.

## Cambio de dominio (NO hecho todavía)

1. Merge de este PR + deploy final desde `main` a Pages; secreto `SILENTSWAP_INTEGRATION_ID` puesto.
2. Prueba en celular real en `foxyswap.pages.dev` (con el dominio permitido en Reown).
3. Pages → proyecto → Custom domains → agregar `foxycenter.org` (y `www.foxycenter.org`).
4. DNS (zona en la misma cuenta de Cloudflare): reemplazar
   `CNAME foxycenter.org → apex-loadbalancer.netlify.com` y
   `CNAME www → foxycenter.netlify.app` por `CNAME → foxyswap.pages.dev`. No tocar MX ni TXT.
5. Esperar certificado activo y verificar `/version.json`, `/api/config`, conexión de billetera.

**Vuelta atrás:** volver a poner los dos CNAME de Netlify (valores arriba, TTL auto, sin proxy) y quitar
el dominio del proyecto Pages. Netlify sigue con el sitio publicado.
