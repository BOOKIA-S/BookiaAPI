# Publicar la API gratis (Render + MongoDB Atlas)

Ruta sin costo para tener la API en una URL pública. La web va en Vercel (ver `DEPLOY_FREE.md` de BookiaWeb) y la app móvil apunta a esta URL.

| Pieza   | Servicio             | Plan gratuito                                                              |
| ------- | -------------------- | -------------------------------------------------------------------------- |
| MongoDB | MongoDB Atlas        | Free cluster: 0.5 GB, 500 conexiones; se pausa tras 30 días sin conexiones |
| API     | Render (web service) | 750 h/mes; se duerme tras 15 min sin tráfico y tarda ~1 min en despertar   |

## 1. MongoDB Atlas

1. Crea una cuenta en https://www.mongodb.com/cloud/atlas/register y un cluster **Free** (AWS, `us-east-1`).
2. **Database Access**: crea un usuario (por ejemplo `bookia`) con una contraseña sin símbolos raros.
3. **Network Access**: agrega `0.0.0.0/0`. Render gratis no tiene IP fija, así que no hay otra forma.
4. **Connect > Drivers**: copia la cadena y agrégale el nombre de la base antes del `?`:
   `mongodb+srv://bookia:CONTRASEÑA@cluster0.xxxxx.mongodb.net/bookia?retryWrites=true&w=majority`

## 2. Cargar los datos de ejemplo (una sola vez, desde tu PC)

En la carpeta de este repo, con Docker (no hace falta Node instalado):

```bash
docker run --rm -v "${PWD}:/app" -w /app \
  -e MONGODB_URI="mongodb+srv://..." -e ADMIN_EMAIL=admin@bookia.local -e ADMIN_PASSWORD="UnaContraseñaLarga" \
  node:22 sh -c "npm ci && npm run seed"
```

O con Node 22: pon esas tres variables en `.env` y corre `npm ci && npm run seed`.

## 3. Render

1. Entra a https://render.com con tu cuenta de GitHub y dale acceso a `BOOKIA-S/BookiaAPI`.
2. **New > Blueprint**, elige este repo: Render lee `render.yaml` y crea `bookia-api` en plan Free.
   Si te pide tarjeta, usa **New > Web Service** con estos mismos valores: Node, build `npm ci --omit=dev`, start `npm start`, health check `/api/health`, plan **Free**.
3. Variables (las que `render.yaml` deja en blanco):
   - `MONGODB_URI`: la cadena del paso 1.
   - `CLIENT_URL`: la URL de la web en Vercel, sin `/` al final (por ejemplo `https://bookia-web.vercel.app`). Es el único origen que acepta CORS. Si todavía no la tienes, pon cualquiera y cámbiala después.
   - `FIREBASE_SERVICE_ACCOUNT`: opcional, solo para notificaciones push.
   - `NODE_ENV=production`, `TRUST_PROXY=1` y `JWT_SECRET` ya vienen del Blueprint. Si creaste el servicio a mano, agrégalas tú (`JWT_SECRET` largo y aleatorio).
4. Cuando termine el deploy, abre `https://<tu-servicio>.onrender.com/api/health` y debe responder `{"status":"ok"}`.

Cada push a `main` vuelve a desplegar solo.

## Notas

- **TRUST_PROXY=1**: Render pone un proxy delante de la API. Sin esta variable, el límite de intentos de login ve a todos los usuarios como la misma IP.
- **CORS**: la web llama a `/api` en su propio dominio y Vercel lo reenvía aquí, así que el navegador no hace peticiones cruzadas y la cookie de sesión (`SameSite=Strict`) funciona. La app móvil no manda `Origin`, así que CORS no le aplica.
- **Primera petición lenta**: si nadie usó la API en 15 minutos, la primera petición tarda cerca de un minuto. Para una demo, abre `/api/health` un minuto antes.
- **Respaldo**: `mongodump --uri "mongodb+srv://..." --archive=bookia.archive` (MongoDB Database Tools).
