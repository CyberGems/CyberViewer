# Auditoría documental de CyberViewer

**Fecha:** 2026-12-07
**Estado:** informe para aprobación. No se ha aplicado ninguna corrección de documentación, código ni configuración.

## Alcance

Se ha auditado, en modo solo lectura:

- Repositorio `C:/CyberGems/CyberViewer`: `README.md`, `README.es.md`, `CHANGELOG.md`, `PRIVACY.md`, `PRIVACY.es.md`, `AI-DISCLOSURE.md`, `AI-DISCLOSURE.es.md`, `.github/release-template.md`, `docs/screenshots/*`, los archivos WinGet y los workflows y guards listados en la solicitud, además de `package.json`, `LICENSE`, catálogos i18n, HTML, `build/installer.nsh`, `lib/github-star.js`, `lib/updater.js`, `main.js`, `assets/suite/suite.json` y `SUITE-I18N.md`.
- Wiki local `C:/CyberGems/CyberViewer.wiki`: las 13 parejas de páginas EN/ES, `_Sidebar.md` y `_Footer.md`.
- Segunda pasada en `C:/CyberGems/_Website`, solo lectura: `src/data/apps/cyberviewer.json`, `public/suite.json`, la entrada `cyberviewer` de `src/data/translation-status.json`, la fila de CyberViewer en `src/data/suite-i18n.md`, `docs/screenshots.md`, `docs/screenshots-log.md` y `public/screenshots/cyberviewer/*`.

Quedan fuera de este informe, por instrucción expresa, cualquier cambio en `_Website`, en `published`, en `suite.json`, en `translation-status.json`, en `assets` y en capturas. Tampoco se propone corrección WinGet alguna en esta pasada. `AGENTS.md` se ha leído y no se ha tocado ni staged.

## Método

1. `git fetch --all --prune` en CyberViewer antes de empezar. Estado inicial: `main...origin/main` sin cambios. La wiki estaba en `master...origin/master` y `_Website` en `main...origin/main`, ambos sin cambios.
2. Lectura directa de código, manifiestos, catálogos y documentación. Las citas de este informe reproducen el texto exacto de la línea indicada.
3. GitHub API para `releases/latest`, tags, assets, licencia y checks. Se usó `check-runs` porque el combined status de `main` devuelve `state: pending` con `total_count: 0`.
4. Verificación read-only de los guards: `npm run i18n:check` y `npm run installer:check`, ambos correctos. No se abrió la app.
5. Inspección visual de las ocho capturas WebP de la ficha web y de los PNG del repo para contrastar alt y caption con lo que realmente se ve.
6. Ninguna modificación previa a la redacción de este archivo. Este documento es el único archivo creado.

Convención usada: **confirmado** significa que hay cita y evidencia directa; **necesita decisión de Carlos** significa que el hallazgo está probado pero la corrección depende de una elección de producto o de proceso.

---

## Hallazgos por prioridad

### P-01 · Privacidad incompleta: Star, YouTube y momento exacto de la comprobación de actualizaciones

**Prioridad:** alta
**Estado:** confirmado
**Archivos:** `PRIVACY.md:3,11-15`, `PRIVACY.es.md:3,11-15`, `README.md:69`, `README.es.md:69`

**Cita exacta (EN):**
> It has **no account, no telemetry, no analytics SDK and no ads**.
> `| 8 seconds after launch | GitHub Releases, with release notes from api.github.com | Check for a newer version | checkUpdatesOnStartup in Settings |`
> YouTube playback loads `www.youtube.com` and Google video hosts only when you start a video.

**Cita exacta (ES):**
> **No tiene cuenta, telemetría, SDK de analítica ni anuncios.**
> `| 8 segundos después de iniciar | GitHub Releases, con notas desde api.github.com | Consultar una versión nueva | checkUpdatesOnStartup en Configuración |`
> La reproducción de YouTube carga `www.youtube.com` y los hosts de vídeo de Google solo cuando inicias un vídeo.

**Evidencia:**

