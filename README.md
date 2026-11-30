# WhatsApp Business Agent · Aula Prime (Profesor Capi · Edición 460-vigente)

Agente comercial de WhatsApp para **Aula Prime** (Perú), diseñado para conversar con **calidez humana real**, respaldado por una **memoria verificada de 863 páginas** (`CAPI_LIBRO`, `CAPI_TARJETAS` y `CAPI_MAPAS`), **Neon Postgres** (con cifrado AES-256-GCM y HMAC para PII), **conciliación OCR con Gemini Vision**, **coherencia contable exacta** entre *Panel*, *Embudo* y *Ventas y Pagos*, y **práctica económica 24/7 aislada**.

---

## 1. Arquitectura de Modelos IA y Respaldo (Failover)

- **Consultas abiertas:** Groq `openai/gpt-oss-120b` con respaldo a `qwen/qwen3.8-27b` → `openai/gpt-oss-20b` → Google Gemini (`gemini-3-flash-preview` / `gemini-flash-lite-latest`). El saludo comercial, el precio, las muestras, los datos de pago y los estados salen de rutas fijas.
- **OCR visual de comprobantes:** Google Gemini Vision (`gemini-3-flash-preview` → `gemini-3.5-flash-lite` → `gemini-flash-lite-latest`) incluso cuando el proveedor principal de chat es Groq.
- **Práctica económica 24/7 (simulación aislada):** `gemini-flash-lite-latest` con tope estricto de **USD 0.10/día**, **10 casos/día** y **12 llamadas/día** (hora `America/Lima`).
- **Auditoría de modelo real:** `Configuración → Motor IA` separa el *modelo configurado* del *último modelo y proveedor realmente ejecutado*.

---

## 2. Catálogo Verificado (Edición `460-vigente`) y Multimedia (`data/media/`)

| SKU | Producto | Precio | Detalle verificado |
|---|---|---|---|
| `CAPI_LIBRO` (`LIBRO_CAPI`) | Apuntes de Inglés del Profesor Capi + 200 tarjetas | **S/10** | Libro digital ilustrado en PDF (**435 páginas de contenido + 25 de solucionario y extras = 460 páginas totales**) + bono de **200 tarjetas («No lo traduzcas, dilo», 102 págs.)**. Descargable para celular/PC e imprimible. |
| `CAPI_MAPAS` (`MAPAS_CAPI`) | Mapas Mentales de Inglés Visual | **S/6** | PDF de **301 páginas**. Oferta opcional de **5 horas** para compradores con el libro entregado y consentimiento. El piloto de prospectos seleccionados inicia desactivado. |

### Recursos multimedia autorizados para clientes
- **5 muestras reales del libro (en orden):**
  1. `libro_p024` — `01_Capi_p024_Pronombres_personales.jpg`
  2. `libro_p048` — `02_Capi_p048_Articulos_ilustrados.jpg`
  3. `libro_p059` — `03_Capi_p059_Adjetivos_ilustrados.jpg`
  4. `libro_p122` — `04_Capi_p122_Tabla_12_tiempos_verbales.jpg`
  5. `libro_p296` — `05_Capi_p296_Frases_para_pedir_comida.jpg`
- **3 vistas del bono de tarjetas** en un bloque aparte después de las cinco páginas o ante un pedido específico de tarjetas. Se muestran reacciones cotidianas, frases del trabajo y frases de restaurante.
- **4 muestras de Mapas Mentales** para contactos elegibles. Se usan `mapas_p044` y `mapas_p038` al inicio y `mapas_p110` y `mapas_p150` si piden otros temas.
- **Video demo verificado de 20 s:** `Profesor_Capi_Demo_WhatsApp_20s.mp4` disponible a pedido y en el seguimiento único tras la información cuando el anuncio de origen no mostró ya un video.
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

## 7. Diagnóstico del canal y atribución de ventas

