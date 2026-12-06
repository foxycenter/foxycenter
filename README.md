# FoxySwap

Swap de criptomonedas de FoxyCenter, integrado con SilentSwap para Latinoamérica.

Hecho con React + Vite y publicado en **Netlify**.

## Estado

En construcción: hoy el sitio muestra una página de "Pronto estará disponible".

## Publicación (Netlify)

La configuración del build está en `netlify.toml`:

- Build command: `npm run build`
- Carpeta publicada: `dist`

Cada cambio que se sube a la rama `main` se publica solo en Netlify.

## Configuración privada

Los datos privados (por ejemplo, el código de integración con SilentSwap) **no se guardan en este repositorio**.
Se configuran como variables de entorno en Netlify, en *Site configuration → Environment variables*.

## Desarrollo local

```bash
npm install
npm run dev
```

## Versión de la página (pestañas viejas)

Cada build lleva un id (`commit.hora`) dentro del bundle y en `/version.json` (sin caché; `index.html` también va sin caché, los `assets/*` con hash son inmutables). La página compara ambos al cargar, al volver del bfcache, al volver a ver la pestaña y cada ~5 min; si difieren, recarga cuando no hay una firma/orden en curso (o muestra un aviso discreto y recarga al terminar). Ver `src/lib/versionCheck.js`. En `?diag=1` se ve como `version current=… server=… action=reload|banner|skip`.