- `main.js:15-16` crea la acción híbrida y la registra como IPC `github:star`. `lib/github-star.js:10-18` ejecuta `gh api --hostname github.com --method PUT user/starred/CyberGems/CyberViewer`, con `GH_PROMPT_DISABLED=1` y 12 s de timeout, y si falla abre `https://github.com/CyberGems/CyberViewer`. No hay binario `gh` empaquetado en el repo, así que depende del CLI local del usuario. Es una acción del usuario en Acerca de, Ayuda o la bandeja (`System-Tray.md:35`), no una conexión automática.
- `lib/updater.js:202-204` dispara la comprobación 8 segundos después del arranque solo si `app.isPackaged` y el ajuste sigue activo. `lib/updater.js:86-104` consulta `api.github.com` solo cuando hay versión nueva y el cuerpo de notas necesita enriquecimiento. El check primario va contra el canal de GitHub Releases.
- `js/youtube-player.js:120` llama a `youtube:open` solo cuando se carga un enlace; `js/youtube-player.js:151-168` muestra el diálogo sin conexión. `assets/youtube-player.html:2` declara `www.youtube.com`, `s.ytimg.com`, `www.youtube-nocookie.com`, `i.ytimg.com`; `lib/youtube-player.js:16` cubre además `*.googlevideo.com`. No hay carga de YouTube en el arranque.
- `README.md:253` y `Installation-and-Setup.md:41` sitúan los datos de la build portable en una carpeta `data` junto al ejecutable, pero `PRIVACY.md:5` afirma que todo está en `%APPDATA%\CyberViewer\`.

**Propuesta de texto EN:**

```text
CyberViewer runs on your PC and keeps your data on your PC. It has no account, no analytics SDK and no ads. It makes only the connections listed below, and it never sends your session data, images or settings to its author.

Installed builds keep data in %APPDATA%\CyberViewer\. Portable builds keep settings, session images, backups, the thumbnail cache and logs in a data folder beside the executable. The installer cleans file associations but does not remove app data.

When | Where | What for | How to turn it off
8 seconds after launch, only in packaged builds and only with Update notifications on | GitHub Releases; release notes may be fetched from api.github.com when an update is available | Check for a newer version | Update notifications in Settings > System
Only when you choose Star on GitHub in About, Help or the tray Help flyout | GitHub API through the locally installed gh CLI, then github.com if the CLI cannot star | Add a star, or open the repository so you can finish the action | Do not use the star action
Only when you open a YouTube link or paste a link with no image | www.youtube.com, www.youtube-nocookie.com, s.ytimg.com, i.ytimg.com and Google video hosts during playback | Play the official embedded player | Do not open YouTube links
```

**Propuesta de texto ES:**

```text
CyberViewer funciona en tu PC y guarda tus datos en tu PC. No tiene cuenta, SDK de analítica ni anuncios. Solo realiza las conexiones enumeradas abajo y nunca envía tus datos de sesión, imágenes o ajustes a su autor.

Las builds instaladas guardan los datos en %APPDATA%\CyberViewer\. Las builds portables guardan ajustes, imágenes de sesión, copias, caché de miniaturas y logs en una carpeta data junto al ejecutable. El instalador limpia las asociaciones de archivos, pero no elimina los datos de la app.