- Render arranca con `npm start`, que ejecuta `src/server.js`. `GET /health` devuelve `OK` e incluye `X-Deploy-Commit` si Render proporcionó un SHA válido en `RENDER_GIT_COMMIT`. Compara ese valor con `git rev-parse HEAD` o revisa el commit en el historial de despliegues de Render. El número de revisión de la configuración del panel es independiente del commit. [Variables de Render](https://render.com/docs/environment-variables#by-runtime)
- El servidor usa Express 4.22.3 y Socket.IO 4.8.4. El conector fijado en el repositorio es Baileys 7.0.0-rc14, con emparejamiento mediante QR. `src/whatsapp.js` recibe mensajes en `messages.upsert`, registra el envío por su ID exacto y usa `messages.update` para observar el acuse de entrega disponible. El campo `fromMe` identifica la línea del negocio, con autor desconocido si el ID no coincide con un envío del proceso o del asesor. El conector puede omitir la referencia al anuncio, el acuse o el autor. [Código del conector](https://github.com/WhiskeySockets/Baileys/blob/master/WAProto/WAProto.proto)
- Las respuestas abiertas se resuelven en `src/ai.js`; el proveedor activo se determina desde la configuración y las claves disponibles. El repositorio configura Groq con `openai/gpt-oss-120b` para conversación y Gemini para respaldo y lectura de comprobantes. La disponibilidad y cuota dependen de las cuentas activas. `src/db.js` aplica `001_aula_prime_neon.sql` y `002_sales_telemetry.sql` con Postgres configurado. La bitácora local también funciona por sí sola y se sincroniza después de que la base esté preparada.
- Los eventos permiten ver por separado la hora del proveedor, la recepción local, la cola, el procesamiento, cada intento de envío y el acuse. La vista de diagnóstico distingue descartes por antigüedad, agente pausado, exclusión y otras reglas, y cuenta reintentos. El plan Free de Render puede suspenderse por inactividad y su disco es efímero, por lo que los eventos de arranque y los registros del servicio son necesarios para comprobar un reinicio histórico. [Limitaciones del plan Free](https://render.com/docs/free)
- La atribución lee la referencia de anuncio del evento estructurado del proveedor, conserva una huella del clic y agrupa las compras verificadas por anuncio, día de Lima y producto. El pedido debe estar vinculado a un mensaje entrante de la misma conversación comercial que recibió la referencia. Se usa una ventana local de 24 horas para delimitar esa conversación. Los pedidos sin ese vínculo aparecen como ingresos sin atribución. La diferencia entre ingresos y costes aparece si se aportan costes verificados en céntimos. La exportación conserva eventos y referencias seudónimas del canal; omite números, textos de clientes, capturas y enlaces privados. No se envían conversiones a Meta.

```bash
node --test tests/sales_telemetry.test.mjs
node scripts/export-sales-telemetry.mjs --desde 2026-11-27 --hasta 2026-11-28
node scripts/export-sales-telemetry.mjs --desde 2026-11-27 --hasta 2026-11-28 --resumen
```

Para el resumen, `--costos archivo.json` admite un objeto como `{"123456789:2026-11-28": 750}`, con los costes totales conocidos de ese anuncio y cohorte en céntimos. Usa `--neon` en un entorno con acceso autorizado a la base cuando se necesiten sus registros. En el panel existente, añade `includeAttribution=1` al parámetro de consulta de `GET /api/sales/dashboard` para incluir los agregados.

## 8. Revisión comercial de Aula Prime

`npm run simulate:sales` prueba el despachador de producción con un socket simulado. Usa un directorio temporal, imágenes del repositorio y enlaces ficticios. Puedes ver los mensajes y pies de foto con `AULA_PRIME_SIMULATION_TRANSCRIPT=1`. Las suites adicionales se ejecutan con `node --test tests/sales_outreach.mjs tests/payment_flow.mjs tests/sales_telemetry.test.mjs`. Para las dos suites históricas usa una copia aislada si hay datos operativos en `data`. Define enlaces distintos de prueba en `ACCESO_LIBRO_Y_TARJETAS` y `ACCESO_MAPAS`.

`npm run test:control` prueba la apertura, lectura, recarga y pausa contra un panel local aislado. Para simular de principio a fin con un identificador propio, ejecuta `npm run simulate:sales` con `AULA_PRIME_TEST_PHONE` como número internacional. El socket de la prueba simula el envío y el acuse.

### Panel de prueba local

Inicia el panel en loopback con `AULA_PRIME_SIMULATION_DATA_DIR` apuntando a una carpeta nueva y abre `http://localhost:3000/#simulador`. Selecciona **Ver flujo completo** o recorre los mensajes a tu ritmo. El simulador usa un emisor de prueba y un directorio aislado por conversación. El historial de prueba se muestra de nuevo al recargar la misma pestaña. **Guardar borrador** guarda el guion en ese navegador y **Activar revisión** aplica el guion al panel abierto y conserva su revisión anterior. Puedes abrir el editor directamente con `#entrenamiento`. El destino de prueba con esa variable rechaza la conexión de WhatsApp.

### Práctica comercial programada

Abre **Agente Comercial → Simulador y Estrategia → Práctica y resultados**. La tanda manual usa el borrador del editor. Para la automática, habilita **Práctica automática** y guarda la hora de Lima. El servidor dispara una tanda por fecha cuando llega la hora y da prioridad al trabajo de WhatsApp pendiente. Si se interrumpe, conserva los casos ya registrados y reintenta los pendientes con su identificador original.

Cada caso usa el motor de WhatsApp con transporte ficticio, sus propios datos y un reloj adelantable para los seguimientos. Los resultados se guardan en el volumen del bot y se replican a Neon cuando está configurado. Compara una propuesta sobre el mismo plan de casos. **Aprobar propuesta** deja constancia de la revisión. **Activar guion aprobado** aplica el cambio a esa instalación. **Recuperar revisión anterior** sigue disponible en Entrenamiento IA.

Las tandas usan perfiles por reglas. Para medir proveedores, configura un máximo de llamadas y tokens y usa **Medición de proveedores con un caso ficticio**. El presupuesto es independiente de las ventas. Un 429 queda registrado y no impide ejecutar las reglas del catálogo. La importación `POST /api/sales-practice/import` espera pares `conversationRef` (identificador anonimizado estable de 64 caracteres hexadecimales) y `scenario` (identificador de un escenario). No pegues historiales, nombres ni números en esta ruta.

Prueba ejecutada: `node --test tests/sales_practice.test.mjs tests/panel_simulation.test.mjs tests/sales_turn.test.mjs tests/sales_outreach.mjs tests/payment_flow.mjs tests/chat_control.test.mjs tests/sales_telemetry.test.mjs`. El planificador requiere un proceso encendido. En Render debe probarse sobre el destino persistente antes de programar la línea activa.

### Almacenamiento persistente y revinculación en Render

1. Conserva la instancia activa hasta validar una copia de los cambios más recientes. El plan Free pierde los archivos locales al redesplegar. Prepara un servicio con [disco persistente](https://render.com/docs/disks), luego de aprobar su costo, y confirma el punto de montaje antes de trasladar la línea.
2. Configura el destino con `AULA_PRIME_PERSISTENT_ROOT` en el disco, `AULA_PRIME_PANEL_PASSWORD` en las variables privadas y `AULA_PRIME_WA_AUTOSTART=false`. Deja deshabilitados el grupo de diciembre y el piloto de Mapas. El directorio debe existir. El panel solicita el usuario `aulaprime` y la contraseña configurada, también para mostrar el QR. Configura por separado la clave del asesor de pagos.
3. Restaura el respaldo parcial en una carpeta nueva dentro del disco. Desde la cuenta que puede descifrarlo, envía el JSON por un canal seguro a la entrada estándar de `node scripts/restore-render-backup.mjs /var/data/aula-prime`. El importador coteja conteos y hashes, y exige que el directorio de destino exista y esté vacío de datos del bot. Este formato restaura conversaciones, pedidos, comprobantes y adjuntos exportados. Las credenciales de Baileys se restauran por separado con una copia íntegra autorizada, cuando exista. Mantén secretos y copias fuera de Git.
4. Arranca el panel con `AULA_PRIME_PERSISTENT_ROOT=/var/data/aula-prime` e inspecciona los conteos y el pedido pagado. Reinicia el destino de prueba y repite la verificación antes del corte. Revisa el guion y los ajustes activos del destino y pausa su agente comercial antes de iniciar sesión. Durante la ventana acordada debe atender un solo agente. Si se necesita un QR nuevo, con el bot anterior fuera de atención y el destino validado, abre **Configuración → WhatsApp → Reconectar**. En ese momento usa el teléfono de la línea y abre **WhatsApp Business → Dispositivos vinculados → Vincular un dispositivo** para escanear el QR que muestra el panel protegido.
5. Confirma en el destino el estado **Conectado**, comprueba otra vez tras reiniciar, y solo entonces habilita la atención automática y pide «quiero muestra» desde el número de prueba. El grupo de diciembre y el piloto de Mapas siguen apagados.

El número, los importes y el recurso del QR se resuelven con `data/catalogo.json`. Tras cotejar el destinatario real del QR con la cuenta de Aula Prime, define `AULA_PRIME_YAPE_QR_VERIFIED_NUMBER` con el número del catálogo. El texto de pago se envía antes del adjunto y conserva el número cuando el adjunto falla.

Para conciliar pagos en un entorno hospedado, configura `AULA_PRIME_PAYMENT_OPERATOR_TOKEN` y, si corresponde, `AULA_PRIME_PAYMENT_OPERATOR_NAME` y `AULA_PRIME_PAYMENT_QUEUE_OWNER`. El operador registra o coteja el abono en la cuenta receptora antes de confirmar. El OCR extrae los datos del comprobante. La entrega inicial reutiliza su ID de proveedor en los reintentos y la cola de pagos muestra alertas de comprobantes pendientes desde los 10 minutos.

El grupo de diciembre requiere que el instructor confirme las fechas y el enlace antes de activar `AULA_PRIME_GROUP_ENABLED`. Con `AULA_PRIME_GROUP_JID` configurado, un alta del proveedor del grupo correcto confirma la inscripción de un invitado identificado. La apertura del enlace deja el alta como desconocida. El piloto de Mapas necesita una selección expresa mediante `AULA_PRIME_PROSPECT_MAPAS_JIDS`.

Para llamadas, abre el atajo `/llamada` del panel. Si pregunta por el material, explica que el PDF y las tarjetas cuestan S/10 y ofrece las cinco páginas y las tres vistas por WhatsApp. Si llama para pagar, da el número oficial y pide permiso para enviar el QR. Si ya pagó, consulta el estado real y deriva al asesor cuando siga pendiente.
