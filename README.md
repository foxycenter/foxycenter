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
