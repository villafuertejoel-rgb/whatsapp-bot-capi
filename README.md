# WhatsApp Business Agent · Aula Prime (Profesor Capi · Edición 460-vigente)

Agente comercial de WhatsApp para **Aula Prime** (Perú), diseñado para conversar con **calidez humana real**, respaldado por una **memoria verificada de 863 páginas** (`CAPI_LIBRO`, `CAPI_TARJETAS` y `CAPI_MAPAS`), **Neon Postgres** (con cifrado AES-256-GCM y HMAC para PII), **conciliación OCR con Gemini Vision**, **coherencia contable exacta** entre *Panel*, *Embudo* y *Ventas y Pagos*, y **práctica económica 24/7 aislada**.

---

## 1. Arquitectura de Modelos IA y Respaldo (Failover)

- **Conversación comercial (principal):** Groq `openai/gpt-oss-120b` (alta naturalidad conversacional en español peruano, espejo automático *tú/usted*, razonamiento anti-bots real) con failover automático a `qwen/qwen3.8-27b` → `openai/gpt-oss-20b` → Google Gemini (`gemini-3-flash-preview` / `gemini-flash-lite-latest`).
- **OCR visual de comprobantes:** Google Gemini Vision (`gemini-3-flash-preview` → `gemini-3.5-flash-lite` → `gemini-flash-lite-latest`) incluso cuando el proveedor principal de chat es Groq.
- **Práctica económica 24/7 (simulación aislada):** `gemini-flash-lite-latest` con tope estricto de **USD 0.10/día**, **10 casos/día** y **12 llamadas/día** (hora `America/Lima`).
- **Auditoría de modelo real:** `Configuración → Motor IA` separa el *modelo configurado* del *último modelo y proveedor realmente ejecutado*.

---

## 2. Catálogo Verificado (Edición `460-vigente`) y Multimedia (`data/media/`)

| SKU | Producto | Precio | Detalle verificado |
|---|---|---|---|
| `CAPI_LIBRO` (`LIBRO_CAPI`) | Apuntes de Inglés del Profesor Capi + 200 tarjetas | **S/10** | Libro digital ilustrado en PDF (**435 páginas de contenido + 25 de solucionario y extras = 460 páginas totales**) + bono de **200 tarjetas («No lo traduzcas, dilo», 102 págs.)**. Descargable para celular/PC e imprimible. |
| `CAPI_MAPAS` (`MAPAS_CAPI`) | Mapas Mentales de Inglés Visual | **S/6** *(antes S/12)* | PDF visual de **301 páginas**. Oferta privada exclusiva para compradoras con libro confirmado y entregado, sin soporte de acceso abierto, vigente **5 horas** (`America/Lima`) tras el primer envío. |

### Recursos multimedia autorizados para clientes (todos `< 150 KB` en imagen)
- **5 muestras reales del libro (en orden):**
  1. `libro_p024` — `01_Capi_p024_Pronombres_y_presentacion.jpg`
  2. `libro_p048` — `02_Capi_p048_Articulos_a_an_the.jpg`
  3. `libro_p059` — `03_Capi_p059_Adjetivos_ilustrados.jpg`
  4. `libro_p122` — `04_Capi_p122_Tabla_12_tiempos_verbales.jpg`
  5. `libro_p296` — `05_Capi_p296_Frases_para_pedir_comida.jpg`
- **2 muestras del bono de tarjetas (SOLO ante solicitud explícita):** `tarjetas_p002` (`Capi_Tarjetas_p002.jpg`), `tarjetas_p004` (`Capi_Tarjetas_p004.jpg`).
- **4 muestras privadas de Mapas Mentales (SOLO compradoras elegibles, rotación sin repetir):** `mapas_p044`, `mapas_p038` (iniciales) y `mapas_p110`, `mapas_p150` (extras).
- **Video demo verificado (20 s):** `video_capi_demo` (`Profesor_Capi_Demo_WhatsApp_20s.mp4`, enviado únicamente a pedido o en rama B del experimento A/B).
- **Bloqueos permanentes de seguridad:** `video_capi_original` (34 s sin reconciliar) y referencias internas de terceros (`ref_arturo_vera`, `ref_majo`, `ref_patitas`) están bloqueados en capa de transporte y nunca pueden enviarse a clientes.

---

## 3. Causa Raíz de Fallas Corregidas y Coherencia de Datos

1. **Desactivación involuntaria del agente o modo de horario:**
   - *Causa raíz:* (a) Guardar ajustes desde otras pestañas enviaba un payload completo incluyendo `schedule` desde un DOM sin inicializar; (b) `GET /api/chats/:jid` disparaba `broadcastChatsAndMetrics()` sobrescribiendo estado activo en la UI; (c) tras un reinicio, ecos `fromMe` de mensajes enviados por el propio bot/entrega no estaban en memoria RAM y disparaban `pauseOnHumanReply`.
   - *Corrección:* Guardados parciales por sección (`saveScopedConfig`), `GET /api/chats/:jid` 100% de solo lectura (`POST /api/chats/:jid/read` separado) con guardia secuencial `openChatSeq`, verificación de ecos contra mensajes persistidos (`isAi || isSystemDelivery`), tabla/log de **Auditoría de control** (`GET /api/control/audit`) y motivo visible de pausa por hilo.
