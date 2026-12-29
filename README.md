# Jarvis + Appa

**Jarvis convierte voz y texto en acciones en tu PC. Appa reúne tus tareas, proyectos y calendario en una aplicación de escritorio.** Funcionan juntos en Windows. Puedes usar Jarvis desde el navegador, en su ventana de escritorio o desde Android a través de tu red privada.

[Instalar el ecosistema](docs/TUTORIAL.md) · [Comandos para empezar](#comandos-para-empezar) · [Seguridad y privacidad](#seguridad-y-privacidad) · [AI Log](docs/AI-LOG.md)

## Cómo se conectan

```mermaid
flowchart LR
    PC["PC · navegador o Jarvis Desktop"] --> J["Jarvis · servicio local"]
    MOV["Celular · PWA o Android"] --> T["Tailscale Serve + passkey"]
    T --> J
    J --> V["Voz local · Whisper y Kokoro"]
    J -.-> E["ElevenLabs · voz opcional"]
    J --> M["Motor de acciones · Windows"]
    J --> C["Codex · cuenta de ChatGPT"]
    J <--> A["Appa · puente local autenticado"]
    A --> P[("Tareas, proyectos y agenda")]
    J --> I["Gmail · Calendar · Spotify"]
    J --> D[("Memoria, correo y gastos locales")]
```

| Componente | Para qué sirve | Dónde vive |
| --- | --- | --- |
| **Jarvis** | Conversación, acciones en Windows, voz, notificaciones y «Mi día». | `src/jarvis/` |
| **Appa** | Tareas, proyectos, calendario mensual, sesiones de enfoque y módulos personales. | `appa/` |
| **Jarvis Desktop** | Abre Jarvis desde Windows y puede mantener el servicio activo en segundo plano. | `desktop/` |
| **Jarvis Mobile** | Cliente Android con conversación, pulsar para hablar, modo ambiental y desbloqueo con passkey. | `mobile/android/` |

## Instala Jarvis

En Windows, instala Git y Python 3.12 con el lanzador `py`. Abre PowerShell y ejecuta:

```powershell
git clone https://github.com/RazorJDCZ/Jarvis.git
Set-Location Jarvis
.\setup.cmd
.\start.cmd
```

Abre [Jarvis local](http://127.0.0.1:8765/). La instalación descarga los modelos de voz dentro del proyecto. Para conversar con Codex, instala su CLI e inicia sesión con tu propia cuenta de ChatGPT. El [tutorial](docs/TUTORIAL.md) incluye cómo compilar Appa, preparar las aplicaciones de escritorio y Android y conectar cada servicio.

### Cada instalación usa sus propias cuentas

| Servicio | Qué configuras tú |
| --- | --- |
| **OpenAI Codex** | Instala la CLI y ejecuta `codex login` con tu cuenta de ChatGPT. Los modelos y la cuota dependen de tu cuenta. |
| **Gmail y Google Calendar** | Crea un proyecto propio en Google Cloud, activa las API y crea un cliente OAuth de escritorio. Autoriza cada cuenta desde Jarvis. |
| **Spotify** | Registra tu propia app en Spotify for Developers, configura tu Client ID y autoriza tu cuenta Premium. |
| **ElevenLabs** | Si prefieres la voz en línea, configura tu propia clave de síntesis y un ID de voz. La instalación incluye voz local. |
| **Tailscale** | Conecta tu PC y tu teléfono a tu propia red privada. Empareja el teléfono con una passkey. |

Las integraciones son opcionales y el repositorio se distribuye como código fuente. El arranque local, Appa y las pruebas con datos sintéticos pueden verificarse por separado. Para probar Jarvis sin iniciar sesión en Codex, configura `JARVIS_BRAIN_MODE=fallback` en tu `.env`. Ese modo conserva los comandos deterministas y limita la conversación.

## Comandos para empezar

| Prueba | Qué puedes pedir |
| --- | --- |
| **Voz** | Mantén pulsado el micrófono, di tu frase y suelta. En modo ambiental, usa «Jarvis» para iniciar y sigue hablando dentro de la ventana de conversación. |
| **Agenda** | «¿Qué no más tengo mañana?», «Anota esta idea» o «Recuérdame pagar el internet el viernes». |
| **Correo** | «Busca los correos sobre la beca» o «Prepara una respuesta a este correo». Gmail sincroniza Principal y conserva avisos bancarios reconocidos para Gastos. |
| **Windows** | «Dame abriendo Rocket League», «¿Qué aplicaciones tengo abiertas?» o «Busca mis archivos de física». |
| **Spotify** | «Ponme una salsa», «Ponga una canción de Juan Luis Guerra», «Reproduce Vivir mi vida de Marc Anthony» o «Pon mi playlist Para manejar en el Pixel 8». El destino debe estar disponible en Spotify Connect. |
| **Modo Pro** | Selecciona una carpeta de trabajo y describe el encargo por chat o voz. Revisa la propuesta antes de autorizarla. |

## Consulta el consumo

La pantalla principal de Jarvis muestra la **cuota usada** de los servicios que la informan. Toca la franja debajo de los controles de voz para abrir **Mi día → Consumo**, con el saldo disponible y la actividad diaria de las integraciones. El dashboard de Appa muestra la **cuota restante de Codex** y cuándo se renueva cada ventana. [Cómo interpretar cada métrica](docs/personal-organizer.md#consumo-de-servicios)

## Seguridad y privacidad

- El servicio escucha en `127.0.0.1`. El celular usa **Tailscale Serve privado y passkey**. Las acciones remotas que cambian el estado, como abrir un juego o iniciar Spotify, piden confirmación.
- Whisper transcribe en Windows y la síntesis usa Kokoro o Piper de forma predeterminada. Si activas ElevenLabs, Jarvis le envía el texto que pronuncia. Las peticiones que requieren Codex pueden enviar a OpenAI texto, fragmentos de correo o capturas seleccionadas para ese turno. [Flujo de datos de Codex](docs/codex-integration.md#datos-y-privacidad)
- Jarvis valida las acciones con un catálogo local. Un encargo Pro de programación requiere una carpeta elegida y confirmación. La búsqueda de archivos es de lectura.
- Las bases, los tokens, el perfil y los respaldos se guardan fuera del historial de Git. Los tokens de Google y Spotify se protegen con Windows DPAPI. Los archivos locales pueden incluir información privada.

## Documentación y pruebas

| Tema | Guía |
| --- | --- |
| Instalación de Jarvis y Appa desde cero | [Tutorial](docs/TUTORIAL.md) |
| Correo, calendario, notificaciones y gastos | [Correo](docs/mail-integration.md) · [Organizador personal](docs/personal-organizer.md) |
| Habilidades, permisos y arquitectura | [Motor de acciones](docs/action-engine.md) · [Capacidades](docs/capabilities.md) · [Integración con Codex](docs/codex-integration.md) |
| Windows y celular | [Escritorio](docs/desktop-app.md) · [Acceso móvil](docs/mobile-access.md) · [Android](docs/android-app.md) |
| Construcción y puente de Appa | [Appa](appa/README.md) · [Contrato del puente](appa/docs/arquitectura/INTEGRACION_JARVIS.md) |
| Calidad y colaboración | [Evaluación](docs/quality-evaluation.md) · [AI Log](docs/AI-LOG.md) |

```powershell
.\.venv\Scripts\python.exe -m pytest
Push-Location appa
npm.cmd ci
npm.cmd run check:all
Pop-Location
```

La suite principal de Jarvis usa proveedores simulados, bases temporales y bloquea el lanzamiento de aplicaciones reales. Los scripts de evaluación en vivo se ejecutan aparte y pueden consumir cuota de tu cuenta.
