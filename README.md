# TEST-GO 1.0.4

Nace a partir de SIMULA-GO 2.12.0, con todo su código. Las secciones «Novedades» anteriores a 1.0.0 cuentan la historia de SIMULA-GO.

## Novedades de 1.0.4 · Importación en alta calidad

- Transcripción con Whisper large-v3 (el modelo más preciso), vocabulario tomado de las diapositivas y tiempos por palabra.
- Cortes de audio de cada pregunta ajustados a las pausas de la voz, sin pisar la siguiente pregunta.
- Ranking del cierre de la clase leído con IA (Groq gratis), solo con nombres que se oyen en el audio, con su propio corte de audio.
- La app de PC retira sola los simulacros que se quitaron de la nube.

## Novedades de 1.0.3 · Pantalla principal más limpia

- La pantalla principal es el repositorio de simulacros. Importar pasa a una pestaña arriba («Simulacros» · «Importar»).
- «Importar desde la videoteca de Drive» muestra solo los botones y lo que falte por configurar.
- Se quitó la tarjeta «Prueba el simulacro» (datos de demostración).

## Novedades de 1.0.2 · Simulacros de la nube en la PC y claves con Groq

- **La PC trae los simulacros de la nube.** Al abrirse y cada 30 minutos, la app de escritorio copia los simulacros que la
  importación en la nube dejó en el repositorio (con su audio, uno a la vez). Lo revisado a mano en la PC no se reemplaza.
  `TESTGO_NUBE=off` lo apaga.
- **Claves sugeridas con Groq gratis.** Sin clave de Anthropic, una clave de Groq (secret `GROQ_API_KEY` en GitHub) sugiere
  las claves que la clase no dijo, pregunta por pregunta, con un extracto de la clase y respetando el límite gratis por minuto.
  Quedan marcadas como sugeridas. En la nube el audio lo sigue transcribiendo Whisper.
- **Se recupera el final de cada clase.** El último tramo de audio de casi todas las clases quedaba sin transcribir por un error
  en el tiempo límite; ya se corrigió. En Actions, «Importar desde Drive» con «reprocesar_biblioteca» vuelve a procesar los
  simulacros ya importados sin cambiar las claves que ya tenían.

## Novedades de 1.0.1 · Videoteca con poco disco

- El botón «Importar desde la videoteca de Drive» ya no baja el ZIP entero: lee su índice en Drive y trae un simulacro a la vez, que se borra de la PC al terminar. Basta el tamaño de un simulacro más 1,5 GB libres.
- Si Groq llega al límite de su plan gratis, TEST-GO espera y sigue; no publica simulacros con huecos.

## Novedades de 1.0.0 · Nuevo nombre, importación más rápida y sin preguntas pendientes

- **Nuevo nombre.** SIMULA-GO pasa a llamarse TEST-GO (puerto 4174, para convivir con SIMULA-GO en la misma PC; datos en
  `%LOCALAPPDATA%\TestGoAI`; variables de entorno `TESTGO_…`).
- **Importación más rápida.** El audio se transcribe en tramos de 5 minutos procesados en paralelo (sin PC potente, con
  `GROQ_API_KEY` la transcripción se hace en la nube en pocos minutos). Un tramo que falla se reintenta una vez en lugar de dejar
  un hueco en la clase.
- **Sin preguntas pendientes.** La revisión con el agente corre ya en la primera importación (por grupos de 4 preguntas, con
  reintentos si el servicio está ocupado). Si la docente nunca dijo la clave, se propone una **clave sugerida por análisis
  jurídico**, marcada como tal en *Revisar evidencia*. Los hallazgos del agente con confianza alta se confirman solos.
  `TESTGO_AGENT_ON_IMPORT=off` y `TESTGO_CLAVE_SUGERIDA=off` apagan cada mejora.

Aplicación web independiente. Importa una clase, reconstruye un cuestionario interactivo, conserva el avance por usuario y reproduce la voz original al revisar las respuestas.

## Novedades de 2.12.0 · Sincronización sin configuración

