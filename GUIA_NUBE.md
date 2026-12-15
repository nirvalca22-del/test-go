# TEST-GO en la nube: importación automática desde Google Drive

Subes a una carpeta de Drive el video de la clase y el PDF del cuestionario, y TEST-GO los importa solo,
en los servidores de GitHub, sin que tu PC esté encendida. Revisa la carpeta cada hora.

## Cómo nombrar los archivos

- Cada simulacro es un paquete con **la misma fecha** en todos sus nombres: el MP4 de la clase, uno o dos PDF (preguntas y PPT)
  y, a veces, un MP3 adicional. Ejemplo: `Clase 14.12.2026.mp4`, `Penal 14.12.2026.pdf`, `PPT 14.12.2026.pdf`, `Audio 14.12.2026.mp3`.
- Con dos PDF, el que dice «cuestionario», «preguntas» o «sin marcar» es el cuestionario y el que dice «PPT», «diapositivas» o
  «presentación» son las diapositivas. Si los nombres no lo dicen, TEST-GO lee los dos y toma como cuestionario el que trae las preguntas.
- El MP3 adicional: si dura casi lo mismo que el video, es la misma grabación y se usa el video; si no, se une al final del audio de la clase.
- Archivos sueltos en la carpeta → *Simulacro del día*. Una subcarpeta llamada *Simulacro dominical*, *Simulacro nocturno*,
  *Intensivo*, *Simulacro real JNJ* o *Examen real del JNJ* clasifica lo que pongas dentro.
- Lo ya importado no se repite. Si una clase falla 3 veces, se deja de intentar y aparece en el resumen de la ejecución.

## Configuración (una sola vez, unos 15 minutos)

1. **Repositorio.** En la cuenta de GitHub de SIMULA-GO crea un repositorio nuevo llamado `test-go` (público, para que GitHub
   Actions sea gratis; vacío, sin README). SIMULA-GO queda intacto. Para subir el código, en una PC con Git:
   ```
   git clone TEST-GO_historial.bundle test-go
   cd test-go
   git remote set-url origin https://github.com/TU-USUARIO/test-go.git
   git push -u origin main
   ```
2. **Cuenta de servicio de Google** (gratis, sin tarjeta para este uso):
   1. Entra a console.cloud.google.com con tu cuenta de Google y crea un proyecto llamado `TEST-GO`.
   2. En *APIs y servicios → Biblioteca*, activa **Google Drive API**.
   3. En *IAM y administración → Cuentas de servicio*, crea una cuenta llamada `testgo-importador` (sin roles).
   4. Dentro de esa cuenta, en *Claves → Agregar clave → JSON*, descarga el archivo. Guárdalo bien: es una llave.
3. **Carpeta de Drive.** Crea la carpeta `TEST-GO · PARA IMPORTAR` y compártela, como **Lector**, con el correo de la cuenta de
   servicio (termina en `iam.gserviceaccount.com` y está dentro del JSON, en `client_email`). Solo esa carpeta queda visible para ella.
4. **GitHub.** En el repositorio: *Settings → Secrets and variables → Actions*:
   - *Secrets → New repository secret*: nombre `GOOGLE_SERVICE_ACCOUNT`, valor: todo el contenido del JSON.
   - *Variables → New repository variable*: nombre `TESTGO_DRIVE_CARPETA`, valor: el enlace de la carpeta de Drive.
   - Opcional: `ANTHROPIC_API_KEY` o `GROQ_API_KEY` como secretos, si algún día quieres revisión con IA o transcripción más rápida
     (tienen costo o límites). Sin ellas todo funciona gratis con Whisper en el servidor de GitHub.
5. **Probar.** Pestaña *Actions → Importar desde Drive → Run workflow*. La primera vez tarda más (prepara Whisper). Al terminar,
   el resumen dice qué clases entraron y los simulacros quedan en la carpeta `biblioteca/` del repositorio.

## Límites

- Todo lo del repositorio público es visible para cualquiera: preguntas, audios y diapositivas.
- Cada ejecución puede durar hasta 6 horas; por pasada se importan hasta 4 clases (`TESTGO_DRIVE_POR_PASADA`).
- GitHub no acepta archivos de más de 100 MB; el audio se guarda comprimido (48 kbps, unos 22 MB por hora de clase).