Cuándo | Dónde | Para qué | Cómo desactivarlo
8 segundos después del inicio, solo en builds empaquetadas y solo con Avisos de actualización activados | GitHub Releases; las notas pueden descargarse desde api.github.com cuando hay una versión nueva | Consultar una versión nueva | Avisos de actualización en Configuración > Sistema
Solo cuando eliges Dar una estrella en GitHub en Acerca de, Ayuda o el submenú Ayuda de la bandeja | API de GitHub mediante el CLI gh instalado localmente y, si no puede añadir la estrella, github.com | Añadir una estrella o abrir el repositorio para completar la acción | No usar la acción de estrella
Solo cuando abres un enlace de YouTube o pegas un enlace sin imagen | www.youtube.com, www.youtube-nocookie.com, s.ytimg.com, i.ytimg.com y hosts de Google durante la reproducción | Reproducir el reproductor oficial incrustado | No abrir enlaces de YouTube
```

**Riesgo:** la frase "las únicas conexiones automáticas están listadas ahí" de ambos README queda incompleta. Un usuario no puede saber que la acción de estrella llama a la API de GitHub, y la build portable tiene una ruta de datos distinta de la declarada.

---

### P-02 · Identificador de licencia: falta el SPDX en texto visible

**Prioridad:** alta
**Estado:** confirmado
**Archivos:** `README.md:17,66,520`, `README.es.md:17,66,520`, `FAQ.md:17`, `FAQ-es.md:17`, `Home.md:13`, `Home-es.md:13`

**Cita exacta:**
> CyberViewer is distributed under the terms of the GNU General Public License v3.0.
> Yes. CyberViewer is free and open source under the GPLv3 license.
> CyberViewer es software libre y de código abierto bajo la licencia GPLv3.

**Evidencia:** `package.json:7` declara `"license": "GPL-3.0-only"`. El `LICENSE` local tiene 35.149 bytes, 674 líneas y sha256 `3972dc9744f6499f...`, idéntico al canónico. La API de GitHub devuelve `repos/CyberGems/CyberViewer.license.spdx_id = GPL-3.0`. `winget-locale.yaml:8` ya usa `GPL-3.0-only`. Los badges `License-GPL--3.0` muestran la forma corta.

**Propuesta de texto EN:**

```text
CyberViewer is distributed under the GNU General Public License v3.0 only (SPDX: GPL-3.0-only). See LICENSE for the full license text.
```

**Propuesta de texto ES:**

```text
CyberViewer se distribuye bajo la Licencia Pública General GNU v3.0 solo (identificador SPDX: GPL-3.0-only). Consulta LICENSE para el texto completo.
```

Aplicar la misma forma en FAQ y Home. En los badges, sustituir `License-GPL--3.0` por `License-GPL--3.0--only` para que el texto visible sea coherente con el identificador.

**Riesgo:** `GPLv3` no distingue entre `GPL-3.0-only` y `GPL-3.0-or-later`. La documentación visible y el manifiesto discrepaban en el momento de la auditoría.

---

### P-03 · CI en rojo: el guard de atajos falla en `main`

**Prioridad:** alta
**Estado:** confirmado; la corrección necesita decisión de Carlos
**Archivos:** `.github/workflows/shortcut-check.yml:1-10`, `Keyboard-Shortcuts.md:25-39`, `Keyboard-Shortcuts-es.md:27-39`, `README.md:425-460`, `README.es.md:425-460`

**Cita exacta del log del check fallido (run `47760666337`, job `146434101392`):**
> FAIL CyberViewer: a handler resolves Ctrl+I but no surface announces it
> WARN CyberViewer: Ctrl+S left the unannounced set; refresh the baseline
> 1 shortcut problem(s) found.

**Evidencia:** `gh api repos/CyberGems/CyberViewer/commits/main/check-runs` devuelve 9 checks: 8 en `success` y `shortcut-check / Announced shortcuts have handlers` en `failure`. El combined status está vacío, de ahí el uso de check-runs. `CHANGELOG.md:614` y `:625` mencionan `Ctrl+I` como atajo histórico de Propiedades, pero ninguna tabla de atajos vivo lo anuncia. No se ha localizado en esta pasada el handler que resuelve `Ctrl+I`, así que no se afirma qué acción ejecuta.

**Propuesta de texto EN (solo si se decide conservar el atajo):**

```text
| Ctrl+I | Open Properties (alias of P). |
```

**Propuesta de texto ES (solo si se decide conservar el atajo):**

```text
| Ctrl+I | Abrir Propiedades (alias de P). |
```

Añadir la fila en las tablas de "Opening and Window Actions" y "Apertura y acciones de ventana", y refrescar la baseline del guard. Si se decide retirar el handler, no se toca la documentación y se corrige el código en otra tarea.

**Riesgo:** `main` tiene un check rojo. Publicar documentación nueva sobre atajos mientras la baseline está desalineada puede ocultar una regresión real.

---

### P-04 · La plantilla de release publicaría notas de 1.26.0 bajo el tag siguiente

**Prioridad:** alta
**Estado:** confirmado; el texto de sustitución necesita decisión de Carlos
**Archivos:** `.github/release-template.md:5,9-13,12,21-35,40-64`

**Cita exacta:**
> `## 🖼️ CyberViewer {{VERSION}}: Release Notes`
> Audio gains a reactive Prism visualizer, smoother Tunnel and Oscilloscope motion, and a full ten-band equalizer for local media. Image editing adds bounded per-tab Undo/Redo and optional rotation autosave, while tabs, YouTube playback, tooltips, and modal backdrops receive broad polish.

**Evidencia:** ese resumen y los highlights son el contenido de `CHANGELOG.md:29-45`, sección `1.26.0`. `releases/latest` es `v1.26.0`, publicado el 2026-11-29. `release.yml:251-260` renderiza la plantilla para cada tag nuevo y `validate-release-summary.mjs:31-47` exige 20-55 palabras, sin token de versión, sin nombre de app y sin `TODO`. `CHANGELOG.md:5-23` tiene el trabajo i18n vivo en `[Unreleased]`.

**Propuesta de resumen neutral EN (20-55 palabras, sin versión):**

```text
Images, video and audio share one window with folder browsing, zoom, quick edits, local media playback with a ten-band equalizer, optional YouTube playback, tabs, favorites, session restore and scheduled backups.
```

**Propuesta de resumen neutral ES:**

```text
Imágenes, video y audio comparten una ventana con exploración de carpetas, zoom, retoques rápidos, reproducción local con ecualizador de diez bandas, YouTube opcional, pestañas, favoritos, restauración de sesión y copias programadas.
```

Los highlights también deben reescribirse con los cambios reales del tag en el momento de publicar. Mantener un resumen neutral entre releases es una decisión de proceso: `AGENTS.md:313-316` pide notas reales por release, y la plantilla no puede quedar vacía porque el guard la valida.

**Riesgo:** el próximo release llevaría notas de audio y ecualizador de 1.26.0 bajo su propio número de versión, con el consecuente error histórico en el changelog expuesto al usuario.

---

### P-05 · La wiki de idiomas sigue describiendo reinicio y "varios idiomas"

**Prioridad:** media
**Estado:** confirmado
**Archivos:** `Languages-and-Localization.md:5,13-17`, `Languages-and-Localization-es.md:5,13-17`

