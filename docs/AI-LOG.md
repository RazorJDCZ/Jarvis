# AI Log

Resumen de la colaboración entre **RazorJDCZ** y **OpenAI Codex** durante el
desarrollo de Jarvis y su integración con Appa.

| Etapa | Decisiones del autor | Aportes de Codex |
| --- | --- | --- |
| Voz e interfaz | Definió la identidad visual, el tono juguetón y la experiencia de PC y celular. Probó el ritmo de voz y el micrófono en un Pixel 8. | Implementó síntesis local, ajuste de pausas, conversación ambiental y pulsar para hablar. Adaptó la interfaz para pantallas verticales. |
| Motor de acciones | Eligió usar su cuenta de ChatGPT para razonar y pidió controles distintos para PC y celular. | Integró Codex App Server, amplió el catálogo de acciones y añadió pruebas con peticiones en español ecuatoriano, tareas combinadas y confirmaciones. |
| Mi día y Appa | Priorizó calendario, pendientes, notificaciones y una vista de gastos basada en avisos bancarios. | Implementó el puente local, la agenda compartida, el panel de correo, el registro de gastos y pruebas de sincronización e idempotencia. |
| Modo Pro y recuperación | Pidió poder delegar encargos y elegir la carpeta de trabajo. Solicitó pruebas y respaldos antes de cambios delicados. | Implementó la selección de proyecto, los controles de aprobación y detención, los respaldos verificables y las pruebas de regresión. |
| Gmail y Spotify | Eligió sincronizar Principal con una excepción bancaria para Gastos. Autorizó Spotify y definió los comandos de reproducción. | Implementó el filtro y la limpieza local, comprobó la conservación de avisos bancarios y verificó la reproducción real en Windows con Spotify Connect. |
| Documentación y respaldo | Pidió que cada instalación use cuentas propias y que el repositorio pueda servir de guía a otras personas. | Organizó el README y el tutorial, revisó el contenido publicable y verificó el historial remoto. |
| Voz opcional y órdenes de música | Eligió probar una voz en línea y detectó que los comandos hablados para pedir canciones por artista se interpretaban mal. | Integró ElevenLabs con caché de audio y respaldo local. Mejoró la selección de Spotify y validó los argumentos obligatorios del motor de acciones. |
| Consumo en Jarvis y Appa | Pidió ver la cuota de los servicios y trasladar el desglose a «Mi día» para conservar la pantalla principal en una sola escena. | Implementó contadores locales, lecturas de cuota, la franja compacta de Jarvis y la tarjeta de Codex en Appa. Verificó el diseño en escritorio y en vertical, el refresco y la protección por passkey. |

Las decisiones de producto, las pruebas de uso cotidiano y la autorización de
cuentas corresponden al autor. Codex asistió con investigación, implementación,
diagnóstico, pruebas y redacción. Este resumen registra los aportes al proyecto
sin incluir conversaciones privadas, credenciales ni contenido de cuentas.
