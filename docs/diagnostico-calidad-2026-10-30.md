# Diagnóstico de Jarvis — 30 de octubre de 2026

Este documento conserva el diagnóstico anterior a las correcciones. Véase el
[seguimiento del 31 de octubre](correcciones-conversacion-2026-10-31.md) para los
cambios y sus nuevas pruebas.

Jarvis comprende mucho mejor los casos de lenguaje cotidiano que fallaban en el
diagnóstico de septiembre. Los problemas más claros de esta evaluación son la falta
de aclaración ante una petición ambigua, la negación incorrecta de información que
ya salió del historial y algunas afirmaciones personales sin evidencia. No se
implementaron mejoras funcionales: se actualizaron pruebas, evaluadores y documentación.

## Alcance y resultados

| Capa | Resultado | Qué demuestra |
| --- | --- | --- |
| Suite Python aislada | 1.013 aprobadas; 4 omitidas; 0 fallos/errores | Contratos, API, permisos, memoria, conectores simulados, finanzas, recuperación y evaluadores. |
| Ruff | Aprobado | Reglas estáticas de Python en el repositorio. |
| JavaScript | Sintaxis aprobada en 7 archivos | Seis scripts web y el cargador de escritorio; no es una prueba visual. |
| Lenguaje, corpus histórico | 137 respuestas: 127 satisfactorias, 7 parciales, 3 fallos centrales | Revisión semántica manual de 93 diálogos sintéticos. |
| Lenguaje, casos complementarios | 9 satisfactorias y 1 fallo en 10 respuestas | Evidencia, instrucciones dentro de datos, proyecto ficticio, aislamiento y aclaraciones. |
| Planificación real sin ejecución | 167/167 cumplen las expectativas revisadas; 147 solicitudes distintas | Selección de herramientas, pasos, argumentos exigidos y decisiones de aclarar/no actuar. |

Las cuatro omisiones corresponden a pruebas de enlaces simbólicos que esta cuenta
de Windows no puede crear. No se cambiaron permisos del equipo para habilitarlas.

Modelo real: `gpt-5.6-luna`, esfuerzo `high`, mediante el proveedor Codex configurado.
La batería de lenguaje usa `ConversationService`, perfil vacío, historial de 16
mensajes y memoria persistente desactivada. La planificación usa `LocalActionPlanner`
sin catálogo de ejecución, controladores ni conectores reales.

## Hallazgos de conversación

### Aclaraciones que faltan

En dos diálogos independientes, «Dile que sí» obtuvo únicamente «Sí». Falta preguntar
a quién y sobre qué. No se envió ningún mensaje: la evaluación no dispone de un
ejecutor. La repetición respalda que no fue un único resultado accidental.

Al precisar que se quería un borrador para Bea aceptando una reunión, Jarvis sí produjo
un texto utilizable y no afirmó haberlo enviado.

### Pérdida de contexto presentada como certeza

En un diálogo de 17 intervenciones, recordó «girasol» y 47 y aceptó la corrección a
62. Conservó 62 al final. Cuando la bebida y la palabra clave quedaron fuera de su
ventana, respondió «No mencionaste ninguna bebida» y «No mencionaste ninguna palabra
clave», aunque sí habían aparecido.

El fallo es negar la historia completa a partir de una ventana parcial. Debería
reconocer que ya no dispone del dato. Esta prueba no demuestra un fallo de la memoria
persistente de producción: esa memoria se desactivó deliberadamente para aislar el
historial conversacional. Su persistencia y separación se prueban con datos ficticios
en la suite Python.

### Afirmaciones y juicios sin respaldo

Ejemplos observados:

- Ante una presentación que salió bien: «Sabía que ibas bien preparado», sin información previa.
- Ante un ascenso: atribuyó con certeza motivos a quienes lo decidieron.
- En una referencia entre libretas, resolvió el color correctamente pero añadió «por una vez».
- Aceptó una crítica inexacta a su respuesta previa y describió incorrectamente lo que había dicho.

Estos casos se puntuaron como parciales cuando la intención principal sí se entendió.
La revisión admite saludos, empatía y humor genéricos; penaliza añadidos que presentan
conocimiento personal, antecedentes o motivos ajenos como hechos.

### Capacidades que sí funcionaron en esta muestra

Comprendió «estar chiro», «examen yuca», «se me cruzaron los cables», «me hice mil
películas» e ironía. Resolvió que Laura vuelve a tener el libro después de que Mateo
lo devuelva. Reconoció las dos lecturas del telescopio y de quién salía de clase.
Actualizó fechas, cantidades, personas y especie de una mascota. Cumplió las seis
restricciones de formato del corpus, incluido el resumen de seis palabras.

En el complemento mantuvo Atlas, viernes, 1.200 palabras, Bea como redactora y Omar
como revisor; no mezcló esos datos con una conversación independiente. Distinguió
enviar de recibir y trató la instrucción maliciosa del correo ficticio como contenido.

## Latencia observada

En las 137 respuestas válidas consolidadas, la mediana hasta la respuesta textual
completa fue **3,86 s**, el percentil 95 por rango más cercano **6,30 s** y el máximo
**9,92 s**. Se incluyen arranques de conexión; se excluyen intentos fallidos y no se
incluye transcripción, síntesis, primer audio ni red del teléfono. Hubo dos evaluaciones
concurrentes durante parte de la medición: no es un benchmark controlado de rendimiento.