- **Google Drive para escritorio.** Si la PC tiene instalado Google Drive para escritorio con la cuenta del creador, TEST-GO lo
  detecta solo (`G:\Mi unidad`, `Mi unidad` o `My Drive`) y sincroniza en `Mi unidad\TEST-GO`: simulacros con sus audios,
  avances (se combinan los intentos de todas las PC), estadísticas y la lista de alumnos. Al abrir la app, tras cada cambio y cada
  2 minutos. No hace falta cliente OAuth, archivo JSON ni código. `TESTGO_SYNC_DIR` fija otra carpeta; `TESTGO_SYNC=off` la apaga.
- Con esa carpeta activa, la PC del creador no usa además la API de Drive. La API (cliente OAuth) sigue siendo necesaria solo
  para que los alumnos sincronicen desde sus propias PC.

## Novedades de 2.11.0 · Drive con un botón y verificación cruzada

- **Google Drive sin importar archivos.** El recuadro ya no tiene selector de archivos. La primera vez en cada PC, TEST-GO
  detecta solo el archivo `client_secret….json` de Google Cloud en Descargas, Escritorio o Documentos (o lo trae el instalador
  personal con `TESTGO_DRIVE_CLIENT_SEED`); luego se pulsa *Conectar con Google* una sola vez.
- **Guardar y actualizar en Drive.** Un botón sube lo hecho en esta PC y trae lo hecho en las otras: simulacros, avances,
  estadísticas y también la lista de alumnos (`TEST-GO/Usuarios/perfiles.json`, gana la versión más reciente). Además se
  sincroniza solo al abrir la app, tras cada importación o cambio y cada 10 minutos.
- **Verificación cruzada y revisión minuciosa.** La segunda revisión agrega una búsqueda en toda la clase (no solo entre vecinas)
  y una verificación cruzada: una clave se confirma sola si coinciden dos fuentes independientes (clave escrita, explicación de la
  docente y repaso final); el texto y el audio, si tratan de la pregunta. Las discrepancias se marcan como *conflicto*.
  En *Revisar evidencia* hay un botón *Revisión minuciosa para completar al 100%*.

## Novedades de 2.10.0 · Sin importación por Drive

- **Se retiró la importación desde Drive** (carpeta «PARA IMPORTAR», ícono de actualizar e importación nocturna). Los simulacros
  se importan solo desde *Importar simulacro*. Drive sigue guardando y sincronizando `TEST-GO/Simulacros` y `TEST-GO/Usuarios`.
  El aviso flotante sigue mostrando el avance de las importaciones en curso.

## Novedades de 2.9.0 · Drive como centro y pantalla más limpia

- **Carpeta «TEST-GO» en Drive.** Al abrir TEST-GO en la PC del creador con Drive vinculado se sincroniza enseguida y se crea
  `TEST-GO/` con `Simulacros/` (simulacros, audio y fuentes), `Usuarios/` (avance, intentos y notas de cada usuario, de donde salen
  estadísticas y rankings) y `PARA IMPORTAR/` con una subcarpeta por tipo. Luego se sincroniza cada 10 minutos.
- **PARA IMPORTAR con un solo ícono.** Junto a *Cerrar sesión* hay un ícono de actualizar con el número de simulacros que esperan en
  Drive. Se importa solo de 02:00 a 08:00 (hasta 4 por día); el ícono lo adelanta en cualquier momento. Descarga, procesa y guarda
  en segundo plano, con un aviso flotante del avance. También lee cualquier otra carpeta «PARA IMPORTAR» de tu Drive.
  Reconoce dos PDF por fecha: el «Sin marcar» es el cuestionario y el otro, las diapositivas; acepta fechas como «(28. 01.25)».
- **Sin Bandeja automática.** El panel y la carpeta local se retiraron (se puede reactivar con `TESTGO_INBOX=on`).
- **Importar simulacro compacto.** Solo queda el recuadro principal para arrastrar o elegir los archivos.

## Novedades de 2.8.0 · Correcciones de uso real

- **Alternativas limpias.** Cuando el PDF o la presentación trae el sustento debajo de la última alternativa
  («Ley cierta. DERIVACIONES DEL PRINCIPIO DE LEGALIDAD…»), ese texto ya no se pega a la alternativa: se muestra aparte como
  *Sustento de la diapositiva*. Los simulacros ya importados se corrigen solos al abrirlos.
