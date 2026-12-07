# Privacidad — CyberViewer

CyberViewer funciona en tu PC y guarda tus datos en tu PC. No tiene cuenta, SDK de analítica ni anuncios. Solo realiza las conexiones enumeradas abajo y nunca envía tus datos de sesión, imágenes o ajustes a su autor.

Las builds instaladas guardan datos en `%APPDATA%\CyberViewer\` (ajustes, imágenes de sesión, copias, caché de miniaturas y logs). Las builds portables guardan ajustes, imágenes de sesión, copias, la caché de miniaturas y los logs en una carpeta `data` junto al ejecutable. El instalador limpia las asociaciones de archivos, pero no elimina los datos de la app.

## Cuándo CyberViewer se conecta a internet

Estas son las conexiones que CyberViewer puede realizar. La comprobación de actualizaciones se inicia por su cuenta; la acción de estrella y la reproducción de YouTube empiezan solo cuando las usas. Ninguna envía tus datos de sesión, imágenes o ajustes. Como en cualquier petición de internet, el servidor ve tu dirección IP.

| Cuándo | Dónde | Para qué | Cómo desactivarlo |
|---|---|---|---|
| 8 segundos después del inicio, solo en builds empaquetadas y solo con Avisos de actualización activados | GitHub Releases; las notas pueden descargarse desde `api.github.com` cuando hay una versión nueva | Consultar una versión nueva | Avisos de actualización en Configuración > Sistema |
| Solo cuando eliges Dar una estrella en GitHub en Acerca de, Ayuda o el submenú Ayuda de la bandeja | API de GitHub mediante el CLI `gh` instalado localmente y, si no puede añadir la estrella, github.com | Añadir una estrella o abrir el repositorio para completar la acción | No usar la acción de estrella |
| Solo cuando abres un enlace de YouTube o pegas un enlace sin imagen | `www.youtube.com`, `www.youtube-nocookie.com`, `s.ytimg.com`, `i.ytimg.com` y hosts de Google durante la reproducción | Reproducir el reproductor oficial incrustado | No abrir enlaces de YouTube |

## Qué lee CyberViewer de tu PC

CyberViewer lee solo los archivos que abres y los datos locales de sesión. Esa información se queda en pantalla. Todo lo que cambia el sistema pide confirmación antes y, cuando es posible, guarda una copia para poder deshacerlo.

## Dudas

Abre un issue: https://github.com/CyberGems/CyberViewer/issues

Para una pregunta concreta sobre privacidad, usa la [página de contacto](https://cybergems.org/contact). La declaración general de la suite está en [cybergems.org/es/privacy](https://cybergems.org/es/privacy).
