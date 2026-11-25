# WhatsApp AI Bot (Gratis, Open Source y Local)

Bot de WhatsApp instalado localmente en tu computador con **interfaz tipo WhatsApp Web**, conexión mediante **código QR** e inteligencia artificial conectada a tu propia **clave API de OpenAI** y la **información de tu negocio**.

## Características principales

- **100% gratis y open source:** Construido con Node.js, [Baileys](https://github.com/WhiskeySockets/Baileys) (protocolo abierto de WhatsApp Web), Express, Socket.IO y el SDK oficial de OpenAI.
- **Pantalla estilo WhatsApp Web:** Ve tus chats en tiempo real, envía mensajes manuales desde el computador y distingue fácilmente qué mensajes envió el **Bot IA** vs. tú.
- **Conexión por código QR:** Escanea el QR desde *WhatsApp → Dispositivos vinculados* y tu sesión queda guardada localmente en `auth_info_baileys/`.
- **OpenAI + Información de tu negocio:** Conecta tu API Key (`sk-...`), elige el modelo (`gpt-4o-mini`, `gpt-4.1-mini`, `gpt-4o`, etc.), pega los datos de tu negocio o carga un archivo `.txt`/`.md`, y prueba la conexión con un clic.
- **Control inteligente:**
  - Interruptor global para encender o pausar el bot en cualquier momento.
  - Control individual por chat (*Bot IA activo* / *Modo manual*).
  - Pausa automática en un chat cuando tú respondes manualmente desde tu teléfono (para que el bot no te interrumpa).
  - Por seguridad, no responde en grupos a menos que lo actives explícitamente.
- **Simulador integrado (Probar Bot):** Chatea con tu bot en un entorno de prueba local antes de atender clientes reales.

## Cómo iniciarlo

1. Haz doble clic en **`INICIAR_BOT.bat`** (o ejecuta `npm start` dentro de la carpeta `whatsapp-bot`).
2. Se abrirá automáticamente tu navegador en: **http://localhost:3000**

## Pasos rápidos de configuración

1. **Conecta WhatsApp por QR:**
   - En la pantalla principal verás el código QR.
   - En tu teléfono abre **WhatsApp → Dispositivos vinculados → Vincular un dispositivo** y escanea el QR.
2. **Conecta tu clave de OpenAI y los datos de tu negocio:**
   - Haz clic en el ícono de cerebro/ajustes (o en **Configurar OpenAI y Negocio**).
   - Pega tu clave API de OpenAI (la obtienes en https://platform.openai.com/api-keys) y pulsa **Probar conexión**.
   - Completa el **nombre de tu negocio**, horarios, productos, precios, políticas y preguntas frecuentes (o sube un archivo `.txt` / `.md`).
   - Haz clic en **Guardar cambios**.
3. **Prueba tu bot:**
   - Entra a la pestaña **🧪 Probar Bot** en el menú izquierdo y haz preguntas como si fueras un cliente.

## Dónde se guardan tus datos

Todo permanece en tu computador (el servidor solo escucha en `127.0.0.1:3000`):
- `data/config.json` — Tu clave de OpenAI, modelo e información del negocio.
- `data/chats.json` — Historial local de chats y estado de pausa por conversación.
- `auth_info_baileys/` — Credenciales locales de tu sesión vinculada de WhatsApp.