**Cita exacta EN:**
> CyberViewer can display its interface in several languages.
> 1. Open **Settings** in CyberViewer.
> 2. Select **Interface language** and choose the language you want.
> 3. Apply the change. If the app asks for a restart, accept it.

**Cita exacta ES:**
> CyberViewer puede mostrar su interfaz en varios idiomas.
> 1. Abre **Ajustes** en CyberViewer.
> 2. Selecciona **Idioma de la interfaz** y elige el idioma que quieras.
> 3. Aplica el cambio. Si la app pide reiniciarse, acéptalo.

**Evidencia:** `i18n/languages.js:23-36` define AUTO y los seis códigos `en, es, de, fr, it, pt`. `js/i18n.js:80` expone `setLanguage` y `js/app.js:8726-8727` lo aplica junto a `updateLanguage` sin recargar. `CHANGELOG.md:9-10` describe el cambio instantáneo y la opción Automático. `Settings.md:15` y `Settings-es.md:15` ya documentan Automático correctamente. El catálogo EN usa `language_label = "Language"` (`i18n/locales/en.json:265`) y el ES `"Idioma"` (`es.json:265`), no "Interface language" ni "Idioma de la interfaz". `translation-status.json:17` marca `nativeReview: "unspecified"` para CyberViewer.

**Propuesta de texto EN:**

```text
CyberViewer ships six interface languages: English, Spanish, German, French, Italian and Portuguese (Brazil). English is the reference locale and the fallback. German, French, Italian and Portuguese (Brazil) have complete catalogs but no native-speaker review yet.

1. Open Settings in CyberViewer.
2. On the General tab, choose Language.
3. Select Automatic (system) to follow Windows, or pick one of the six languages. The change applies immediately; no restart is needed.
```

**Propuesta de texto ES:**

```text
CyberViewer incluye seis idiomas de interfaz: inglés, español, alemán, francés, italiano y portugués (Brasil). El inglés es la referencia y la reserva. El alemán, el francés, el italiano y el portugués (Brasil) tienen catálogos completos, pero aún no han sido revisados por hablantes nativos.

1. Abre Configuración en CyberViewer.
2. En la pestaña General, elige Idioma.
3. Selecciona Automático (sistema) para seguir el idioma de Windows o elige uno de los seis idiomas. El cambio se aplica al instante; no hace falta reiniciar.
```

**Riesgo:** el usuario reinicia la app sin necesidad y busca un ajuste con un nombre que no existe. Sin la salvedad, la wiki da a entender que los seis idiomas tienen revisión nativa, cosa que `translation-status.json` no confirma.

---

### P-06 · "Isolated viewer" no describe el reproductor que usa CyberViewer

**Prioridad:** media
**Estado:** confirmado
**Archivos:** `Home.md:9,22`, `Home-es.md:9,22`, `Viewing.md:5`, `Viewing-es.md:5`; ficha web `src/data/apps/cyberviewer.json:25,26,63`

**Cita exacta EN:**
> ... plays local media and isolated YouTube videos or playlists in dedicated tabs
> YouTube videos or playlists use an isolated player.

**Cita exacta ES:**
> ... reproduce archivos multimedia locales y videos o playlists aisladas de YouTube en pestañas dedicadas
> los videos y las playlists de YouTube usan un reproductor aislado

**Evidencia:** `README.md:181-184` describe el reproductor oficial de YouTube y la sandbox de contenido remoto. `assets/youtube-player.html:2` carga el iframe de `www.youtube-nocookie.com`; `js/youtube-embed.js:40` crea `new window.YT.Player` con `host: 'https://www.youtube-nocookie.com'`. `CHANGELOG.md:38` habla de "official embedded player". La propia wiki en `Viewing.md:310-318` ya explica correctamente el reproductor oficial y su sandbox. La ficha web contradice además el tagline del README, que sí coincide con la web.

**Propuesta de texto EN:**

```text
Local videos and audio share media tabs; YouTube videos and playlists play in the official embedded player inside a sandboxed view.
```

**Propuesta de texto ES:**

```text
Los videos y el audio locales comparten pestañas de medios; los videos y listas de YouTube se reproducen en el reproductor oficial incrustado en una vista aislada.
```

**Riesgo:** un lector puede pensar que CyberViewer implementa su propio reproductor de YouTube, cuando en realidad integra el oficial con controles propios alrededor.

---

### P-07 · La declaración de IA dice "en cada push", pero los triggers son distintos

**Prioridad:** media
**Estado:** confirmado
**Archivos:** `AI-DISCLOSURE.md:9-11`, `AI-DISCLOSURE.es.md:10-12`

**Cita exacta EN:**
> Automated checks (builds, tests and repository conventions) run in CI on every push; they complement, not replace, human review.

