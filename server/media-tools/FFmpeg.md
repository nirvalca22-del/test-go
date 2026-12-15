# Motor de audio de TEST-GO

FFmpeg y FFprobe 8.1.4 se ejecutan como programas separados y el codificador LAME 3.100 se incluye en esos binarios. Los avisos de licencia y las fuentes de ambos proyectos acompañan al instalador. Se compiló FFmpeg con su configuración LGPL, sin componentes GPL ni programas con acceso a la red.

- Fuentes de FFmpeg 8.1.4. https://ffmpeg.org/releases/ffmpeg-8.1.4.tar.xz
- Fuentes de LAME 3.100. https://deb.debian.org/debian/pool/main/l/lame/lame_3.100.orig.tar.gz
- Compilador de Windows. llvm-mingw 20261202 UCRT. https://github.com/mstorsjo/llvm-mingw/releases/tag/20261202

`build-media-tools.sh` acepta la plataforma `windows` o `linux`, el directorio con ambos archivos fuente y el directorio de salida. El archivo documenta las opciones de compilación y verifica la suma SHA-256 de cada fuente. Para compilar Windows desde Linux, establece `LLVM_MINGW` con la ruta al compilador. Los ejecutables instalados se pueden sustituir por compilaciones compatibles en el directorio `server/media-tools` de la aplicación.
