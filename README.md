# WhatsApp Business Agent · Aula Prime (Profesor Capi)

Bot comercial de WhatsApp para **Aula Prime**, impulsado por **Google Gemini** (`gemini-3-flash-preview` con respaldo automático a `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` / `gemini-flash-lite-latest`), OCR Vision de comprobantes, entrega privada y seguimiento inteligente para **Apuntes de Inglés del Profesor Capi (435 páginas en PDF + 200 tarjetas)** y **Mapas Mentales de Inglés Visual (301 páginas)**.

## Flujo conversacional de ventas

- **Primera respuesta siempre con imagen:** toda primera respuesta a un prospecto (desde anuncio de Meta o WhatsApp directo) adjunta el recurso visual que corresponde a su mensaje. Si Meta ya saludó, omite el saludo repetido pero igualmente adjunta la imagen de presentación.
- **Recorrido natural:** primera imagen con saludo y contexto → una pregunta útil cuando haga falta → beneficio concreto con ejemplo cotidiano (bases *A1* y tareas habituales *A2* del MCER) → 5 muestras reales si las pide → cierre claro hacia QR de Yape o resolución de dudas.
- **Respuesta inmediata a la intención:** «Hola» / «Quiero información» / «¿Qué incluye?» → `Profesor_Capi_Que_Incluye.png`; «¿Cuánto cuesta?» / «¿Qué oferta tienen?» → `Profesor_Capi_Ventas_WhatsApp.png` (*S/10 en total*); muestras → las 5 páginas reales (o página temática primero); «Quiero comprar» / QR → `Aula_Prime_QR_Yape.png` sin mostrar el nombre del destinatario.
- **Reintento de imagen sin duplicar saludo:** si falla el envío multimedia, registra el fallo y reintenta la imagen sin enviar un segundo saludo; marca el paso completado solo tras confirmar el envío.
- **Transparencia:** ante preguntas de identidad responde *"Soy el chat automatizado de Aula Prime. Si prefieres, puedo ayudarte a dejar tu consulta para el equipo."*

## Recursos multimedia oficiales (`data/media/`)

- **Ficha de bienvenida y contenido (sin precio ni Yape):** `Profesor_Capi_Que_Incluye.png` (alias `CAPI_CONTENIDO`).
- **Ficha visual de oferta con precio S/10:** `Profesor_Capi_Ventas_WhatsApp.png` (alias `CAPI_VENTAS`, enviada en «¿Cuánto cuesta?», «¿Qué oferta tienen?» o solicitud de ficha).
- **QR de Yape (sin nombre visible):** `Aula_Prime_QR_Yape.png` (se envía al pedir pagar o en el seguimiento tras muestras; el número autorizado `934 468 688` se indica solo si necesita pagar por número o si el QR no carga).
- **Cinco muestras ilustradas del libro (435 págs., ritmo ágil de 3 a 5 s al responder y pausas de 3 s entre imágenes con interrupción inmediata al cambiar de tema):**
  1. Pág. 18 — `Muestra_Capi_p018_Conoce_al_Profesor_Capi.jpg`
  2. Pág. 28 — `Muestra_Capi_p028_Pronombres.jpg`
  3. Pág. 41 — `Muestra_Capi_p041_Sustantivos_Contables.jpg`
  4. Pág. 48 — `Muestra_Capi_p048_Articulos.jpg`
  5. Pág. 59 — `Muestra_Capi_p059_Adjetivos.jpg`
- **Mapas Mentales (privado para compradores con libro entregado):**
  - Promoción: `Profesor_Capi_Mapas_Promo_Compradores.png` (`CAPI_MAPAS_OFERTA`)
  - Muestra: `Muestra_Mapas_p110_Preposiciones.jpg`

## Seguimiento ante silencio (60 min configurables)

- Plazo inicial configurable: **60 minutos** (máximo **1 seguimiento por consulta de compra**, dentro de la ventana de 24 horas).
- Comprueba en vivo antes de enviar que el cliente no respondió, no pidió esperar o dejar de recibir mensajes, no compró y no tiene verificación de pago abierta.
- **Cancelación ante cualquier evento entrante:** cualquier mensaje o evento entrante del cliente —incluso incompatible o no legible— cancela de inmediato el seguimiento pendiente hasta procesarlo.
- Si el cliente acordó una hora específica en hora peruana (`America/Lima`), respeta la hora acordada.
- **Dos variantes exactas:**
  - Si pidió información general y quedó en silencio: seguimiento breve ofreciendo aclarar dudas o ver páginas.
  - Si recibió las muestras y quedó en silencio: un solo mensaje acompañado de `Aula_Prime_QR_Yape.png` con el importe *S/10*.

## Oferta exclusiva Mapas Mentales (S/6 · vigencia real 5 horas)

- Programada automáticamente **5 a 10 minutos** después de la entrega confirmada (`ENTREGADO`) del libro, sin problemas de acceso pendientes.
- Vigencia real de **5 horas** (`America/Lima`) desde el primer envío confirmado, conservada sin reinicio en reenvíos o reintentos.
- Conserva S/6 si el abono se realizó dentro de las 5 horas aunque se valide después; deriva pagos tardíos a revisión humana.

## Selección de modelo Gemini

- **Modelo activo verificado:** `gemini-3-flash-preview` (Full Gemini 3 Flash, verificado en vivo en texto, formato CRM, JSON, OCR Vision y análisis de audio/video).
- **Respaldo estable conservado:** `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-flash-lite-latest` (modelo estable anterior mantenido para failover y reversión inmediata).

## Configuración privada de variables de entorno

No subas claves API, chats, comprobantes, enlaces reales de entrega ni videos/PDF de capacitación a GitHub. Configura `.env` localmente o en **Render → Environment** (ver [`.env.example`](.env.example)):

```env
PORT=3000
HOST=127.0.0.1
GEMINI_API_KEY=REEMPLAZAR_CON_TU_GEMINI_API_KEY
ACCESO_LIBRO=https://drive.google.com/drive/folders/EJEMPLO_ENLACE_PRIVADO_LIBRO_Y_TARJETAS
ACCESO_MAPAS=https://drive.google.com/drive/folders/EJEMPLO_ENLACE_PRIVADO_MAPAS_MENTALES
```

## Inicio local y pruebas

```bash
npm install
npm start
node tests/verify_update.mjs
```
