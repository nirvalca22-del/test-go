"""Lee una carpeta pública de Google Drive («Cualquier persona con el enlace»), sin claves ni cuenta de servicio.

Uso:
  python3 drive-publica.py listar ID_DE_CARPETA      -> JSON con [{id, name, folder}]
  python3 drive-publica.py bajar ID_DE_ARCHIVO SALIDA -> descarga el archivo en SALIDA

Usa gdown (https://github.com/wkentaro/gdown). Los errores salen en una línea que empieza con «ERROR:».
"""
import json
import sys

try:
    import gdown
    from gdown.exceptions import DownloadError
except ImportError:
    print('ERROR: falta el paquete gdown (pip install gdown).', file=sys.stderr)
    sys.exit(2)

PUBLICA = ('La carpeta o el archivo no se puede abrir sin cuenta: en Drive, compártelo como «Cualquier persona con el enlace» '
           '(Lector). Si ya lo está, Google puede estar limitando las descargas por exceso de uso; se reintentará en la próxima pasada.')


def sin_conexion(error):
    texto = ' '.join(str(error).split())
    print('ERROR: No se pudo conectar con Google Drive (' + type(error).__name__ + '): ' + texto[:300], file=sys.stderr)
    sys.exit(1)


def falla(error):
    texto = ' '.join(str(error).split())
    print('ERROR: ' + PUBLICA + ' Detalle: ' + texto[:400], file=sys.stderr)
    sys.exit(1)


def listar(carpeta):
    try:
        archivos = gdown.download_folder(id=carpeta, skip_download=True, quiet=True, use_cookies=False, timeout=60, output='/tmp/')
    except DownloadError as error:
        falla(error)
    except Exception as error:  # red, página de Google cambiada, etc.
        sin_conexion(error)
    filas = []
    for item in archivos or []:
        # La ruta es relativa a la carpeta compartida: «clase.zip» o «Subcarpeta/clase.mp4».
        partes = [p for p in item.path.replace('\\', '/').split('/') if p]
        filas.append({'id': item.id, 'name': partes[-1], 'folder': partes[0] if len(partes) > 1 else None,
                      'depth': len(partes) - 1})
    print(json.dumps(filas, ensure_ascii=False))


def bajar(archivo, salida):
    try:
        ruta = gdown.download(id=archivo, output=salida, quiet=True, use_cookies=False, resume=True, retries=3, timeout=120)
    except DownloadError as error:
        falla(error)
    except Exception as error:
        sin_conexion(error)
    if not ruta:
        falla('sin respuesta de Drive')


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == 'listar':
        listar(sys.argv[2])
    elif len(sys.argv) == 4 and sys.argv[1] == 'bajar':
        bajar(sys.argv[2], sys.argv[3])
    else:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
