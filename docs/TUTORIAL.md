# Tutorial de instalación de Jarvis y Appa

La ruta mínima es **Jarvis en el navegador → Appa → tus cuentas → acceso móvil**. Puedes detenerte al final de cualquier paso y seguir usando los componentes ya instalados.

## 1. Prepara Windows

| Para qué | Requisitos |
| --- | --- |
| Jarvis web | Windows, Git, Python **3.12** con el lanzador `py` y un navegador actual. |
| Voz | Micrófono, permiso en Windows y en el navegador, e internet para descargar los modelos durante la instalación. |
| Codex | CLI de Codex disponible en `PATH` y sesión iniciada con tu cuenta de ChatGPT. |
| Appa y escritorios nativos | Node.js LTS, Rust con cadena MSVC, Microsoft C++ Build Tools y WebView2. |
| Celular | Tailscale en ambos dispositivos. Para compilar el APK, también Android SDK y JDK. |

[Python para Windows](https://www.python.org/downloads/windows/) · [Requisitos de Tauri](https://v2.tauri.app/start/prerequisites/) · [Codex CLI](https://developers.openai.com/codex/cli/)

```powershell
git clone https://github.com/RazorJDCZ/Jarvis.git
Set-Location Jarvis
py -3.12 --version
.\setup.cmd
```

`setup.cmd` instala las dependencias dentro de `.venv`, crea `.env` a partir de la plantilla si falta y prepara Whisper, Kokoro y Piper. Deja espacio para varios cientos de MB de modelos y dependencias. Para preparar una instalación de texto sin descargar modelos de voz, ejecuta el script de PowerShell con `-SkipVoice`.

## 2. Inicia Jarvis y conecta tu cuenta de OpenAI

```powershell
codex --version
codex login
codex login status
.\start.cmd
```

Completa el inicio de sesión en el navegador con **tu propia cuenta de ChatGPT**. Abre [Jarvis](http://127.0.0.1:8765/) y prueba «¿Qué aplicaciones tengo abiertas?». Después prueba el micrófono y una pregunta de conversación. La primera transcripción puede tardar mientras carga Whisper.

Los nombres de modelo se configuran en `JARVIS_CODEX_MODEL`, `JARVIS_CODEX_DEEP_MODEL` y `JARVIS_CODEX_PRO_MODEL` dentro de `.env`. La disponibilidad puede variar. Usa modelos a los que tenga acceso tu cuenta. Para probar solo comandos locales, usa `JARVIS_BRAIN_MODE=fallback`. [Guía de Codex en Jarvis](codex-integration.md) · [Inicio de sesión de Codex](https://developers.openai.com/codex/auth/)

Para habilitar los encargos Pro de programación, crea una raíz de trabajo con nombre `verano_2026` en la unidad que prefieras, por ejemplo `C:\Proyectos\verano_2026`. Pon un proyecto en una subcarpeta de esa raíz y configura `JARVIS_WORKSPACE_ROOTS` con la ruta completa de `verano_2026`. La interfaz actual busca ese nombre de raíz. Mantén los proyectos de Pro fuera del clon de Jarvis.

Si quieres la ventana nativa de Jarvis, vuelve a la raíz y ejecuta `.\scripts\build_desktop_app.ps1`. El script compila `Jarvis.exe` y lo deja en el Escritorio. El ejecutable carga el servicio del mismo proyecto, así que conserva esa carpeta. La X ofrece cerrar la interfaz dejando el servicio activo, salir por completo o cancelar. [Escritorio](desktop-app.md)

## 3. Compila Appa y comprueba el puente

Desde la raíz del clon de Jarvis:

```powershell
Push-Location appa
npm.cmd ci
npm.cmd run check:all
npm.cmd run tauri:build
Pop-Location
```

Los paquetes de Windows se generan en `appa\src-tauri\target\release\bundle\`. Si quieres probar sin instalador, ejecuta `appa\src-tauri\target\release\appa.exe`. También puedes abrir Appa en desarrollo con `npm.cmd run tauri:dev` desde su carpeta.

1. Abre Appa y Jarvis bajo el **mismo usuario de Windows**.
2. Appa genera un puente autenticado en loopback. Jarvis lo detecta a través de `%LOCALAPPDATA%\Appa\jarvis-bridge.json`.
3. Crea una tarea de prueba en Appa. En Jarvis, abre **Mi día → Resumen → Bandeja → Tareas** y comprueba que aparezca. Puedes hacer la comprobación inversa creando una tarea desde Jarvis y revisando Appa.
4. Si instalaste Appa en otra ubicación y quieres que Jarvis pueda abrirla, apunta `JARVIS_APPA_EXECUTABLE` en `.env` a la ruta absoluta de tu ejecutable y reinicia Jarvis.

Appa guarda sus tareas y proyectos en `%LOCALAPPDATA%\Appa\appa.db`. Jarvis consulta esos datos por el puente. Appa usa las vistas de Jarvis para correo y gastos. La base y el descriptor del puente se crean en cada PC. [Appa](../appa/README.md) · [Guía del puente](../appa/docs/arquitectura/INTEGRACION_JARVIS.md)

## 4. Conecta tus servicios opcionales

### Gmail y Google Calendar

1. Entra a [Google Cloud Console](https://console.cloud.google.com/) con tu cuenta y crea tu propio proyecto.
2. Habilita **Gmail API** y **Google Calendar API** según lo que usarás. Configura la pantalla de consentimiento OAuth. Si la dejas en modo de pruebas, agrega tus cuentas en la lista de usuarios de prueba.
3. Crea un **ID de cliente OAuth de tipo Aplicación de escritorio** y descarga el JSON. En la PC, abre [Correos de Jarvis](http://127.0.0.1:8765/mail), expande **Configurar la conexión por primera vez**, importa tu JSON y guarda la configuración.
4. Pulsa **Conectar Gmail** y concede los permisos que quieras usar. Para Calendar, abre **Mi día → Conexiones → Google Calendar** y concede su autorización por separado.
5. Comprueba que aparezcan tus correos o que puedas consultar la agenda. Si autorizas Gmail, Jarvis sincroniza Principal en tandas y conserva los avisos bancarios admitidos para Gastos. Las respuestas requieren autorización explícita en Jarvis.

Los permisos de proyectos de prueba pueden vencer. Si ocurre, abre el panel y vuelve a conectar la cuenta. Si usas Microsoft 365, la conexión es opcional y depende de los permisos de tu organización. [Detalles de correo](mail-integration.md) · [OAuth de Google para escritorio](https://developers.google.com/identity/protocols/oauth2/native-app)

### Spotify

1. Entra al [panel de Spotify for Developers](https://developer.spotify.com/dashboard) con tu cuenta **Premium** y registra tu propia app para Web API.
2. Registra `http://127.0.0.1:8765/api/spotify/callback` como **Redirect URI**. Usa el puerto de tu servicio si lo cambiaste.
3. Copia el **Client ID** a tu `.env` como `JARVIS_SPOTIFY_CLIENT_ID=TU_CLIENT_ID` y reinicia Jarvis. La conexión usa PKCE.
4. En la PC, abre **Mi día → Conexiones → Spotify**, pulsa **Conectar Spotify** y autoriza los permisos. Abre Spotify en el equipo donde quieres escuchar. Si el dispositivo no aparece, inicia una reproducción breve en él para que Spotify Connect lo detecte.
5. Prueba «Reproduce salsa», «Ponga una canción de Juan Luis Guerra», «Reproduce Vivir mi vida de Marc Anthony» o «Pon mi playlist Para manejar en el Pixel 8». Desde el celular, confirma la acción cuando Jarvis te lo pida.

[Registro de aplicaciones](https://developer.spotify.com/personal/documentation/web-api/concepts/apps) · [Control de reproducción](https://developer.spotify.com/personal/documentation/web-api/tutorials/control-playback)

### ElevenLabs

1. Crea una clave en **tu propia cuenta de ElevenLabs** con permiso para convertir texto a voz. Elige una voz a la que tu cuenta tenga acceso y copia su ID.
2. Coloca ambos valores en el `.env` local de Jarvis mediante `JARVIS_ELEVENLABS_API_KEY` y `JARVIS_ELEVENLABS_VOICE_ID`. Reinicia Jarvis y prueba una respuesta corta con la voz activada.
3. Para ver los créditos de la cuenta en **Mi día → Consumo**, la clave también debe poder leer la suscripción. Una clave de solo síntesis permite usar la voz y ver los caracteres enviados por Jarvis.

La síntesis en línea puede gastar créditos. Jarvis reutiliza en memoria los audios recientes de frases idénticas y conserva Kokoro o Piper como respaldo. Deja las dos variables vacías para usar la voz local. [Documentación de ElevenLabs](https://elevenlabs.io/docs/api-reference/user/subscription/get)

## 5. Empareja el celular

1. Instala Tailscale en Windows y en el celular. Conecta ambos dispositivos a tu **propia red privada**.
2. Detén Jarvis y ejecuta `.\scripts\setup_remote_access.cmd` en Windows. El script configura HTTPS privado con Tailscale Serve. Inicia Jarvis de nuevo.
3. En la interfaz de la PC, abre **Acceso móvil** y genera un código. Abre la URL privada en el celular, introduce el código y crea o selecciona la passkey.
4. Usa la web como app desde el navegador, o sigue la [guía Android](android-app.md) para compilar el APK, registrar el certificado de firma y habilitar el micrófono. Una vez instalada, la app se conecta por Tailscale y funciona sin cable USB.

El servicio de Windows y Tailscale deben estar activos. [Acceso móvil y solución de problemas](mobile-access.md)

## 6. Verifica la instalación

| Comprueba | Señal de que funciona |
| --- | --- |
| Jarvis local | Abre la interfaz y responde una consulta de ventanas o volumen. |
| Codex | `codex login status` muestra una sesión y Jarvis responde una pregunta de conversación. |
| Appa | Una tarea creada en Appa aparece en Jarvis y una tarea nueva llega a Appa. |
| Gmail y Calendar | La sincronización avanza y un evento de prueba aparece en la agenda. |
| Spotify | Empieza la canción o playlist en el dispositivo seleccionado. |
| Consumo | En la pantalla principal de Jarvis aparece el porcentaje usado de las cuotas disponibles. **Mi día → Consumo** muestra el desglose. Appa muestra la cuota restante de Codex cuando Jarvis está activo. |
| Celular | La passkey desbloquea el acceso y una acción que cambia el estado pide confirmación. |

Conserva tus datos locales y respaldos fuera de Git. Nunca publiques `.env`, `.data`, el JSON de OAuth de Google, claves de firma Android ni los archivos locales de Appa. Si actualizas una instalación previa, detén Jarvis, respalda los datos y actualiza el código. Vuelve a ejecutar `setup.cmd` si cambiaron las dependencias. Compila de nuevo Appa para incorporar cambios en su dashboard y reabre Jarvis en el celular para cargar cambios de la interfaz web. Los respaldos de Jarvis y Appa se gestionan por separado. [Recuperación de Jarvis](personal-organizer.md#arranque-respaldo-y-restauración)
