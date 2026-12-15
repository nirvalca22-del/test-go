# Política de privacidad de TEST-GO

Última actualización: diciembre de 2026.

TEST-GO es una aplicación para estudiar con simulacros de examen. Se ejecuta en la computadora de cada usuario y, si el creador lo decide, guarda copias en Google Drive.

## Qué datos se guardan

- **Cuenta local:** correo y nombre con los que se ingresa a la aplicación, dentro de la computadora donde corre el servidor.
- **Avance de estudio:** respuestas, intentos, fechas y resultados de cada simulacro, por usuario.
- **Simulacros:** preguntas, alternativas, claves, transcripciones de la clase y extractos de audio que el creador importa.

## Google Drive

Si un usuario conecta su cuenta de Google:

- Solo se piden los permisos `drive.file` (archivos que crea la propia aplicación) y `drive.readonly` (lectura de las carpetas compartidas). La aplicación no accede a otros archivos de la cuenta.
- El creador guarda los simulacros en la carpeta **TEST-GO/Simulacros**. Los demás usuarios solo pueden leerla.
- Cada usuario guarda su avance en su propia subcarpeta de **TEST-GO/Usuarios**. Solo ese usuario y el creador pueden verla.
- Los datos no se venden ni se comparten con terceros, ni se usan para publicidad.

Un usuario puede desvincular Drive en cualquier momento desde el panel **Google Drive** de la aplicación. Al desvincular, la aplicación deja de sincronizar y borra el token de acceso de esa computadora. Los archivos que ya están en Drive se conservan hasta que se eliminen desde Google Drive.

## Servicios externos opcionales

El creador puede configurar un proveedor de transcripción o de análisis de texto (por ejemplo, OpenAI o Anthropic) con su propia clave. En ese caso, el audio o el texto de la clase se envía a ese proveedor según sus propias políticas. Sin esa configuración, la transcripción se hace localmente.

## Qué no hacemos

- No recopilamos datos de navegación ni usamos cookies de seguimiento. La aplicación solo usa una cookie de sesión.
- No vendemos ni compartimos datos personales.

## Contacto

Para ejercer derechos sobre tus datos o eliminarlos, escribe al creador de la aplicación: nirvalca22@gmail.com.