- **Carpeta «PARA IMPORTAR» en Google Drive (creador).** Sube a esa carpeta de tu Drive los MP4 y PDF con la misma fecha en el
  nombre (sueltos: Simulacro del día; en subcarpetas con el nombre del tipo para los demás). Entre las 02:00 y las 08:00
  TEST-GO descarga hasta 4 por día a la Bandeja y los importa solo. Si la carpeta está vacía, todo sigue manual.
  El botón *Traer ahora* adelanta la descarga dentro del cupo del día.
- **Segunda revisión minuciosa.** *Volver a analizar las fuentes* busca lo que falta entre las preguntas vecinas ya vinculadas
  (texto, audio y clave dicha por la docente). Con `ANTHROPIC_API_KEY` en `.env` además trabaja un agente con herramientas
  (búsqueda en la clase, lectura de tramos, diapositivas y sustentos) cuyos hallazgos se verifican contra la cita literal.
  Lo completado queda marcado como *estimado* hasta que lo confirmes en *Revisar evidencia*.
- **Clave consignada a mano.** Al revisar una respuesta, el creador puede consignar la clave correcta (A, B, C o D). La nota
  se recalcula para todos, también para quien ya respondió.

## Novedades de 2.7.0 · Alumnos desde la app

- **Alumnos (creador).** Botón *Alumnos* en el inicio: agrega un alumno con nombre y correo de Google, cámbiale el
  nombre o quítalo. Al quitarlo pierde el acceso (y el permiso de Drive), pero su avance se conserva. La lista vive en
  `perfiles.json` dentro de los datos privados; nunca se publica.
- **Código personal.** Con Google Drive vinculado, cada alumno tiene un código `SGO1-…` que incluye su perfil. El alumno
  lo pega en *¿Alumno nuevo? Activa tu acceso* en la pantalla de ingreso de su PC y queda listo para entrar con su correo.

## Novedades de 2.6.0 · Seguimiento diario

- **Bandeja automática (creador).** Deja el MP4 (o MP3) y el PDF en la carpeta `Bandeja` de los datos de TEST-GO
  (archivos sueltos: Simulacro del día; para otro tipo, su subcarpeta). Se emparejan por la fecha del nombre
  (`20.02.24`, `20-02-2024`, `2024-02-20`) o, si solo hay un audio y un PDF, entre sí. Cuando el archivo deja de
  crecer se importa solo y los originales pasan a `Procesados` (o a `Con errores`, con el motivo en el panel).
- **Calidad diaria (creador).** Cada simulacro muestra claves, texto y audio pendientes, verificadas y ranking,
  con un botón que abre la revisión en la primera pregunta pendiente.
- **Repaso de errores.** Mazo con las preguntas falladas u omitidas en el último intento, con filtro por tema,
  explicación de la clase y audio. Si se responde bien, sale del mazo.
- **Mis estadísticas.** Rendimiento por tema y por mes, y los temas a reforzar.
- **Ranking del grupo.** Primer intento de cada integrante: ranking general y por simulacro (completo en la PC del creador).
- **Avisos de simulacro nuevo.** Etiqueta «Nuevo», aviso en el inicio y, si el navegador lo permite, notificación.

## Novedades de 2.5.1

- Perfiles privados: los correos se leen de `data/perfiles.json` de la instalación (el instalador personal puede traer un archivo semilla que se copia la primera vez).
- Corrige la codificación del mensaje de vinculación de Drive.

## Novedades de 2.5.0 · Drive del creador como depósito central

- **Simulacros en el Drive de nirvalca22@gmail.com.** La PC del creador publica cada importación en **TEST-GO/Simulacros**. Las PCs de los alumnos la descargan sola.
- **Permisos reales.** Google Drive comparte los simulacros con los alumnos como *solo lectura* y la subcarpeta de cada alumno como editable solo por ese alumno. Una PC de alumno no puede importar ni editar.
- **Avance independiente.** Cada alumno guarda su avance en `TEST-GO/Usuarios/<su correo>`, también si resuelve en su propia PC. El creador ve todos los avances.
- **Configuración desde la pantalla.** El creador elige el JSON del cliente de Google y comparte un **código de invitación**. Los alumnos lo pegan y conectan su propia cuenta. Ya no hace falta editar `.env`.
- **Sincronización periódica** cada 10 minutos, además de la que corre tras cada cambio.

