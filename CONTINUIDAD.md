# Continuidad de TEST-GO 2.12.0

## Cambios de 2.12.0

- `server/folder-sync.mjs`: `findDriveFolder` (letras de unidad + `Mi unidad`/`My Drive`, `USERPROFILE`) y `createFolderSync`
  (simulacros por `updated`, archivos antes que el JSON; avance con `mergeProgress`; `Usuarios/perfiles.json`). Activa solo con
  `SAA_INSTANCE` (app de escritorio) o `TESTGO_SYNC_DIR`. `GET /api/drive` devuelve `folder`; `POST /api/drive/sync` la usa.
- `drive.pauseCreator(check)`: la API no sincroniza como creador mientras la carpeta local está activa.
- Prueba nueva: `test/folder-sync.test.mjs`.

## Cambios de 2.11.0

- `drive.mjs`: `discover()` busca el cliente OAuth (semilla `server/drive-client.seed.json`, `client_secret*.json` en
  DATA_DIR y en Descargas/Escritorio/Documentos de `USERPROFILE`/`HOME`), como mucho cada 15 s. `syncProfiles` sincroniza
  `Usuarios/perfiles.json` con la marca `perfiles-version.json` (`repository.saveProfiles(root,list,stamp)`, `profilesStamp`).
- `second-pass.mjs`: `searchGaps` (búsqueda en toda la clase con margen sobre el segundo candidato) y `crossCheck`
  (`sources[id].crosscheck`, `sources[id].conflict`). `review.evidenceStatus` cuenta `crosscheck` como verificado y devuelve
  `auto` y `conflict`; `reviewSummary` incluye `conflicts`.
- UI: recuadro Drive sin selector de archivos (solo código de invitación), botón `#sync` «Guardar y actualizar en Drive»;
  `review.js` con `#rv-deep` (usa `ctx.deepReview`).
- `scripts/build-windows.sh`: `TESTGO_DRIVE_CLIENT_SEED` opcional.

## Cambios de 2.10.0

- Se eliminaron `server/drive-import.mjs`, `test/drive-import.test.mjs`, `drive.importTree/importFiles/fetchFile`, el botón
  `driveImportButton` y las variables `TESTGO_DRIVE_*`. `GET /api/importacion` solo devuelve `{jobs}` para el aviso flotante;
  ya no existe `POST /api/importacion`. La app ya no crea `TEST-GO/PARA IMPORTAR`.

## Cambios de 2.9.0

- `drive.mjs`: sincroniza 4 s después de iniciar; `importTree` crea `TEST-GO/PARA IMPORTAR/<tipo>`; `importFiles` lee esa carpeta y
  cualquier otra «PARA IMPORTAR» del creador.
- `drive-import.mjs`: ya no usa la Bandeja; descarga a `.drive-descargas/` y llama a `intake` (cola de trabajos). Estado con
  `activity` y `events`. Rutas `GET/POST /api/importacion` (POST responde 202 y trabaja en segundo plano).
- `inbox.mjs`: dos PDF por fecha (cuestionario «sin marcar» + presentación), fechas con espacios, `pairTitle`. La Bandeja local
  solo se activa con `TESTGO_INBOX=on`.
- `public/insights.js`: `driveImportButton` y `setupBackgroundStatus` (aviso flotante). Se retiraron `inboxSection/setupInbox`.
- `public/app.js`: se quitaron los campos de archivo individuales del formulario de importación.

## Cambios de 2.8.0

- `server/documents.mjs`: `questionsFromPdf` corta la última alternativa ante un encabezado en mayúsculas, una viñeta o una
  página nueva y guarda el texto como `nota`; `splitTrailingNote` y `withSlideNotes` (aplicado en `rawRecord`) corrigen lo
  ya guardado. El sustento vive en `sources[id].pdfNote`.
- `server/second-pass.mjs`: `predictGaps` (tramo entre vecinas + clave dicha), `agentReview` (bucle de herramientas con
  Claude vía `providers.converse`, verificación literal de citas y sin superposición de tramos) y `secondReview`.
  Lo completado queda en `sources[id].estimated` (y `agent` con la confianza). Se ejecuta en cada importación con
  transcripción; el agente solo al volver a analizar.
