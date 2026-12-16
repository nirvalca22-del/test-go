# TEST-GO en la nube: importación automática desde Google Drive

Subes a la carpeta de Drive **VIDEOTECA PARA TEST-GO** los simulacros (sueltos o en un ZIP) y TEST-GO los importa solo,
en los servidores de GitHub, sin que tu PC esté encendida. Revisa la carpeta cada hora.

## Cómo ordena la videoteca

1. Si en la carpeta hay un **ZIP** (por ejemplo el `OneDrive_1_14-12-2026.zip` que bajaste de OneDrive), TEST-GO lee su índice
   desde Drive sin bajarlo entero y trae un simulacro a la vez al servidor de GitHub (si Google no deja leerlo por partes, lo baja entero).
2. Junta en un mismo simulacro los archivos que tienen **la misma fecha** en el nombre (o en el nombre de su carpeta).
3. Los ordena del más antiguo al más reciente y los numera 1, 2, 3…: `1) Resolucion Simulacro Penal (29-5-25)`,
   `2) Resolucion Simulacro Penal (12-6-25)`, etc. Ese es el título del simulacro en TEST-GO.
4. Dentro de cada simulacro los archivos llevan ese mismo nombre: el video `… (29-5-25).mp4`, el MP3 `… (29-5-25).mp3`,
   y los PDF `… (29-5-25) PREG.pdf` (preguntas) y `… (29-5-25) PPT.pdf` (diapositivas). Todo el paquete se importa junto.
5. La lista ordenada (número, nombre, fecha, nombre original → nombre nuevo de cada archivo) queda en
   `biblioteca/videoteca.json`. Un simulacro que se agregue después recibe el número siguiente.

Tus archivos en Drive **no se tocan**: el ZIP original queda igual. TEST-GO solo lee la carpeta,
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

## Configuración (una sola vez, unos 10 minutos)

1. **Repositorio.** En la cuenta de GitHub de SIMULA-GO (`nirvalca22-del`) crea un repositorio nuevo llamado `test-go`
   (público, para que GitHub Actions sea gratis; vacío, sin README). SIMULA-GO queda intacto. Claude puede subir el código
   si GitHub está conectado en Claude; si no, en una PC con Git:
   ```
   git clone TEST-GO_historial.bundle test-go
   cd test-go
   git remote set-url origin https://github.com/nirvalca22-del/test-go.git
   git push -u origin main
   ```
2. **Carpeta de Drive (tu único paso con Google).** En la cuenta nirvalca22, clic derecho en la carpeta
   `VIDEOTECA PARA TEST-GO` → *Compartir* → *Acceso general* → **Cualquier persona con el enlace**, rol **Lector**. Listo:
   TEST-GO ya conoce esa carpeta y no hace falta ninguna clave ni cuenta de Google Cloud.
   - Para usar otra carpeta, en GitHub *Settings → Secrets and variables → Actions → Variables* crea `TESTGO_DRIVE_CARPETA`
     con su enlace.
   - Opcional: `ANTHROPIC_API_KEY` o `GROQ_API_KEY` como secretos, si algún día quieres revisión con IA o transcripción más rápida
     (tienen costo o límites). Sin ellas todo funciona gratis con Whisper en el servidor de GitHub.
3. **Página de práctica:** *Settings → Pages → Source: GitHub Actions* (ver más abajo).
4. *(Solo si algún día quieres la carpeta privada.)* Deja de compartirla con el enlace y usa una cuenta de servicio de
   Google Cloud: crea un proyecto, activa **Google Drive API**, crea la cuenta `testgo-importador` y en *Claves → Agregar
   clave → JSON* baja su clave (no sirve el JSON de un «ID de cliente de OAuth»). Comparte la carpeta como Lector con el correo
   `client_email` de ese JSON y guárdalo entero en GitHub como secreto `GOOGLE_SERVICE_ACCOUNT`.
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

- Todo lo del repositorio público es visible para cualquiera: preguntas, audios y diapositivas. Con el enlace público,
  cualquiera que tenga el enlace de la carpeta también puede ver y bajar lo que hay en ella.
- Google limita las descargas de archivos públicos muy bajados («se excedió la cuota de descarga»). Si pasa, la pasada se
  corta con ese aviso y la siguiente lo vuelve a intentar. Para no pedir el mismo ZIP muchas veces, lo que se extrae y aún
  falta importar se guarda entre pasadas en la caché de GitHub (hasta 10 GB por repositorio); lo demás del ZIP y lo ya
  importado se borra. Un ZIP grande (por ejemplo de 7,5 GB) se descarga y se descomprime en el servidor de GitHub, al que
  antes se le libera espacio (queda con unos 30 GB libres).
- Dos ZIP con el mismo nombre se tratan como archivos distintos. Si un simulacro (misma fecha) está en los dos, se importa
  una sola vez.
- Cada ejecución puede durar hasta 6 horas; por pasada se importan hasta 4 simulacros (`TESTGO_DRIVE_POR_PASADA`) y se corta a
  las 5 horas (`TESTGO_MINUTOS_POR_PASADA`). Con 4 por hora, una videoteca de 40 simulacros queda lista en
  unas 10 horas (más si cada clase tarda en transcribirse).
- Lo que no forma un simulacro claro (por ejemplo, tres PDF con la misma fecha, o un archivo sin fecha en el nombre) no se
  importa y aparece en el resumen de la ejecución para que lo corrijas.
- GitHub no acepta archivos de más de 100 MB; el audio se guarda comprimido (48 kbps, unos 22 MB por hora de clase).
  GitHub recomienda que un repositorio no pase de unos pocos GB: alcanza para varias decenas de simulacros.
