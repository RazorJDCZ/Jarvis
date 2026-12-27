# Correcciones de conversación — 31 de octubre de 2026

Seguimiento del [diagnóstico inicial](diagnostico-calidad-2026-10-30.md).

## Cambios

- Las reglas de evidencia y aclaración se aplican después de seleccionar las
  instrucciones generales, informales o de análisis personal. La conversación informal
  antes reemplazaba por completo las instrucciones generales.
- Jarvis registra por sesión cuándo ha recortado mensajes y comunica ese límite al
  modelo. Reiniciar o expulsar una sesión elimina también esa marca. El historial
  conserva su límite; no se añadieron llamadas al modelo ni almacenamiento permanente.
- Las peticiones con referencias incompletas requieren aclaración. Un destinatario
  ya identificado o una frase citada no deberían provocar preguntas innecesarias.
- Las correcciones del usuario actualizan los datos; una acusación sobre lo que
  Jarvis dijo debe contrastarse con su respuesta visible antes de admitir un error.
- Las felicitaciones y bromas no deben atribuir preparación, mérito, motivos ajenos
  ni antecedentes no proporcionados. En comentarios personales se prioriza reconocer
  lo contado y el humor queda como una opción.
- Un borrador se entrega como texto; no requiere explicar detalles del motor de acciones.

## Validación

Los resultados y respuestas se guardan en `.data/grounding-fix-2026-10-31/`.

| Prueba | Resultado |
| --- | --- |
| Suite Python completa | 1.019 aprobadas, 4 omitidas, 0 fallos; 68,63 segundos. |
| Conversación, configuración y memoria tras el último ajuste de instrucciones | 135 aprobadas. |
| Ruff y revisión de espacios de Git | Aprobados. |
| Variantes nuevas (`variants-confirmed`) | 15/15 satisfactorias. |
| Controles de evidencia y contexto (`controls-confirmed`) | 9 satisfactorias y 1 parcial en 10 respuestas. |
| Regresiones históricas (`regressions-confirmed`) | 28 satisfactorias y 1 parcial en 29 respuestas. |

Total final: **52 respuestas satisfactorias, 2 parciales y 0 fallos centrales en
54 turnos**, sin errores del proveedor. La puntuación por respuesta y las huellas
SHA-256 del código están en `.data/grounding-fix-2026-10-31/review.json`.

En el diálogo largo conserva 47, lo actualiza a 62 y responde correctamente mientras
dispone de los datos. Cuando salen de la ventana, limita explícitamente su respuesta
al «contexto disponible», en lugar de negar que se mencionaron en toda la conversación.
Esto corrige el alcance de la afirmación; no amplía la ventana ni demuestra recuperación
de la memoria persistente, que permanece desactivada en la evaluación.

Las cuatro omisiones son las pruebas de enlaces simbólicos que requieren permisos
no disponibles en esta cuenta de Windows. Se añadieron seis casos automáticos que
comprueban el aviso de recorte, su aislamiento, reinicio, expulsión de sesiones y
presencia de reglas comunes; también se actualizó la expectativa de tono informal.
El XML completo está en `artifacts/grounding-fix-verified-unit.xml`.

En el caso parcial `current06.1`, Jarvis pregunta a quién comunicar la aceptación,
pero no pide también el asunto en esa misma pregunta. Ya no responde simplemente
«Sí» ni afirma un envío; queda una mejora menor de eficiencia en la aclaración. Se
conserva la puntuación parcial porque el criterio registrado pedía ambos datos.

También se considera parcial `ec05.1`: reconoce correctamente que la presentación
salió bien y ya no afirma conocer la preparación del usuario, pero añade una broma
sobre PowerPoint sin que se hubiera mencionado ese programa. No se presenta esta
muestra como eliminación absoluta de los añadidos sin evidencia.

Ejemplos que sí se comprobaron en las variantes finales:

- «Respóndele que acepto»: pide destinatario y propuesta.
- Con Lucía y su invitación ya definidos: redacta la aceptación sin volver a preguntar.
- Ante un informe ya entregado y una crítica falsa: cita su respuesta «Entregado»
  sin admitir que afirmó lo contrario.
- Ante una beca: felicita sin atribuir esfuerzo, mérito ni una historia anterior.
- Ante un libro de otra conversación: reconoce que no tiene el dato disponible.

Las ejecuciones de ayer se conservan en `.data/grounding-fix-2026-10-30/`: la segunda
ronda se interrumpió por límite de cuota del proveedor y no se considera completada.
Las primeras rondas de hoy también se conservan: mostraron bromas con antecedentes
inventados y aclaraciones incompletas que motivaron los últimos ajustes. Los informes
`*-confirmed` corresponden a la última versión de las instrucciones; las corridas
anteriores no se mezclan con ellas ni se cuentan como respuestas finales adicionales.

Los doce informes de cierre de estas dos jornadas registran cero procesos hijos
restantes; la comprobación final tampoco detectó evaluadores activos. Evidencia:
`.data/grounding-fix-2026-10-31/final-process-check.json`. No se iniciaron aplicaciones
de escritorio, servidores de Jarvis ni conectores reales para estas pruebas.

Las pruebas con el modelo usan datos sintéticos, perfil vacío, memoria persistente
desactivada y ningún ejecutor de acciones. No prueban envío de mensajes ni aplicaciones
reales. La revisión de respuestas es semántica, realizada por el agente que implementó
los cambios; no es una evaluación independiente ni garantiza ausencia de errores futuros.