**Cita exacta ES:**
> Las comprobaciones automatizadas (compilaciones, pruebas y convenciones del repositorio) se ejecutan en CI en cada push; complementan, pero no sustituyen, la revisión humana.

**Evidencia:** `ci.yml:3-7` dispara en push a `main`/`master` y en pull request. `readme-sync.yml:3-7`, `shortcut-check.yml:3-6`, `tray-tooltip-check.yml:3-6` y `smoke.yml:3-5` combinan push y PR. `ai-signature-check.yml:3-4` solo en PR; `translation-pr.yml:3-5` en `pull_request_target`. `release.yml:3-7` en tags `v*` y `workflow_dispatch`; `submit-winget.yml:3-6` en release publicada y dispatch; `verify-suite-icons.yml:3-13` en push a `main` con filtro de rutas, PR y dispatch.

**Propuesta de texto EN:**

```text
Automated checks (builds, tests and repository conventions) run in CI on pushes and pull requests, with release checks on version tags and submission checks on published releases. They complement, not replace, human review.
```

**Propuesta de texto ES:**

```text
Las comprobaciones automatizadas (compilaciones, pruebas y convenciones del repositorio) se ejecutan en CI con push y en pull request; las comprobaciones de release se ejecutan al etiquetar una versión y las de envío al publicar una release. Complementan, pero no sustituyen, la revisión humana.
```

**Riesgo:** la declaración pública sobre el proceso de verificación no describe los triggers reales.

---

### P-08 · La wiki de edición anuncia atajos con `Cmd` en una app de Windows

**Prioridad:** media
**Estado:** confirmado
**Archivos:** `Editing.md:52-53`, `Editing-es.md:52-53`

**Cita exacta EN:**
> | **Undo** | `Ctrl+Z` or `Cmd+Z` |
> | **Redo** | `Ctrl+Y`, `Cmd+Y`, or `Ctrl/Cmd+Shift+Z` |

**Cita exacta ES:**
> | **Deshacer** | `Ctrl+Z` o `Cmd+Z` |
> | **Rehacer** | `Ctrl+Y`, `Cmd+Y` o `Ctrl/Cmd+Mayús+Z` |

**Evidencia:** `README.md:448` y `README.es.md:448` solo anuncian `Ctrl+Z` / `Ctrl+Y`. `CyberViewer.html:71` muestra `Ctrl+Shift+Z` como alias de rehacer. `js/app.js:6978,6981` usa `ctrlKey || metaKey` y `shiftKey`, pero `package.json:71-85` solo genera destinos de Windows. El paquete no incluye atajos `Cmd` documentados.

**Propuesta de texto EN:**

```text
| Undo | Ctrl+Z |
| Redo | Ctrl+Y or Ctrl+Shift+Z |
```

**Propuesta de texto ES:**

```text
| Deshacer | Ctrl+Z |
| Rehacer | Ctrl+Y o Ctrl+Mayús+Z |
```

**Riesgo:** un usuario de Windows busca una tecla `Cmd` que no existe en su teclado.

---

### P-09 · Capturas: versión registrada 1.25.0 y caption divergente entre README y web

**Prioridad:** media
**Estado:** confirmado; la corrección necesita decisión de Carlos
**Archivos:** `_Website/docs/screenshots-log.md:32-33,62-67`, `cyberviewer.json:125-131`, `README.md:78-85`, `README.es.md:78-85`

**Cita exacta:**
> `| CyberViewer | Principal | EN | 1.25.0 | dark | 100% (1520x900) | 2026-11-28 | public/screenshots/cyberviewer/main-en.webp | ... |`
> `| CyberViewer | Audio | EN | 1.25.0 | dark | 100% (1520x900) | 2026-11-27 | public/screenshots/cyberviewer/audio-en.webp | ... |`

**Evidencia:** `releases/latest` es `v1.26.0`. `CHANGELOG.md:30` atribuye a 1.26.0 el ecualizador de diez bandas, y `audio-en.webp` muestra ese ecualizador abierto. Por tanto la versión registrada en el log no describe el contenido actual del archivo. Las ocho capturas existen en `docs/screenshots/` y en la web; las parejas ES muestran texto de interfaz en español (`Galería`, `Modificar`, `Aplicar a una copia`), correcto. La misma imagen principal tiene dos captions distintos: `README.md:80` dice "Multi-tab image viewer with folder thumbnail strip, lossless zoom canvas, quick editing toolbar, and metadata footer." y `cyberviewer.json:130` dice "Multi-tab media viewer with sidebar thumbnails, zoom and pan controls, editing tools and quick export." La inspección visual muestra pestañas, miniaturas, controles de ajustar y 1:1, iconos de edición y una barra de estado con zoom, dimensiones y tamaño.

**Propuesta de caption EN coherente en README y ficha web:**

