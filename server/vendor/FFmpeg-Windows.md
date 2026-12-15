# Motor de audio del instalador de Windows

El instalador personal de TEST-GO trae `ffmpeg.exe`, `ffprobe.exe` y sus bibliotecas (DLL) tal como se publican en el paquete `org.bytedeco:ffmpeg` (versión 8.1.2-1.5.14, plataforma `windows-x86_64`) de Maven Central, sin cambios. Es FFmpeg 8.1.2 compilado con licencia LGPL versión 3 o posterior e incluye el codificador LAME (LGPL).

- Paquete: https://repo1.maven.org/maven2/org/bytedeco/ffmpeg/8.1.2-1.5.14/
- Fuentes de FFmpeg: https://ffmpeg.org/releases/
- Receta de compilación: https://github.com/bytedeco/javacpp-presets/tree/master/ffmpeg

TEST-GO ejecuta estos programas por separado solo para leer el audio de los MP4 y MP3. Puedes reemplazarlos por otra compilación compatible en la carpeta `server/media-tools` de la aplicación.