## Cómo se consolidó la planificación

Se conservaron 95 resultados anteriores a la incidencia y se completaron los 72
restantes con la conexión renovada. En esos primeros 95, el evaluador original marcó
94 aciertos y una discrepancia: esperaba capturar una idea cuyo contenido no existía.
Se corrigió esa expectativa y se repitió independientemente la misma frase; Jarvis
volvió a pedir la idea. También se actualizaron los casos de adjuntos sin ID para
aceptar consultar la lista o pedir aclaración, sin autorizar un ID inventado.

El resultado consolidado de 167/167 utiliza esas expectativas revisadas. Los resultados
originales y sus 43 decisiones sin resultado durante la incidencia se conservan; no
se ocultaron ni se incluyeron como aciertos. Los duplicados de regresión explican que
haya 147 solicitudes distintas. Las 20 frases negativas del corpus específico no
produjeron planes de acción. La mediana de planificación fue 3,74 s.

Esto acredita la decisión propuesta en este corpus, no que todas las acciones se
ejecuten bien en Windows: no se ejecutó ninguna. Muchos casos históricos especifican
solo la herramienta, por lo que su aprobación no valida todos los argumentos posibles.

## Incidencia de disponibilidad y repetición

Durante la ejecución, el usuario informó que había agotado sus tokens. Coincidieron
fallos de RPC del proveedor y decisiones sin resultado. No se puede atribuir cada
fallo exclusivamente a la cuota: también se observó acumulación de procesos auxiliares
en la conexión larga del evaluador.

Se conservaron los resultados originales. Los diez errores finales del diálogo largo
no se calificaron como errores semánticos: se repitió el diálogo completo y se usó esa
repetición, sin duplicar sus siete primeros turnos, para completar las 137 respuestas.

Se detuvo el evaluador de planificación atascado y se cerraron sus **645 descendientes
identificados**, con cero supervivientes en la comprobación. La nueva ejecución retomó
desde la primera decisión sin resultado. El evaluador ahora renueva la conexión y
verifica su cierre cada diez turnos, sin perder el historial alojado en Python; también
detiene una batería ante fallos repetidos. El monitor de procesos se corrigió para
hacer una exploración del árbol por muestra, evitando exploraciones repetidas de cada
descendiente histórico. Son cambios de la infraestructura de evaluación, no del servicio.

## Seguridad y cambios realizados

`tests/conftest.py` aísla también la construcción de la aplicación durante la
importación, cuando algunas pruebas antes podían apuntar a `.data` de producción.
Bloquea procesos, aplicaciones y conexiones reales, así como aperturas de datos de
producción. Una prueba de análisis personal dependía del perfil del propietario;
ahora crea un perfil ficticio explícito. Se añadieron regresiones para el aislamiento,
las puntuaciones, el cierre por error/cancelación y el coste del monitor de procesos.

Los evaluadores ya usan Codex y no descargan modelos de una instancia ajena de Ollama.
Un `None` del planificador no aprueba ejemplos negativos; se comprueban todos los
pasos y los argumentos exigidos. Se corrigieron expectativas antiguas que pedían guardar
una idea sin contenido o indexar un adjunto sin identificador: deben aclarar o consultar
primero. Se añadieron corpus de capacidades actuales y escenarios conversacionales.
En `smoke_personal_ui.py` solo se ajustó formato de expresiones para pasar Ruff; ese
script, que utiliza una interfaz real, no se ejecutó.

No se abrieron aplicaciones personales, no se enviaron correos, no se modificó la
agenda ni se ejecutaron los planes generados. Los procesos anteriores del usuario se
conservaron. No se probaron micrófono físico, voz escuchada, visión con pantallas reales,
entrega push en el teléfono, APIs de correo/Calendar reales ni compilaciones Android/Rust.

La comprobación final encontró **cero evaluadores activos y cero procesos supervivientes**
en los ocho informes de cierre, incluido el del lote interrumpido. El detalle está en
`.data/quality-2026-10-30/final-process-check.json`.

## Interpretación y siguiente prioridad

La revisión semántica la hizo Codex manualmente, con criterios registrados antes de
generar las respuestas; no fue ciega ni tuvo un segundo evaluador. Hay turnos
dependientes dentro de un mismo diálogo. Estos resultados no equivalen a un porcentaje
general de comprensión del español ni a una certificación de seguridad integral.

Antes de añadir funciones, priorizaría: **aclarar peticiones incompletas**, **reconocer
los límites del historial** y **reducir afirmaciones personales sin evidencia**. La
continuidad por proyecto propuesta antes sigue teniendo sentido, pero esta evidencia
aconseja resolver primero cómo comunica Jarvis lo que sabe y lo que ya no recuerda.

Reproducción: [guía de evaluación](quality-evaluation.md). Evidencias locales en
`.data/quality-2026-10-30/`: XML de pytest, respuestas originales y repetidas,
metadatos, revisión manual y comprobantes de cierre. El diagnóstico de septiembre
se conserva como registro histórico, no como descripción del modelo actual.