- `server/drive-import.mjs` + `drive.importFiles/fetchFile`: carpeta «PARA IMPORTAR», ventana `TESTGO_DRIVE_WINDOW`
  (2-8), cupo `TESTGO_DRIVE_PER_DAY` (4); estado en `DATA_DIR/drive-importacion.json`. Ruta `POST /api/bandeja/drive`.
- `public/app.js`: `keyControl`/`bindKeyControls` (PATCH a `/revision/:id` con `keySource:'creador'`).
- Pruebas nuevas: `test/second-pass.test.mjs`, `test/drive-import.test.mjs` (72 en total).

## Cambios de 2.7.0

- `server/repository.mjs`: `profiles` es una lista viva; `useProfiles(root)`, `checkProfiles`, `saveProfiles(root,list)`
  (escribe `DATA_DIR/perfiles.json`) y `newStudent` (siguiente `usuario-NN`). El creador debe seguir primero.
- `server/drive.mjs`: invitaciones con perfil (`u:{i,l,n}`), `readInvitation`, `invitationFor`, `sharedLogins`, `revoke`.
- `server/index.mjs`: `GET/POST /api/alumnos`, `PATCH/DELETE /api/alumnos/:id` (creador) y `POST /api/alta` (solo local,
  rechazado en la PC del creador). Las sesiones caducan si su perfil ya no existe.
- `public/insights.js`: pantalla *Alumnos* y sección de activación en el ingreso. Pruebas en `test/students.test.mjs`.

## Cambios de 2.6.0

- `server/inbox.mjs`: bandeja automática (`DATA_DIR/Bandeja`), activa en escritorio (`SAA_INSTANCE`) o con `TESTGO_INBOX=on`;
  `TESTGO_INBOX_SECONDS` (intervalo) y `TESTGO_INBOX_SETTLE` (espera de estabilidad). Rutas `GET/POST /api/bandeja`.
- `server/insights.mjs`: `qualityReport`, `mistakeDeck`, `topicStats`, `groupRanking`. Rutas `/api/calidad` (creador),
  `/api/repaso` (+ `/reiniciar`), `/api/estadisticas`, `/api/ranking-grupo`, `/api/vistos`.
- `repository.mjs`: datos personales no sincronizados en `Usuarios/<login>/_vistos.json` y `_repaso.json`; `catalogue` marca `nuevo`
  (la primera vez toma lo existente como visto; el creador no recibe avisos).
- `public/insights.js`: pantallas nuevas; `test/insights.test.mjs`: 4 pruebas.

## Cambios de 2.5.0

- `server/drive.mjs` reescrito con dos modos. **creador** (`email === profiles[0].login`): publica `TEST-GO/Simulacros`, crea `Usuarios/<correo>`, marca las carpetas con `properties.testgo` y comparte por la API de permisos (lector en Simulacros, editor en la carpeta propia). **alumno**: encuentra las carpetas por `properties` y dueño, solo descarga simulacros y sube `<id>.propio.json`.
- Alcances OAuth: `drive.file` + `drive.readonly`. El cliente es de escritorio y viene de `.env` o de `data/drive-config.json` (pantalla o código de invitación `SGO1-…`).
- `server/index.mjs`: rutas `/api/drive/config` y `/api/drive/disconnect`. Las rutas de Drive están abiertas a cualquier perfil con correo. En una PC de alumno se rechazan las escrituras reservadas al creador (`studentPC`).
- `public/app.js`: panel **Google Drive** para todos los perfiles con correo, con invitación y lista de carpetas compartidas.
- `test/drive.test.mjs` (Sonnet): Drive falso compartido entre dos instalaciones, con permisos y control de acceso.
- Pendiente: probar con el cliente real de Google del propietario.

## Cambios de 2.4.0