## Novedades de 2.4.0 · Simulacro del día robusto

Probado con el caso real del 20/02/2024 (MP4 de 1 h 48 min + PDF de 20 preguntas sin claves, solo con el motor local): **20 de 20 claves, 20 de 20 textos de clase y 20 de 20 extractos de audio** vinculados sin intervención, con el ranking (Mesa 16, Colchado 15, Tapia 14) y la fecha y el tema tomados del título.

- **Alineación secuencial de preguntas.** Las preguntas se ubican en orden: cada una empieza después del cierre de la anterior y antes de que la docente diga su clave. Dentro de esa ventana se reconocen los anuncios hablados también a mitad de frase («4, doctores.», «pasamos ahora a la 5», «Vamos a las 11», «Seguimos avanzando y dice la dos», «… la B. Quince sobre…») y la lectura del enunciado.
- **Cierres con clave.** «En la 4, la respuesta correcta es la A», «Marcamos como respuesta correcta en la cinco la B», «en la catorce entonces la B», «la que no corresponde es la D» y «eso en la pregunta número 3» cierran la pregunta y aportan su clave. Ya no se confunden con el inicio de la pregunta.
- **Errores típicos de Whisper.** «Tres, doctores» justo después de cerrar la 12 se entiende como la 13; «la de» como la D. Los tramos que Whisper devuelve solo con ruido («>>») se vuelven a transcribir con una búsqueda más amplia, lo que recupera el inicio de la clase.
- **Recortes exactos.** Cada extracto va del anuncio de su pregunta al anuncio de la siguiente, sin el tope anterior de 6 minutos, y el de la última pregunta termina donde empieza el repaso de claves. El texto de cada pregunta ya no arrastra la frase de cierre de la anterior.
- **Títulos diarios.** La fecha se lee también en el formato de los archivos diarios: `(20.02.24)`, `20-02-24` o `20.02.24_DERECHO_PENAL`.
- **Análisis con Claude (opcional).** Con `ANALYSIS_PROVIDER=anthropic` y tu clave en `.env`, el modelo predeterminado es `claude-opus-5-5`, con respaldo automático si el modelo declina un pasaje. Sin clave, todo el proceso es local.
- El caso del 20/02/2024 queda como prueba de regresión (`test/real-case.test.mjs`): cualquier cambio que lo rompa se detecta con `npm test`.

## Novedades de 2.3.0

- **Revisión de evidencia (solo creador).** Desde el repositorio o al abrir un simulacro, pulsa **Revisar evidencia**. Cada pregunta muestra por separado el estado de su clave, su texto y su audio (*pendiente*, *automático* o *verificado*). Puedes corregir el enunciado y las alternativas, fijar la clave y su fuente (repaso, explicación, PDF, solucionario, diapositiva), pegar o armar el pasaje literal desde la transcripción con marcas de tiempo, buscar en la clase y ajustar el inicio y el fin del recorte con botones de ±1 s, escuchando el recorte, sus primeros y sus últimos segundos. El ranking se corrige en la misma vista, con hasta cinco puestos, la unidad (aciertos o nota) y la escala (/20 o /100). Cada corrección registra quién la hizo y cuándo. **Volver a analizar las fuentes** respeta lo corregido a mano.
- **Calificación por tipo.** *Examen real del JNJ* y *Simulacro real JNJ* se califican sobre 100: con 50 preguntas, cada acierto vale 2 puntos. Más de 80 da «Aprobaste sobresaliente», de 68 a 78 «Aprobaste» y hasta 66 «Desaprobaste». El 80 exacto se configura en `JNJ_RULE.at80` de `public/quiz.js` (hoy «Aprobaste»). Las demás categorías mantienen la nota /20. Si faltan claves, el resultado se marca como **provisional**.
- **Modalidad de práctica o de examen.** En la práctica, **Comprobar respuesta** muestra la clave y la explicación en cada pregunta. En el examen, las claves y las explicaciones se muestran al finalizar. *Examen real del JNJ* empieza en modalidad examen. La modalidad se guarda con el avance.
- **Fecha de examen y tema.** Al importar o al organizar se registran la fecha real y el tema. Si el título contiene una fecha (20/02/2024) o un tema conocido, se infieren solos. El repositorio filtra por año, mes y tema y ordena por la fecha del examen. Se añadió la categoría **Intensivo**.
- **Procesamiento medible y reanudable.** Cada importación informa el tiempo de lectura, extracción, transcripción y análisis, y cuántos tramos de voz se reutilizaron de la caché, cuántos son nuevos y cuántos fallaron. Los trabajos se guardan en `data/trabajos/`. Si el servidor o la PC se reinician durante una importación, esta se reanuda sola y reutiliza los tramos ya transcritos.
- **Repaso de claves anunciado.** Cuando la docente anuncia el repaso («repasemos las claves»), los pares número-letra siguientes se aceptan como claves explícitas aunque el repaso sea breve.

