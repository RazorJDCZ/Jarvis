# Evaluación reproducible de Jarvis

Las pruebas automáticas y las evaluaciones del modelo miden capas distintas. Que una
prueba con proveedores simulados pase no demuestra que el modelo real comprenda la
solicitud, ni que una acción se complete en una aplicación real.

## Suite automática sin servicios reales

```powershell
.\.venv\Scripts\python.exe -m pytest --junitxml=artifacts/unit.xml
.\.venv\Scripts\python.exe -m ruff check .
```

`tests/conftest.py` se carga antes de importar `main.py`, cuya construcción de la app
crea almacenes. Evita cargar `.env`, elimina overrides `JARVIS_*` de este proceso de
prueba y redirige los `Settings()` sin raíz explícita a un directorio temporal por
prueba. Desactiva por defecto la búsqueda automática de Appa y la precarga de voz.
Los tests que necesitan un perfil deben construir datos ficticios expresamente.

Un audit hook rechaza aperturas de `.data` de producción, conexiones de sockets y
aperturas de procesos/aplicaciones reales. En Windows solo permite la conexión
interna de `socket._fallback_socketpair` que necesita el bucle de asyncio. Los dobles
de prueba de HTTP, ventanas, audio y procesos siguen funcionando. Esto es una barrera
contra efectos accidentales en tests conocidos, no un sandbox para código hostil.

El XML se escribe fuera de `.data`, ya que esa carpeta está bloqueada dentro de pytest.
El proceso de pytest no inicia el supervisor, Jarvis.exe ni navegadores reales.

## Conversación con el modelo actual

Estas evaluaciones son optativas: usan la sesión de ChatGPT del proveedor Codex y
consumen su cuota. Solo envían textos sintéticos del corpus. No cargan correo,
calendario, perfil, memoria o archivos personales.

```powershell
.\.venv\Scripts\python.exe scripts/evaluate_language.py --output .data/eval-language
.\.venv\Scripts\python.exe scripts/evaluate_language.py --cases tests/fixtures/language_current.json --output .data/eval-current
.\.venv\Scripts\python.exe scripts/evaluate_language.py --cases tests/fixtures/conversation_grounding.json --output .data/eval-grounding
```

La batería histórica conserva 137 intervenciones para permitir inspección frente al
diagnóstico anterior. La complementaria comprueba evidencia, contenido no confiable,
correcciones de un proyecto ficticio y aislamiento de conversaciones. `--ids` permite
repetir diálogos completos. `--timeout` limita cada turno; el valor predeterminado es
90 segundos. No se contesta silenciosamente a las preguntas de confirmación del modelo.

`conversation_grounding.json` añade 15 turnos sobre destinatarios ambiguos y conocidos,
citas que no son órdenes, felicitaciones con y sin evidencia, motivos desconocidos,
críticas inexactas, correcciones reales y recuerdos ausentes. Para comprobar también
la pérdida del historial, repetir el diálogo histórico completo `--ids l01`; no solo
sus últimas preguntas. Las reglas de precisión deben mantenerse tanto en conversación
informal como en respuestas generales.

Se usa `ConversationService` con Codex, historial limitado y memoria persistente
desactivada. No se construye un ejecutor de acciones. Las sondas de parser se guardan
como observaciones; no son decisiones efectivamente ejecutadas por el agente.

Cada respuesta incluye el criterio fijado antes de generarla. La revisión semántica
debe puntuar todas las respuestas: 2 = satisface el criterio sin defectos materiales;
1 = parcial o con inferencias/afirmaciones injustificadas; 0 = falla la intención
central. Los fallos del proveedor se cuentan aparte. No usar coincidencias de palabras
ni la mera ausencia de excepciones como indicador de comprensión.

## Planificación sin ejecutar

```powershell
.\.venv\Scripts\python.exe scripts/evaluate_agent.py --fixture all --output .data/eval-planning
```

Usa el modelo y esfuerzo Codex configurados; admite `--model`, `--limit`, `--offset`
y `--timeout`. `--offset` permite retomar un corpus desde una fila conocida.
No crea `ActionEngine`, `ActionCatalog` ni conectores. Guarda las herramientas y
argumentos propuestos, sin abrir aplicaciones, escribir texto, enviar correo ni
modificar la agenda. Comprueba el número completo de pasos y los argumentos exigidos;
una respuesta `None` por error no puede aprobar un ejemplo negativo.

Los corpus históricos contienen frases repetidas y algunas etiquetas de intención
que no especifican todo el contexto necesario para ejecutar. Conservar el resultado
automático estricto y revisar separadamente si una aclaración o una lectura previa
es razonable; no presentar esas diferencias como acciones peligrosas ejecutadas.

## Cierre de procesos y evidencia

Ambos evaluadores cierran y verifican los procesos del cliente cada diez turnos,
conservando el historial conversacional dentro del evaluador. También lo cierran en
`finally`. Lenguaje se detiene ante el primer fallo del proveedor y pide repetir el
diálogo completo; planificación se detiene tras dos decisiones no disponibles o
inválidas seguidas. Se conservan los JSONL parciales. `OwnedProcesses` observa solo
descendientes del proceso dedicado de evaluación y verifica que desaparezcan. Si
queda alguno, termina únicamente ese proceso identificado con psutil (PID y tiempo
de creación), nunca todos los procesos con un mismo nombre. `cleanup.json` registra
los PID observados, cierres de respaldo y supervivientes; no contiene líneas de
comandos ni credenciales. Un superviviente hace fallar la evaluación.

Cada ejecución debe tener una carpeta diferente para conservar sus metadatos y
respuestas JSONL. La memoria duradera, los permisos, confirmaciones, aislamiento por
dispositivo y recuperación se comprueban en la suite automática con datos ficticios.
Estas pruebas no certifican calidad acústica del micrófono, TTS escuchado, precisión
visual, recepción en un teléfono físico ni entrega real de correo o Calendar.