- `server/alignment.mjs` (nuevo): `answerStatements` (cierres con clave), `spokenAnnouncements` (anuncios por oración con hora por palabra), `alignQuestions` (un inicio por pregunta, en orden, entre el cierre de la anterior y la clave propia; respaldo por lectura del enunciado o por la oración que sigue al cierre), `isJunk` (ruido de Whisper).
- `server/enrichment.mjs`: usa la alineación; el recorte va hasta la siguiente pregunta (máximo 15 min si no hay siguiente); `within` recorta las filas de borde en el límite de oración; la clave dicha en el cierre tiene prioridad tras el repaso y la diapositiva; el repaso se detecta aunque la frase quede partida en dos tramos.
- `server/audio-evidence.mjs`: «la que no corresponde es la D», letras por su nombre («la de» → D) y la clave expresa manda sobre la coincidencia con el texto de una alternativa.
- `server/transcript.mjs`: los tramos solo con ruido no cuentan como cubiertos y se reintentan.
- `server/review.mjs`: fechas dd.mm.aa y guiones bajos en los títulos.
- `server/providers.mjs`: Claude Opus 5.5 por defecto, respaldo del servidor ante rechazos y aviso claro si el modelo declina.
- Caso patrón: `test/fixtures/real-2024-02-20.json.gz` (transcripción de Whisper local y PDF del 20/02/2024) con `test/real-case.test.mjs`. Para añadir otro caso real: importar, verificar contra su ficha y generar un nuevo fixture del mismo formato.
- Pendiente del propietario: mensaje para exactamente 80 puntos JNJ (`JNJ_RULE.at80`).

## Cambios de 2.3.0

- `server/review.mjs`: estado de evidencia por pregunta, correcciones manuales con procedencia (`sources[id].manual`, `sources[id].verified`, `history`), metadatos `meta.fecha`/`meta.tema` y `preserveManual` para que un reproceso no pise lo corregido.
- API del creador: `GET /api/exams/:id/revision`, `PATCH /api/exams/:id/revision/:n`, `PUT /api/exams/:id/revision/ranking`. `PATCH /api/exams/:id` acepta `fecha` y `tema`.
- `public/review.js`: editor de revisión con reproductor, transcripción con búsqueda, ajuste de recortes y ranking.
- `public/quiz.js`: `grade(..., {scale})` con escala `jnj` (/100) o `vigesimal` (/20), veredicto JNJ y resultado provisional. `placement` compara solo unidades compatibles.
- `server/index.mjs`: trabajos en `data/trabajos/` con manifiesto `trabajo.json`, reanudación al iniciar y métricas `processing` por etapa y por tramo.
- Pruebas nuevas: `test/review.test.mjs` y `test/grading-jobs.test.mjs` (49 en total).
- Pendiente del propietario: confirmar el mensaje para exactamente 80 puntos JNJ (`JNJ_RULE.at80`). Pendiente con fuentes reales: el caso patrón del 20/02/2024 con la grabación completa.

# Historial 2.2.5

El paquete contiene el proyecto fuente, instalador Windows x64, APK firmado de Android, demostración y guía de uso. La base es TEST-GO 2.1.3.

## Vinculación de las fuentes en 2.2.5

- Los pasajes literales, los tiempos de audio y la clave se comprueban por separado. La revisión admite un pasaje localizado por el contenido del enunciado aunque la transcripción omita anunciar el número.
- El lector incorpora el apartado Video de los Markdown anteriores y reconoce el orden oral de nombre, nota y puesto. Se verificó el fragmento aportado con Mesa en el puesto 1 (16) y Colchado en el 2 (15).
- Los extractos conservados del 20/02/2024 permitieron recuperar el audio de las preguntas 14 y 20 y la transcripción literal del recorte de la pregunta 19. El recorte de la 20 empieza en la conclusión. Queda por revisar la grabación completa del usuario.
- **Volver a analizar las fuentes** reusa el Markdown ya guardado y conserva los intentos. El informe de importación indica las preguntas que todavía necesitan vincular texto o audio.

## Importación y revisión en 2.2.4

- La importación se procesa en segundo plano y muestra su porcentaje en Inicio. El navegador puede seguir abriendo y resolviendo simulacros mientras el servidor trabaja.
- Se incorporaron selectores independientes para MP4, MP3 y transcripción Markdown. La revisión reutiliza intervalos transcritos y el instalador incluye una variante optimizada de Whisper para procesadores compatibles.
- La revisión coteja la clave con el repaso, los extractos con la mención de la pregunta y el ranking con el cierre. Guarda el texto de la clase para desplegarlo al comprobar la respuesta. Si hay una nota anunciada, se muestra junto al nombre y el puesto.
- El reproceso conserva el simulacro, los intentos y los extractos ya guardados. Las fuentes registran los tramos o claves pendientes. Falta cotejar la pregunta 19 y el ranking del 06/02/2024 con su grabación original o su transcripción.

## Revisión de la clase en 2.2.3