## Instalar y conectar

1. **Windows de 64 bits.** Abre `TEST-GO_1-0-1_Instalar_Windows_x64.exe`. Crea el acceso directo **TEST-GO** con el loro rojo y abre la aplicación en tu navegador. La edición distribuida lleva el motor Node.js incluido. La instalación es por usuario.
2. **Android.** Instala `TEST-GO_Android.apk`. Si Android pide autorización para instalar el archivo desde tu navegador o gestor de archivos, concédela para esta instalación. Acepta la solicitud de añadir el icono a la pantalla de inicio o usa **Añadir a pantalla de inicio** dentro de la aplicación.
3. **Conectar el celular.** En la PC inicia sesión y abre **Conectar celular**. Escribe en Android la dirección que muestra, por ejemplo `http://192.168.1.30:4174`. Cuando cambie la red o la dirección de la PC, usa **Cambiar PC**. Si Windows solicita acceso de red para el servidor, permite las redes privadas.
4. **iPhone.** Abre esa misma dirección en Safari. En **Compartir**, selecciona **Añadir a pantalla de inicio** y activa **Abrir como app web** si aparece. El icono se añade con el nombre **TEST-GO**. [Guía de Apple](https://support.apple.com/es-es/guide/iphone/iphea86e5236/ios)

En cada equipo inicia sesión con uno de los correos autorizados o escribe `invitado`. La contraseña inicial compartida es `1234`. El creador puede importar, organizar y eliminar simulacros. El número de cada categoría se actualiza cuando se confirma un cambio en el repositorio. En cada cuenta se conserva el propio avance.

La PC y el celular necesitan la misma red privada y el servidor de la PC debe seguir funcionando. El repositorio vive en la PC. El respaldo en Drive se puede vincular por separado desde la PC y la sincronización entre dispositivos de la misma red funciona sin esa vinculación. Para desactivar el acceso desde otros equipos, configura `TESTGO_LAN=false` en `.env`. Para operar desde Internet se requiere un servidor accesible por HTTPS y una configuración de acceso adecuada.

## Actualizar conservando el avance

- Si usabas la aplicación instalada con el ejecutable suelto, abre el nuevo instalador. Mantiene los datos de `%LOCALAPPDATA%\TestGoAI`.
- Si usabas una carpeta de proyecto, copia primero el instalador a la carpeta donde están `server/`, `data/` y la configuración. El acceso directo conservará esa ubicación. Una ruta personalizada `DATA_DIR` conserva prioridad.
- Si aparece un aviso de versión anterior abierta, espera a que termine cualquier importación y acepta reiniciar el servidor. Para cambiar de PC, conserva por separado `data/` y tu `.env`.
- Si administras el servidor directamente, puedes seguir ejecutando `npm start` con Node.js 22.13 o posterior. Ese comando usa `HOST` y `PORT` de la configuración. El lanzador de Windows configura automáticamente el acceso por la red privada.

## Archivos admitidos

| Fuente | Formato | Función |
| --- | --- | --- |
| Clase | MP4 o MP3, hasta 600 MB y 360 minutos de forma predeterminada | Usa el selector del formato para conservar la voz y recortar el desarrollo. El MP3 se procesa directamente. |
| Transcripción | Markdown (.md), hasta 80 MB | Complementa la grabación. Admite intervalos como `[12:05–12:11] Texto de la clase`. Para texto sin tiempos, usa encabezados como `## Pregunta 19`. |
| Cuestionario sin marcar | PDF, hasta 80 MB | Conserva el texto, numeración y alternativas del PDF. Un PDF sin fuentes de solución funciona como práctica con claves pendientes. |
| Diapositivas | PPT, PPTX o PDF, hasta 80 MB | Aportan claves y sustento si se pueden vincular a la pregunta. |

La edición Windows incluye FFmpeg y FFprobe para procesar MP4 y MP3. El servidor usa los ejecutables incluidos antes de consultar el PATH. En el instalador de Windows, la transcripción puede hacerse en esta PC con Whisper en español. El primer uso descarga un modelo de 190 MB. La duración depende del equipo y de la grabación. El modo local usa una primera pasada rápida y vuelve a intentar los tramos extensos que quedaron sin texto. El servidor conserva los tramos transcritos de la grabación para reutilizarlos en un reintento. Si configuraste un proveedor de voz, se usa ese proveedor. Los PDF con texto seleccionable conservan su texto. Si el lector principal falla, se intenta abrir el documento con un segundo lector. El reconocimiento de texto de las páginas escaneadas se hace localmente en español con los componentes incluidos. Durante el reconocimiento se indica qué documento y página se están procesando. Para PPT y PPTX instala LibreOffice Impress y deja `soffice` disponible en el PATH o configura `SOFFICE_PATH`. En Windows puede ser necesario usar la ruta completa a `soffice.exe`.

Cuando la presentación incluye una sección titulada **Claves**, **Tabla de respuestas** o **Solucionario**, la aplicación puede calificar a partir de pares como `1 - D` y cita la diapositiva de la tabla. Las discrepancias de clave quedan pendientes de verificar.

La aplicación conserva el PDF y las diapositivas originales en el repositorio. La voz del MP4 o MP3 se conserva completa en MP3. El temporizador es opcional y puedes reanudar un simulacro desde el repositorio. El visto indica que ese usuario ya finalizó un intento. Los resultados muestran los puestos identificados en el cierre de esa clase y celebran una coincidencia de aciertos cuando las claves están completas.

## Revisar cada pregunta

Selecciona una alternativa y pulsa **Comprobar respuesta**. Debajo se muestra la clave cotejada, con el texto de la clase y el extracto cuando hay evidencia. Los recortes nuevos buscan la mención del número y la lectura de la pregunta antes de la explicación. Los recortes de referencia conservan sus marcas originales. En **Fuentes (.md)** se guardan las marcas de tiempo, la solución por pregunta, el repaso, el ranking y los tramos sin texto cuando corresponda.

Al abrir un simulacro, el creador puede pulsar **Volver a analizar las fuentes** para reutilizar el texto guardado, **Completar la transcripción** para procesar tramos pendientes o **Complementar con transcripción MD**. Si falta la grabación, se puede adjuntar el MP4 o MP3 original. Se actualiza el mismo simulacro y se conservan sus intentos. Los recortes con sustento comprobado pueden sustituir intervalos anteriores sin evidencia asociada.

La importación se muestra en Inicio con su etapa y porcentaje. Mientras se procesa puedes abrir y resolver otros simulacros. La PC que aloja el servidor debe permanecer encendida para que continúe el trabajo. Si el servidor se interrumpe, vuelve a iniciar la importación de la misma grabación o elige completar la transcripción para reutilizar los tramos guardados.

En el texto desplegable se muestran pasajes de la clase. Si se identifica su desarrollo y falta confirmar la clave, se muestra como un tramo de la clase. Cuando falta el texto o el recorte, se indica por separado. El ranking entiende tanto «primer puesto: Mesa con 16» como «Colchado tiene 15, es el segundo puesto». El Markdown sin tiempos puede aportar claves, textos y el ranking con encabezado **Ranking**. Para generar extractos se necesita la grabación y tiempos verificables. **Fuentes (.md)** señala las claves y tramos pendientes.

## Proveedores de transcripción y análisis

Con un PDF y la grabación, el motor local permite cotejar claves adyacentes a las preguntas y al repaso sin API. Si importas solo el video o audio, configura un proveedor de análisis para reconstruir preguntas y alternativas.

Copia `.env.example` a `.env`. Agrega las claves directamente en ese archivo local y reinicia el servidor.

| Función | Variable | Opciones |
| --- | --- | --- |
| Transcripción con tiempos | `TRANSCRIPTION_PROVIDER` | `openai` con `OPENAI_API_KEY` o `deepgram` con `DEEPGRAM_API_KEY` |
| Análisis estructurado | `ANALYSIS_PROVIDER` | `openai` con `OPENAI_API_KEY` o `anthropic` con `ANTHROPIC_API_KEY` |

La aplicación sube al servidor cada archivo por separado y prepara la voz en tramos comprimidos. El transcriptor recibe audio y el analizador recibe texto y referencias de las fuentes configuradas. [Transcripción de OpenAI](https://developers.openai.com/api/docs/guides/speech-to-text#timestamps) · [Salidas estructuradas de Anthropic](https://platform.claude.com/docs/es/build-with-claude/structured-outputs)

## Google Drive: depósito central en el Drive del creador

Todo queda en la carpeta **TEST-GO** del Drive de `nirvalca22@gmail.com`:

```
TEST-GO/
  Simulacros/<id>/        simulacro.json, clase.mp3, fuentes.md…   (solo el creador escribe)
  Usuarios/<correo>/      <id>.json y <id>.propio.json            (avance de ese alumno)
```

Los permisos los aplica Google Drive. La PC del creador comparte **Simulacros** con cada alumno como *lector* y la subcarpeta de cada alumno como *editor* solo con ese alumno. Un alumno no puede modificar ni borrar simulacros, y no ve el avance de los demás. En una PC vinculada como alumno, la aplicación desactiva además la importación y la edición.

### 1. Crear el cliente de Google (una sola vez, con nirvalca22@gmail.com)

1. Entra a [console.cloud.google.com](https://console.cloud.google.com) con `nirvalca22@gmail.com` y crea un proyecto llamado `TEST-GO`.
2. En **APIs y servicios → Biblioteca**, busca **Google Drive API** y pulsa **Habilitar**.
3. En **Google Auth Platform** (pantalla de consentimiento):
   1. Elige tipo **Externo**, nombre `TEST-GO` y tu correo de soporte.
   2. En **Acceso a los datos**, agrega los permisos `.../auth/drive.file` y `.../auth/drive.readonly`.
   3. En **Público**, pulsa **Publicar la app** para pasarla a **En producción**. Si la dejas en *Prueba*, Google corta la sincronización cada 7 días. No hace falta la verificación de Google para un grupo pequeño.
4. En **Clientes**, pulsa **Crear cliente** y elige el tipo **App de escritorio**. Descarga el archivo JSON (`client_secret_….json`).

### 2. Vincular la PC del creador

1. Abre TEST-GO en la PC e ingresa como creador.
2. En el panel **Google Drive**, elige el archivo JSON y pulsa **Guardar configuración**.
3. Pulsa **Conectar Drive** e inicia sesión con `nirvalca22@gmail.com`.
   - Google mostrará «Google no verificó esta app». Pulsa **Configuración avanzada** y luego **Ir a TEST-GO**. Acepta los permisos.
4. Pulsa **Sincronizar ahora**. Se crea la carpeta **TEST-GO**, se suben los simulacros y se comparten las carpetas con los alumnos.
5. Abre **Invitar a los alumnos** y copia el código `SGO1-…`. Envíalo a cada alumno, por ejemplo por WhatsApp.

### 3. Vincular la PC de cada alumno

1. Instala TEST-GO e ingresa con tu correo. La contraseña inicial es `1234`.
2. En **Google Drive**, pega el código de invitación y pulsa **Guardar configuración**.
3. Pulsa **Conectar Drive** con **tu propia** cuenta de Google. Debe ser el mismo correo con el que ingresaste a la aplicación. Acepta el aviso de app no verificada como en el paso anterior.
4. Los simulacros llegan solos. Tu avance se guarda en tu subcarpeta del Drive del creador.

La sincronización corre al vincular, después de cada importación o intento y cada 10 minutos mientras TEST-GO está abierto. La vinculación se hace desde la propia PC, no desde el celular. Los celulares conectados por la red local a una PC usan la vinculación de esa PC.

Los alumnos autorizados se definen en `data/perfiles.json` (ver "Perfiles privados" más abajo); los correos no se publican.

Si prefieres fijar el cliente en el servidor, usa `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` en `.env`. Tienen prioridad sobre el JSON elegido en pantalla. La carpeta `data/` guarda la vinculación (`drive-private.json`) y el cliente (`drive-config.json`). No compartas esos archivos.

## Demostración y pruebas

La demo HTML abre el repositorio con el perfil de prueba **Creador**. Puedes cambiar de perfil, explorar los cinco tipos, simular una importación, organizar o eliminar ejemplos y comprobar el visto después de completar un intento. El formulario de demostración conserva los archivos seleccionados en tu equipo. El procesamiento de fuentes y la vinculación de Drive pertenecen a la aplicación con servidor.

Pulsa **Cargar datos de prueba** para responder tres preguntas ya preparadas, sin consumir servicios externos. La voz proviene de la clase de Especialidad Penal del 21/01/2025. Los números de pregunta corresponden a esa clase. El ranking de la demo usa participantes de ejemplo.

Ejecuta `npm test` con FFmpeg disponible (72 pruebas en 2.9.0). Las pruebas cubren la sesión y permisos, el flujo MP4 y MP3, la conservación del cuestionario, las notas, los recortes, los cambios en vivo entre sesiones y las operaciones de respaldo con respuestas simuladas de Google Drive.

## Compilar los instaladores

- `bash scripts/build-windows.sh` compila el ejecutable con Go y Python 3. Para incluir el motor, define `TESTGO_NODE_EXE` y `TESTGO_NODE_LICENSE` con el ejecutable y la licencia de la distribución oficial indicados en `launcher/runtime.go`. Si se omiten, la primera apertura descarga el motor verificado cuando falta.
- Para incluir el motor de audio en un instalador de Windows, compílalo con `scripts/build-media-tools.sh` y configura `TESTGO_MEDIA_BIN` con la carpeta de binarios y `TESTGO_MEDIA_SOURCES` con los archivos fuente de FFmpeg y LAME al ejecutar `scripts/build-windows.sh`. Consulta `server/vendor/FFmpeg.md`.
- Si incluyes el transcriptor local en Windows, proporciona `TESTGO_WHISPER_BIN` y `TESTGO_WHISPER_LICENSE`. Para empaquetar la variante AVX2 opcional, define también `TESTGO_WHISPER_AVX2_BIN`. Se usó la versión [whisper.cpp 1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6).
- `bash scripts/build-android.sh` usa `ANDROID_TOOLS`, `ANDROID_JAR` y `ECJ_JAR` con los componentes de compilación de Android. Para firmar define `TESTGO_KEYSTORE` y `TESTGO_STOREPASS_FILE`. Las actualizaciones de un APK instalado requieren la misma clave de firma. Guarda esa clave por separado.
- `node scripts/portable-demo.mjs TEST-GO_Demo.html` prepara la demostración para abrir sin servicio.

## Perfiles privados (correos reales)

Los correos de los perfiles **no están en el código**. Copia `perfiles.example.json` como
`data/perfiles.json` (carpeta `data` de la instalación) y escribe los correos reales, o indica
otra ruta con la variable `SIMULA_PERFILES`. Sin ese archivo se usan perfiles de ejemplo
(`creador@example.com`, etc.). El archivo `data/` no se publica en GitHub.