```text
Multi-tab image viewer with a folder thumbnail strip, fit and 1:1 controls, quick editing icons and a status bar with zoom, dimensions and file size.
```

**Propuesta de caption ES:**

```text
Visor de imágenes multipestaña con tira de miniaturas de carpeta, controles de ajustar y 1:1, iconos de edición rápida y barra de estado con zoom, dimensiones y tamaño de archivo.
```

Decisión pendiente: regenerar y volver a validar las parejas contra 1.26.0, o corregir el registro del log a la build verificada real. El log es un registro histórico y la versión no aparece dentro de la imagen, así que ambas opciones son defendibles.

**Riesgo:** la ficha pública presenta capturas fechadas en una versión anterior y el mismo asset se describe de dos formas distintas.

---

### P-10 · La wiki explica mal qué regenera `i18n:sync`

**Prioridad:** baja
**Estado:** confirmado
**Archivos:** `Installation-and-Setup.md:87`, `Installation-and-Setup-es.md:87`

**Cita exacta EN:**
> `npm run i18n:sync` regenerates the runtime localization loader after changing `i18n/ui.json`.

**Cita exacta ES:**
> `npm run i18n:sync` regenera el cargador de localización en tiempo de ejecución después de cambiar `i18n/ui.json`.

**Evidencia:** `scripts/sync-i18n-ui.js:4-16,74-77` lee `i18n/locales/<code>.json` y escribe `i18n/ui.json`, `i18n/ui.js`, `i18n/menu.json` e `i18n/tray.js`. `README.md:368` y `README.es.md:368` ya lo describen bien.

**Propuesta de texto EN:**

```text
npm run i18n:sync regenerates i18n/ui.json, i18n/ui.js, i18n/menu.json and i18n/tray.js from i18n/locales/<code>.json. Edit the catalogs only.
```

**Propuesta de texto ES:**

```text
npm run i18n:sync regenera i18n/ui.json, i18n/ui.js, i18n/menu.json e i18n/tray.js desde i18n/locales/<code>.json. Edita solo los catálogos.
```

**Riesgo:** un colaborador edita un archivo generado y el siguiente sync sobrescribe su trabajo.

---

### P-11 · La wiki usa "Recent images" donde el menú dice "Recent files"

**Prioridad:** baja
**Estado:** confirmado
**Archivos:** `Viewing.md:345`, `Viewing-es.md:345`

**Cita exacta EN:**
> Access them from File > Recent images or File > Recent folders.

**Cita exacta ES:**
> Accede desde Archivo > Imágenes recientes o Archivo > Carpetas recientes.

**Evidencia:** `i18n/locales/en.json:370` define `menu_recent: "Recent files"` y `es.json:370` `"Archivos recientes"`. `File-Operations.md:24` y `File-Operations-es.md:24` ya usan los nombres correctos. `System-Tray.md:17` usa "Recent Files" para la bandeja, que es otro superficie.

**Propuesta de texto EN:**

```text
Access them from File > Recent files or File > Recent folders.
```

**Propuesta de texto ES:**

```text
Accede desde Archivo > Archivos recientes o Archivo > Carpetas recientes.
```

**Riesgo:** el usuario busca una entrada de menú inexistente.

---

## Ficha en `_Website`

Sección agrupada según lo solicitado. Todo lo aquí descrito es solo lectura: no se ha editado ningún archivo de `_Website`.

### P-12 · Stack de la ficha

**Prioridad:** baja
**Estado:** confirmado
**Archivo:** `src/data/apps/cyberviewer.json:9`

**Cita exacta:** `"stack": "Electron · JavaScript"`

**Evidencia:** `README.md:28,299` dice "Electron 45" y "Electron 45.3.0 + vanilla JavaScript"; `package.json:36` declara `"electron": "^45.3.0"`. `SUITE-I18N.md:14` describe CyberViewer como "Electron + vanilla JS".

**Propuesta exacta:**

```json
"stack": "Electron 45 · vanilla JavaScript"
```

El campo `stack` no está localizado: la misma cadena se usa en las versiones EN y ES de la ficha.

**Riesgo:** la ficha pública es menos precisa que el README y no nombra el modelo de UI.

### P-13 · "Isolated viewer" en descripción y features

**Prioridad:** media
**Estado:** confirmado
**Archivos:** `src/data/apps/cyberviewer.json:25,26,63`

**Cita exacta EN:**
> YouTube videos or playlists open in an isolated viewer.
> Watch YouTube videos or playlists in an isolated viewer

**Cita exacta ES:**
> los videos o listas de YouTube se abren en un visor aislado
> Mira videos o listas de YouTube en un reproductor aislado

**Evidencia:** misma que P-06. El tagline y `bannerTagline` de la ficha sí coinciden con el README en los dos idiomas, y `public/suite.json:128-134` replica el tagline sin deriva.

**Propuesta exacta EN:**