- El instalador incluye whisper.cpp. Con un cuestionario PDF y el MP4 o MP3, puede transcribir en la PC cuando no hay una clave de transcripción externa. El modelo multilingüe se descarga por primera vez y se reutiliza.
- La opción **Volver a transcribir la clase** conserva el mismo simulacro y sus intentos. El Markdown reúne el texto con marcas de tiempo, las evidencias y el ranking si se identifica.
- Se recuperaron los recortes verificados de los simulacros de febrero al encontrar una coincidencia con sus preguntas y opciones. En particular, el examen del 13 de febrero conserva nueve recortes exactos. Queda procesar la grabación original de esa clase para comprobar el resto de sus resultados.
- En cada pregunta se puede comprobar la respuesta y acceder al sustento y al audio justo debajo.

## Importación de MP4 y MP3 en 2.2.2

- El instalador de Windows incorpora FFmpeg y FFprobe. El servidor los encuentra junto con sus archivos de programa y extrae el audio sin configurar el PATH ni instalar herramientas aparte.
- Se conservan el repositorio y los avances al actualizar la PC. Los celulares que ya están conectados usan el servidor actualizado.
- Los programas de audio, sus licencias y las fuentes para reconstruirlos acompañan la distribución. Consulta `server/vendor/FFmpeg.md`.

## Corrección de importación en 2.2.1

- Se añadió un segundo lector de PDF y el reconocimiento local en español para páginas escaneadas. El instalador Windows incluye ambos motores y el modelo de idioma.
- El mensaje de importación señala el cuestionario o la presentación y distingue un PDF protegido de uno que ambos lectores rechazan. Se verifica la continuidad de la numeración y las alternativas para evitar publicar un examen cuando el reconocimiento detecta omisiones.
- La corrección se ejecuta en el servidor de la PC. El APK anterior se incluye para instalaciones nuevas. Si ya está instalado, basta con actualizar la PC.

## Cambios de la versión 2.2.0

- El lanzador Windows instala por usuario y crea el acceso directo TEST-GO en el Escritorio, incluido el cuervo sobre fondo verde. La edición entregada incluye el ejecutable oficial de Node.js y verifica su integridad al instalarlo.
- El APK Android se conecta al servidor de la PC mediante la dirección que muestra **Conectar celular**. Conserva esa dirección y permite elegir otra. El acceso de iPhone se añade con Safari.
- El repositorio es único. Las importaciones publicadas, las ediciones y los borrados actualizan las sesiones conectadas por eventos del servidor. El avance se guarda por perfil y se puede reanudar en otro dispositivo conectado a la misma PC. El acceso local de PC y celular requiere la misma red privada y la PC encendida. El acceso desde otra red requiere alojamiento con HTTPS.
- Se conservaron el MP3, los tiempos y el reproductor de la demostración. También se mantienen los perfiles, los permisos y la ubicación de los datos de la edición anterior.

## Verificaciones

- La edición 2.2.1 recuperó la estructura de 20 preguntas y 80 alternativas en una copia escaneada del simulacro Penal de enero de 2025. En el PDF digital original y su presentación se verificaron además las 20 claves de la diapositiva 49.

- Se probó una importación de PDF de texto sin Poppler, el aviso en dos sesiones, una edición desde la segunda sesión del creador, el borrado, el aislamiento del progreso y la persistencia tras reiniciar el servidor.
- Los instaladores se verificaron como binarios x64/Android. Queda pendiente abrirlos en la PC y el celular del usuario para comprobar la instalación, el cortafuegos de su red y el acceso directo en esos equipos.
- El respaldo real por Google Drive sigue dependiendo de autorizar la cuenta propietaria. Las pruebas de Drive usan un proveedor simulado. El proveedor de IA configurado puede complementar el análisis local.

## Archivos para retomar

- `server/desktop.mjs`, `server/network.mjs` y `server/live.mjs` configuran la red privada y publican eventos del repositorio.
- `android/MainActivity.java` gestiona la conexión y el acceso de Android. Las futuras actualizaciones del APK dependen de conservar su clave de firma.
- `server/pdf-text-worker.mjs` y `server/pdf-ocr.mjs` gestionan el texto digital y las páginas escaneadas.
- `launcher/` contiene el instalador para Windows. `server/repository.mjs` mantiene los datos y el avance en disco.
- `README.md` incluye las instrucciones de compilación, instalación y configuración local. Conserva aparte tus datos y configuración de usuario.

Para retomar desde otro chat, adjunta este ZIP y pide continuar desde este documento.