2. **Coherencia contable (Panel = Embudo = Ventas y Pagos):**
   - Una sola fuente verificada de pedidos (`orders.js` + `America/Lima`). Ejemplo de referencia: **1 compradora** con `CAPI_LIBRO` (S/10) + `CAPI_MAPAS` (S/6) = **2 pedidos pagados**, **1 compradora única**, **S/16.00 neto**, **0 pendientes**.
   - El **Embudo** proyecta por contacto **y SKU** (`productPipelineCards`), manteniendo `CAPI_LIBRO` cerrado en **S/10** aunque `CAPI_MAPAS` esté cotizado en **S/6**.
3. **Eliminación de mensajes tardíos tras pago confirmado y prioridad a soporte:**
   - `reconcileOrderByOperator` limpia `receiptFollowUpScheduledAt` al instante, y `runScheduledJobs` + `enqueueFixedReplies` re-verifican el estado vivo del pedido antes de enviar.
   - Mensajes de ayuda para abrir archivos (*"no sé abrirlo"*, *"no sé manejar estos equipos"*, *"me pide permiso"*) activan `supportOpen=true`, difieren la promo de Mapas y guían paso a paso citando las carpetas exactas: **«El libro de inglés del Profesor Capi»** y **«El bono “No lo traduzcas, dilo”»**.

---

## 4. Base de Datos Neon Postgres, Migraciones y Reversión

El sistema funciona de inmediato en modo local JSON y activa persistencia completa en **Neon Postgres** apenas configures `DATABASE_URL`:

1. Copia [`.env.example`](.env.example) a `.env` (o agrega las variables en **Render → Environment**):
   ```env
   DATABASE_URL=postgresql://usuario:clave@ep-ejemplo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require
   DATABASE_URL_UNPOOLED=postgresql://usuario:clave@ep-ejemplo.us-east-2.aws.neon.tech/neondb?sslmode=require
   APP_ENCRYPTION_KEY=<64-hex-o-32-bytes>
   APP_HMAC_KEY=<64-hex-o-32-bytes>
   GROQ_API_KEY=<tu-clave-groq>
   GEMINI_API_KEY=<tu-clave-gemini>
   ACCESO_LIBRO=https://drive.google.com/drive/folders/...
   ACCESO_MAPAS=https://drive.google.com/drive/folders/...
   YAPE_TITULAR_AUTORIZADO=<titular-oficial-autorizado>
   ```
2. Al arrancar (`npm start`), `src/db.js` ejecuta automáticamente la migración idempotente [`db/migrations/001_aula_prime_neon.sql`](db/migrations/001_aula_prime_neon.sql) (esquema dedicado `aula_prime`) y sincroniza el índice de **863 páginas** (`POST /api/knowledge/sync-neon`).
3. **Reversión segura (rollback):** Todas las tablas viven aisladas en el esquema `aula_prime`. Para revertir sin tocar otras tablas de tu base Neon:
   ```sql
   DROP SCHEMA IF EXISTS aula_prime CASCADE;
   ```
   Y si quitas `DATABASE_URL`, la aplicación vuelve de forma transparente al respaldo local sin perder operación.

---

## 5. Cómo Activar Práctica Económica 24/7 y Experimento Video A/B (20 s)

Ambas funciones vienen **desactivadas por defecto en producción** por seguridad:

1. **Práctica Económica 24/7 (Gemini · Tope USD 0.10/día):**
   - Ve a **Agente Comercial → Entrenamiento IA → Práctica económica 24/7 (Gemini · Aislada)**.
   - Activa el interruptor o pulsa **Ejecutar sesión de práctica**.
   - Todo corre en simulación estrictamente aislada (`0` envíos por WhatsApp, `0` escrituras en órdenes/chats reales) y cada sugerencia queda en estado **`pending`** hasta que la apruebes explícitamente en **Memoria de aprendizaje**.
2. **Experimento A/B Video Demo 20 s:**
   - Ve a **Agente Comercial → Entrenamiento IA → Experimento A/B: 5 Imágenes vs Video Demo 20s**.
   - Activa el interruptor para asignar determinísticamente por contacto (HMAC) Rama A (5 páginas) vs Rama B (Video demo 20 s + páginas), excluyendo automáticamente a contactos provenientes del mismo video (`mismo_video_capi`).

---

## 6. Inicio Local y Suites de Verificación

```bash
npm install
npm start

# Suite completa del Kit (SQL PGlite + índice 863 págs + 47 escenarios de regresión + muestra humana en vivo)
node tests/run_kit_regressions.mjs

# Suite anti-ban, OCR Vision, Groq y ciclo completo de pagos/entregas
node tests/verify_update.mjs
```
