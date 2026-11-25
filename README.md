# WhatsApp Business Agent · Aula Prime (Profesor Capi)

Bot comercial de WhatsApp con interfaz tipo WhatsApp Web, conexión por código QR, IA con Google Gemini (incluyendo OCR Vision de comprobantes), gestión de pedidos y entregas privadas para **Apuntes de Inglés del Profesor Capi** y **Mapas Mentales de Inglés Visual**.

## Funcionalidades principales

- **Ritmo natural de respuestas:**
  - Pausa variable entre **5 y 10 segundos** antes de responder a cada intervención del cliente, aplicada de forma asíncrona por chat sin bloquear la recepción de otros mensajes.
  - Secuencias de imágenes con **5 segundos entre imágenes**, texto introductorio en la primera imagen y una sola pregunta breve al final.
  - **Interrupción por cambio de tema:** si el cliente escribe un mensaje nuevo mientras hay imágenes pendientes, la secuencia se detiene inmediatamente para atender el nuevo tema; las muestras se retoman si vuelve a pedirlas.
  - Protección contra duplicados en reintentos.

- **Cinco muestras ilustradas del libro (`MUESTRA` / «quiero ver por dentro»):**
  1. Pág. 18 — `Muestra_Capi_p018_Conoce_al_Profesor_Capi.jpg`
  2. Pág. 28 — `Muestra_Capi_p028_Pronombres.jpg`
  3. Pág. 41 — `Muestra_Capi_p041_Sustantivos_Contables.jpg`
  4. Pág. 48 — `Muestra_Capi_p048_Articulos.jpg`
  5. Pág. 59 — `Muestra_Capi_p059_Adjetivos.jpg`
  - Si el cliente pregunta por un tema concreto, el bot envía primero la muestra correspondiente.

- **Oferta exclusiva de Mapas Mentales (S/6 · vigencia real de 5 horas):**
  - Reservada exclusivamente a compradores con pago confirmado y entrega verificada (`ENTREGADO`) del libro y sin problemas de acceso pendientes.
  - **Programación automática:** se programa entre **5 y 10 minutos después de la entrega del libro**, persiste en `data/orders.json` y se envía una sola vez usando `Profesor_Capi_Mapas_Promo_Compradores.png` (vinculada a `CAPI_MAPAS_OFERTA`).
  - **Vigencia real de 5 horas (`America/Lima`):** inicia cuando se confirma el primer envío de la promoción y conserva exactamente la misma fecha y hora de vencimiento en reenvíos, reintentos y respuestas posteriores.
  - Si el abono se realizó dentro de las 5 horas, conserva S/6 aunque se confirme después; pagos posteriores al vencimiento pasan a revisión humana sin cotizar otro importe.
  - Muestra privada bajo demanda (`MUESTRA DE MAPAS`): adjunta `Muestra_Mapas_p110_Preposiciones.jpg`.

- **Validación y seguimiento de comprobantes (Libro y Mapas):**
  - Registra el libro (`LIBRO_CAPI` · S/10) y los mapas (`MAPAS_CAPI` · S/6) como pedidos independientes.
  - Programa automáticamente una revisión de seguimiento entre **5 y 10 minutos desde la primera captura recibida del pedido** (las capturas repetidas no reinician la espera ni duplican envíos).
  - Si el abono ya está validado al cumplirse el plazo, envía la confirmación y el material; si sigue en revisión, informa el estado en tono tranquilo sin prometer una hora de entrega.

## Configuración privada de variables de entorno

No subas claves API ni enlaces reales de entrega a GitHub. Usa un archivo `.env` local (ignorado por `.gitignore`) o configura las variables en **Render → Environment**.

Consulta [`.env.example`](.env.example):

```env
PORT=3000
HOST=127.0.0.1

# Clave API de Google Gemini (o OPENAI_API_KEY)
GEMINI_API_KEY=REEMPLAZAR_CON_TU_GEMINI_API_KEY

# Enlaces privados de entrega (el servidor los sustituye solo tras confirmar el pago)
ACCESO_LIBRO=https://drive.google.com/drive/folders/EJEMPLO_ENLACE_PRIVADO_LIBRO_Y_TARJETAS
ACCESO_MAPAS=https://drive.google.com/drive/folders/EJEMPLO_ENLACE_PRIVADO_MAPAS_MENTALES
```

- `ACCESO_LIBRO`: enlace privado de entrega para los Apuntes de 435 páginas + 200 tarjetas de regalo (`LIBRO_CAPI`).
- `ACCESO_MAPAS`: enlace privado de entrega para los Mapas Mentales de Inglés Visual de 301 páginas (`MAPAS_CAPI`). El servidor sustituye `{{ACCESO_MAPAS}}` únicamente después de validar el abono de los mapas.

## Inicio local y despliegue en Render

```bash
npm install
npm start
```

- **Local:** disponible en `http://localhost:3000` (o haz doble clic en `INICIAR_BOT.bat`).
- **Render:** incluye [`render.yaml`](render.yaml) y endpoint `GET /health` para monitoreo continuo. Configura `GEMINI_API_KEY`, `ACCESO_LIBRO` y `ACCESO_MAPAS` en **Environment** antes de desplegar.

## Pruebas automatizadas

```bash
node tests/verify_update.mjs
```
