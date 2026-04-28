# Serviteca Web + API

## Requisitos

- Node.js 18 o superior
- npm

## Configuracion

1. Copia `.env.example` a `.env`.
2. Completa SMTP en `.env` y `OWNER_WHATSAPP` (enlace wa.me al taller).
3. Instala dependencias:

```bash
npm install
```

4. Inicia el servidor:

```bash
npm start
```

5. Abre [http://localhost:3000](http://localhost:3000)

## GitHub Pages (sitio en github.io)

GitHub solo sirve archivos estáticos; la API sigue en un servidor Node (p. ej. [Render](https://render.com) con `render.yaml`).

1. En el repositorio: **Settings → Pages → Source: GitHub Actions**.
2. **Settings → Secrets and variables → Actions → Variables**: cree `PUBLIC_API_BASE` con la URL absoluta de la API (ej. `https://su-servicio.onrender.com/api`, sin barra final).
3. Haga push a `main` (o ejecute el workflow **Publicar GitHub Pages** en la pestaña Actions). El flujo genera `api-site-config.json` en el despliegue con esa URL.

En local, `api-site-config.json` puede dejar `apiBase` vacío: el navegador usa `/api` en el mismo host que `npm start`.

## Endpoints

- `GET/POST /api/profiles`
- `GET/POST /api/bookings`
- `GET/POST/DELETE /api/services`
- `GET/POST/DELETE /api/schedule`
- `POST /api/notifications/email`
- `GET /api/vehicle-pricing` — precios por servicio y tipo (auto ciudad / SUV / camioneta)
- `POST /api/vehicle-pricing` — guardar matriz de precios
