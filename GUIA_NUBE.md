# TEST-GO en la nube: importación automática desde Google Drive

Subes a la carpeta de Drive **VIDEOTECA PARA TEST-GO** los simulacros (sueltos o en un ZIP) y TEST-GO los importa solo,
en los servidores de GitHub, sin que tu PC esté encendida. Revisa la carpeta cada hora.

## Cómo ordena la videoteca

1. Si en la carpeta hay un **ZIP** (por ejemplo el `OneDrive_1_14-12-2026.zip` que bajaste de OneDrive), TEST-GO lo descarga
   y lo descomprime en el servidor de GitHub.
2. Junta en un mismo simulacro los archivos que tienen **la misma fecha** en el nombre (o en el nombre de su carpeta).
3. Los ordena del más antiguo al más reciente y los numera 1, 2, 3…: `1) Resolucion Simulacro Penal (29-5-25)`,
   `2) Resolucion Simulacro Penal (12-6-25)`, etc. Ese es el título del simulacro en TEST-GO.
4. Dentro de cada simulacro los archivos llevan ese mismo nombre: el video `… (29-5-25).mp4`, el MP3 `… (29-5-25).mp3`,
   y los PDF `… (29-5-25) PREG.pdf` (preguntas) y `… (29-5-25) PPT.pdf` (diapositivas). Todo el paquete se importa junto.
5. La lista ordenada (número, nombre, fecha, nombre original → nombre nuevo de cada archivo) queda en
   `biblioteca/videoteca.json`. Un simulacro que se agregue después recibe el número siguiente.

Tus archivos en Drive **no se tocan**: el ZIP original queda igual. TEST-GO solo tiene permiso de lectura sobre la carpeta,
así que el orden y los nombres nuevos viven en TEST-GO, no en Drive. Si quieres otro nombre base (por ejemplo para otra
materia), crea en GitHub la variable `TESTGO_NOMBRE_SIMULACRO`.

## Cómo reconoce cada simulacro

- Cada simulacro es un paquete con **la misma fecha** en todos sus nombres: el MP4 de la clase, uno o dos PDF (preguntas y PPT)
  y, a veces, un MP3 adicional. Ejemplo: `Clase 14.12.2026.mp4`, `Penal 14.12.2026.pdf`, `PPT 14.12.2026.pdf`, `Audio 14.12.2026.mp3`.
  La fecha también puede ir escrita con el mes en letras (`29 de mayo de 2025`, `29-may-25`) o pegada, como en los videos de WhatsApp (`VID-20250529-WA0001`).
- Con dos PDF, el que dice «cuestionario», «preguntas» o «sin marcar» es el cuestionario y el que dice «PPT», «diapositivas» o
  «presentación» son las diapositivas. Si los nombres no lo dicen, TEST-GO lee los dos y toma como cuestionario el que trae las preguntas.
- El MP3 adicional: si dura casi lo mismo que el video, es la misma grabación y se usa el video; si no, se une al final del audio de la clase.
- Archivos sueltos en la carpeta → *Simulacro del día*. Una subcarpeta llamada *Simulacro dominical*, *Simulacro nocturno*,
  *Intensivo*, *Simulacro real JNJ* o *Examen real del JNJ* clasifica lo que pongas dentro.
- Lo ya importado no se repite. Si una clase falla 3 veces, se deja de intentar y aparece en el resumen de la ejecución.

## Configuración (una sola vez, unos 15 minutos)

1. **Repositorio.** En la cuenta de GitHub de SIMULA-GO (`nirvalca22-del`) crea un repositorio nuevo llamado `test-go`
   (público, para que GitHub Actions sea gratis; vacío, sin README). SIMULA-GO queda intacto. Para subir el código, en una PC con Git:
   ```
   git clone TEST-GO_historial.bundle test-go
   cd test-go
   git remote set-url origin https://github.com/nirvalca22-del/test-go.git
   git push -u origin main
   ```
2. **Cuenta de servicio de Google** (gratis, sin tarjeta para este uso):
   1. Entra a console.cloud.google.com con tu cuenta de Google y crea un proyecto llamado `TEST-GO`.
   2. En *APIs y servicios → Biblioteca*, activa **Google Drive API**.
   3. En *IAM y administración → Cuentas de servicio*, crea una cuenta llamada `testgo-importador` (sin roles).
   4. Dentro de esa cuenta, en *Claves → Agregar clave → JSON*, descarga el archivo. Guárdalo bien: es una llave. (No sirve el JSON de un «ID de cliente de OAuth»: debe ser la clave de la cuenta de servicio.)
3. **Carpeta de Drive.** En la cuenta nirvalca22, abre la carpeta `VIDEOTECA PARA TEST-GO` y compártela, como **Lector**, con el correo de la cuenta de
   servicio (termina en `iam.gserviceaccount.com` y está dentro del JSON, en `client_email`). Solo esa carpeta queda visible para ella.
4. **GitHub.** En el repositorio: *Settings → Secrets and variables → Actions*:
   - *Secrets → New repository secret*: nombre `GOOGLE_SERVICE_ACCOUNT`, valor: todo el contenido del JSON.
   - *Variables → New repository variable*: nombre `TESTGO_DRIVE_CARPETA`, valor: el enlace de la carpeta de Drive.
   - Opcional: `ANTHROPIC_API_KEY` o `GROQ_API_KEY` como secretos, si algún día quieres revisión con IA o transcripción más rápida
     (tienen costo o límites). Sin ellas todo funciona gratis con Whisper en el servidor de GitHub.
5. **Probar.** Pestaña *Actions → Importar desde Drive → Run workflow*. La primera vez tarda más (prepara Whisper). Al terminar,
   el resumen dice qué clases entraron y los simulacros quedan en la carpeta `biblioteca/` del repositorio.

## Página de práctica (gratis, sin PC)

Los simulacros importados se publican solos en una página web: `https://nirvalca22-del.github.io/test-go/`. Se abre en el
celular o en cualquier PC, se practica con las preguntas y el audio de cada respuesta, y el avance de cada perfil se guarda en
ese navegador. Se actualiza después de cada importación.

Para activarla (una vez): en el repositorio, *Settings → Pages → Build and deployment → Source: GitHub Actions*. Luego, en
*Actions → Publicar página de práctica → Run workflow*. Si el audio de todos los simulacros pasa de 900 MB (el límite de la
página es 1 GB), los audios que no caben se reproducen directamente desde el repositorio.

## Límites

- Todo lo del repositorio público es visible para cualquiera: preguntas, audios y diapositivas.
- Cada ejecución puede durar hasta 6 horas; por pasada se importan hasta 4 simulacros (`TESTGO_DRIVE_POR_PASADA`) y se corta a
  las 5 horas (`TESTGO_MINUTOS_POR_PASADA`). Con un ZIP grande, cada pasada lo vuelve a descargar hasta terminar todos sus
  simulacros; con 4 por hora, una videoteca de 40 simulacros queda lista en unas 10 horas.
- Lo que no forma un simulacro claro (por ejemplo, tres PDF con la misma fecha, o un archivo sin fecha en el nombre) no se
  importa y aparece en el resumen de la ejecución para que lo corrijas.
- GitHub no acepta archivos de más de 100 MB; el audio se guarda comprimido (48 kbps, unos 22 MB por hora de clase).
  GitHub recomienda que un repositorio no pase de unos pocos GB: alcanza para varias decenas de simulacros.