```text
Local videos play in media tabs, audio tracks share the same player, and YouTube videos or playlists play in the official embedded player inside a sandboxed view.
Watch YouTube videos or playlists in the official embedded player.
```

**Propuesta exacta ES:**

```text
Los videos locales se reproducen en pestañas de medios, las pistas de audio comparten el mismo reproductor y los videos o listas de YouTube se reproducen en el reproductor oficial incrustado en una vista aislada.
Mira videos o listas de YouTube en el reproductor oficial incrustado.
```

**Riesgo:** la descripción pública sugiere un visor propio donde hay una integración del reproductor oficial.

### P-14 · Licencia en la ficha

**Prioridad:** alta
**Estado:** confirmado
**Archivo:** `src/data/apps/cyberviewer.json:10`

**Cita exacta:** `"license": "GPLv3"`

**Evidencia:** `package.json:7` y `winget-locale.yaml:8` usan `GPL-3.0-only`. La API de GitHub devuelve `GPL-3.0`.

**Propuesta exacta:**

```json
"license": "GPL-3.0-only"
```

El campo `license` no está localizado: el identificador SPDX es el mismo en EN y ES.

**Riesgo:** la ficha pública usa un alias ambiguo frente al identificador SPDX del repositorio.

### P-15 · Estado de revisión de idiomas

**Prioridad:** media
**Estado:** confirmado
**Archivo:** `src/data/translation-status.json:13-19`

**Cita exacta:** `"languages": 6, "published": true, "nativeReview": "unspecified", "visualReview": "unspecified"`

**Evidencia:** los seis catálogos existen y los guards pasan, pero `nativeReview` no está marcado como aprobado. `suite-i18n.md:14` describe la implementación técnica, no una aprobación de hablantes nativos.

**Propuesta exacta, sin editar el archivo ahora:** mantener `nativeReview` como `unspecified` hasta que haya revisores, y reflejar la salvedad en la documentación visible según P-05. La fila de `suite-i18n.md` en `_Website` y la copia local `SUITE-I18N.md:14` deberían llevar la misma nota cuando se apruebe el texto.

```text
EN: German, French, Italian and Portuguese (Brazil) have complete catalogs but no native-speaker review yet.
ES: El alemán, el francés, el italiano y el portugués (Brasil) tienen catálogos completos, pero aún no han sido revisados por hablantes nativos.
```

**Riesgo:** una ficha que dice "seis idiomas" sin salvedad puede leerse como seis idiomas revisados por nativos.

### P-16 · Capturas

**Prioridad:** media
**Estado:** confirmado
**Archivos:** `docs/screenshots-log.md:32-33,62-67`, `src/data/apps/cyberviewer.json:125-175`, `public/screenshots/cyberviewer/*`

**Cita exacta:** las ocho filas de CyberViewer en el log registran `1.25.0`.

**Evidencia:** inspección visual de las ocho imágenes. `audio-en.webp` y `audio-es.webp` muestran espectro, forma de onda y ecualizador de diez bandas; `video-en.webp` muestra HUD, barra de progreso, volumen, ecualizador y fullscreen, con el selector de velocidad dentro del menú `…`; `adjust-en.webp` y `adjust-es.webp` muestran deslizadores, A/B y "Apply to a copy". Los alt de audio y ajustes son exactos. El alt de video dice "speed control" y "audio track equalizer toggle" sin precisar que ambos están en el menú `…`. El caption de la imagen principal diverge del README, según P-09.

**Propuesta exacta para el alt de video EN:**

```text
CyberViewer video playback view with the seek bar, volume, fullscreen and a more menu holding speed and audio equalizer controls
```

**Propuesta exacta para el alt de video ES:**

```text
Reproductor de vídeo de CyberViewer con barra de progreso, volumen, pantalla completa y un menú … con controles de velocidad y ecualizador de audio
```

**Riesgo:** un alt que nombra controles no visibles en la imagen reduce la precisión de la ficha para lectores de pantalla.

---

## WinGet: hallazgo documentado, sin propuesta de corrección

### P-17 · Manifiestos publicados y workflow de envío

**Prioridad:** informativa
**Estado:** confirmado
**Archivos:** `winget-installer.yaml:1-19`, `winget-locale.yaml:1-22`, `.github/workflows/submit-winget.yml:1-67`, `.github/workflows/release.yml:65-93,105`

**Cita exacta:**
> Download published release manifests
> `gh release download $release.tagName --repo $env:SOURCE_REPOSITORY --pattern 'CyberGems.CyberViewer*.yaml' --dir winget-pkg`

**Evidencia:** los assets de `v1.26.0` incluyen `CyberGems.CyberViewer.yaml`, `CyberGems.CyberViewer.installer.yaml`, `CyberGems.CyberViewer.locale.en-US.yaml` y `SHA256SUMS.txt`. `release.yml:65-93` genera y valida los manifiestos antes de crear el release, y `:105` los sube. `submit-winget.yml:3-6` reacciona a `release: published` y `workflow_dispatch`, `:22` filtra releases estables, `:52` descarga los manifiestos y `:60-66` mantiene un único PR mientras no exista `WINGET_PAT`. `AGENTS.md:331-337` describe el plan de fases por el que CyberViewer se arma solo después de CyberSnap.

También se observa que `winget-locale.yaml:12` describe YouTube como "isolated viewer" y que `:11` usa `Images, video and audio in one fast window for Windows`. Se documenta, pero no se propone cambio: toda corrección WinGet queda excluida hasta nueva orden. Por la misma razón no hay propuesta de texto EN/ES en este hallazgo.

**Riesgo:** si se añade el secreto `WINGET_PAT`, el workflow puede empezar a enviar manifiestos. Requiere decisión explícita de Carlos.

---

## Lo verificado como correcto

- **Licencia y manifiestos:** `LICENSE` es el texto canónico de 35.149 bytes y 674 líneas, con sha256 `3972dc9744f6499f...`. La API de GitHub devuelve `spdx_id: GPL-3.0`. `package.json:7` y `winget-locale.yaml:8` usan `GPL-3.0-only`. La divergencia está en el texto visible, no en los archivos de verdad.
- **Versión:** el badge dinámico de ambos README lee `package.json` desde `main` y enlaza `releases/latest`. No hay versión corriente fijada en README ni en las páginas de la wiki. `CHANGELOG.md:5-23` mantiene el trabajo i18n en `[Unreleased]`; las versiones solo aparecen en secciones históricas y en el log de capturas. La plantilla de release usa marcadores `{{VERSION}}`, `{{VERSION_NUM}}` y hashes.
- **Idiomas:** seis catálogos en `i18n/locales/`, seis entradas en `i18n/languages.js` con `auto`, seis `installerLanguages` y selector NSIS activo. `npm run i18n:check` pasa con 1017 claves ui, 53 menu y 25 tray. `npm run installer:check` pasa con LCID 1033, 3082, 1031, 1036, 1040 y 1046. Los artefactos generados están sincronizados.
- **Ajustes:** `Settings.md` y `Settings-es.md` ya describen la opción Automático y las seis pestañas. La ruta `Configuración > Sistema > ...` coincide con los catálogos.
- **Contenido de las guías:** formatos admitidos, pestañas, restauración de sesión, copias, atajos, menú de bandeja y reproductor oficial en las secciones detalladas de `Viewing` coinciden con el código y el README.
- **Capturas:** los ocho PNG existen en `docs/screenshots/` y sus equivalentes WebP en la web. Los pares ES muestran texto de interfaz en español. Los alt de audio y ajustes describen exactamente lo visible.
- **Ficha web:** tagline y bannerTagline EN/ES coinciden con los README. `assets/suite/suite.json` y `public/suite.json` tienen el mismo tagline de CyberViewer.
- **Checks:** combined status vacío, por lo que se usaron check-runs. Ocho checks en verde y uno en rojo, detallado en P-03.

---

## Decisiones pendientes

1. **P-03:** ¿se conserva `Ctrl+I` y se anuncia como alias documental, o se retira el handler? Mientras tanto `main` sigue con un check rojo.
2. **P-04:** ¿se mantiene un resumen neutral en la plantilla entre releases o se exige reescribirla solo al etiquetar?
3. **P-05 y P-15:** ¿se añade la salvedad de revisión nativa pendiente para alemán, francés, italiano y portugués (Brasil) en la wiki, en `SUITE-I18N.md` y en la ficha web? Esta última no se tocará sin autorización explícita.
4. **P-09 y P-16:** ¿se regeneran las capturas contra 1.26.0 o se corrige el registro histórico del log?
5. **WinGet:** se mantiene sin cambios hasta nueva orden, incluida la frase "isolated viewer" de `winget-locale.yaml`.

---

## Lo que necesito de ti

Autoriza por escrito qué grupos quieres que aplique en una siguiente tarea. La propuesta mínima sería P-01, P-02, P-05, P-06, P-07, P-08, P-10 y P-11 en repo y wiki, con sus pares EN/ES en el mismo commit por repositorio. P-03, P-04 y P-09 necesitan además una decisión de producto. La ficha de `_Website` solo se tocaría si lo pides explícitamente en otra tarea.

No he aplicado correcciones, no he abierto la app y no he tocado `_Website`, la wiki ni `AGENTS.md`.

## Propuestas

1. Aplicar el paquete de correcciones documentales EN/ES aprobado en CyberViewer y su wiki, y dejar los checks de CI verdes resolviendo antes P-03.
2. En una tarea separada, regenerar o validar las capturas de 1.26.0 y actualizar la ficha web con el texto acordado, sin tocar `published`, `suite.json` ni `assets`.
