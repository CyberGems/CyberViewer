<p align="center">
  <img src="https://raw.githubusercontent.com/CyberGems/CyberViewer/main/assets/icon.png" width="120" alt="CyberViewer">
</p>

## 🖼️ CyberViewer {{VERSION}}: Release Notes

### 🚀 What's new in this release

<!-- IMPORTANT FOR AGENTS & MAINTAINERS: Always rewrite this entire section and highlights with the ACTUAL release notes for this specific new version before tagging. NEVER leave or copy previous version notes! Use 25-45 words for the summary, lead with user-facing changes, and do not repeat the app name or version. Keep the Spanish mirror inside the details block in sync: translate the summary and rewrite the highlights. -->
<!-- COVERAGE: list every commit since the previous tag before drafting. Give every user-facing change at least one highlight and group related commits into one. Skip internal refactors, CI, tests and dependency bumps with no visible effect; keep small visible fixes such as copy, tooltips, shortcuts, themes, icons, spacing, stability and perceptible performance. Review the draft if 15+ user-facing commits produce fewer than 6 highlights, or 40+ total commits fewer than 8. Patch releases may have 1-3 highlights or a plain maintenance-only note. -->
<!-- changelog-summary:start -->
Audio gains a reactive Prism visualizer, smoother Tunnel and Oscilloscope motion, and a full ten-band equalizer for local media. Image editing adds bounded Undo/Redo and optional rotation autosave, while tabs, YouTube playback, tooltips, and modal backdrops receive broad polish.
<!-- changelog-summary:end -->

> **New to CyberViewer?** A fast Windows media viewer for images, video and audio, with on-the-spot edits, tabs, favorites, slideshows, and a session that reopens where you left it.

---

### ✨ Key Features & Highlights

- **More reactive audio visuals**: Prism joins the visualizers, Tunnel and Oscilloscope smooth their motion, and Spectrum, Matrix and Terrain expand into the space above the caption. Picker tooltips stay close to their arrows.
- **Ten-band equalizer**: Local audio and video share a translucent DSP panel with preamp, limiter, presets, reusable custom mixes, reset and bypass. YouTube stays outside the processing path.
- **Sidebar audio polish**: Background cover scans refresh every affected card, and file-name marquees start only when the caption actually overflows.
- **Smarter tab placement**: Explicit opens and reopened tabs honor the insert-beside-active preference. Repeated files get independent tabs by default, without rapid-activation races.
- **Close duplicate tabs**: The tab strip and tab context menu close one tab per duplicate group, with a themed divider separating the action.
- **Tab strip refinements**: Wheel scrolling is smooth, tooltips use structured icon rows, and collapsed-sidebar markers restore correctly at launch.
- **External image updates**: Focus-based change detection catches edits made by other applications without background polling, so stale images can be reloaded.
- **Image Undo and Redo**: Bounded per-tab history covers pixel edits and rotations through toolbar buttons and keyboard shortcuts, with strict memory limits.
- **Rotation choices**: Preview-and-save remains the default, with optional autosave, rotate-to-copy, compact actions and unobstructed feedback. Export limitations are documented.
- **Stable YouTube layers**: Playback and the thumbnail poster stay visible and stable behind menus, Settings and dialogs, within the official embedded player.
- **Adjustable modal backdrops**: Settings → Appearance controls opacity from 40% to 95%, keeping general, Settings, About and video-confirmation backdrops proportional in every theme.
- **Playback and tooltip fixes**: Unavailable audio controls match disabled icons and explain their state. Menus fit short windows, tooltips hide behind context menus, arrows align and sidebar paths appear in full.
- **Portable data beside the app**: Settings, sessions, backups and cache travel in a `data` folder next to the portable executable.
- **Workflow polish**: The Open dialog remembers its last folder, `Alt+O` opens folders, About and Help gain a hybrid GitHub star action, and session-saved pasted images skip unnecessary close warnings.
- **Release and documentation**: Downloads include `SHA256SUMS.txt` and clearer VirusTotal guidance, while both READMEs gain bilingual screenshots and updated media documentation.

<details>
<summary><b>🇪🇸 Ver notas de la versión en Español</b></summary>

### 🚀 Novedades de esta versión

El audio añade el visualizador reactivo Prism, movimiento más suave en Túnel y Osciloscopio y un ecualizador de diez bandas para medios locales. La edición de imágenes incorpora Deshacer/Rehacer limitado y autoguardado opcional, mientras pestañas, reproducción de YouTube, tooltips y fondos de modales reciben mejoras.

> **¿Nuevo en CyberViewer?** Un visor de medios rápido para Windows (imágenes, vídeo y audio), con edición al instante, pestañas, favoritos, pases de diapositivas y una sesión que reabre donde la dejaste.

---

### ✨ Novedades destacadas

- **Visuales de audio más reactivos**: Prism se une a los visualizadores, Túnel y Osciloscopio suavizan su movimiento, y Spectrum, Matrix y Terrain ocupan el espacio sobre el rótulo. Los tooltips del selector quedan cerca de sus flechas.
- **Ecualizador de diez bandas**: El audio y video locales comparten un panel DSP semitransparente con preamplificación, limitador, preajustes, mezclas personalizadas reutilizables, reinicio y bypass. YouTube queda fuera del procesamiento.
- **Pulido del audio en la barra lateral**: Los escaneos de carátulas en segundo plano actualizan todas las tarjetas afectadas y los nombres se desplazan solo cuando el rótulo desborda de verdad.
- **Colocación inteligente de pestañas**: Las aperturas explícitas y las pestañas reabiertas respetan la preferencia de insertarlas junto a la activa. Los archivos repetidos usan pestañas independientes por defecto, sin competencias al activarlos rápidamente.
- **Cerrar pestañas duplicadas**: La fila de pestañas y su menú contextual cierran una pestaña por cada grupo duplicado, con un divisor temático que separa la acción.
- **Refinamientos de la fila de pestañas**: La rueda se desplaza con suavidad, los tooltips usan filas de iconos estructuradas y los indicadores de barra lateral contraída se restauran correctamente al iniciar.
- **Imágenes actualizadas externamente**: La detección al recuperar el foco capta los cambios de otras aplicaciones sin sondeos en segundo plano, para recargar imágenes obsoletas.
- **Deshacer y Rehacer en imágenes**: El historial limitado por pestaña cubre cambios de píxeles y rotaciones mediante botones y atajos de teclado, con límites estrictos de memoria.
- **Opciones de rotación**: La vista previa y el guardado siguen siendo el comportamiento por defecto, con autoguardado opcional, rotación a una copia, acciones compactas y avisos que no tapan controles. Los límites de exportación están documentados.
- **Capas estables de YouTube**: La reproducción y la miniatura de fondo permanecen visibles y estables detrás de menús, Configuración y diálogos, dentro del reproductor oficial incrustado.
- **Fondos de modales ajustables**: Configuración → Apariencia controla la opacidad del 40% al 95% y mantiene proporciones coherentes entre los fondos generales, de Configuración, Acerca de y confirmaciones de video en todos los temas.
- **Correcciones de reproducción y tooltips**: Los controles de audio no disponibles coinciden con los iconos deshabilitados y explican su estado. Los menús caben en ventanas bajas, los tooltips se ocultan tras menús contextuales, las flechas quedan alineadas y la barra lateral muestra rutas completas.
- **Datos portátiles junto a la app**: La configuración, las sesiones, los respaldos y la caché viajan en una carpeta `data` junto al ejecutable portátil.
- **Pulido del flujo de trabajo**: El diálogo Abrir recuerda su última carpeta, `Alt+O` abre carpetas, Acerca de y Ayuda añaden una acción híbrida de estrella de GitHub, y las imágenes pegadas guardadas en sesión evitan avisos de cierre innecesarios.
- **Release y documentación**: Las descargas incluyen `SHA256SUMS.txt` y una explicación más clara de VirusTotal, mientras ambos README añaden capturas bilingües y documentación de medios actualizada.

### ℹ️ Antes de instalar

- **Windows:** esta versión aún no está firmada digitalmente. SmartScreen puede avisar antes de ejecutarla: **Más información › Ejecutar de todas formas**. Cuando Smart App Control está activado, Windows rechaza programas sin firmar; consulta la [política de firma de código](https://github.com/CyberGems/.github/blob/main/CODE_SIGNING.md). Verifica la descarga con los checksums SHA256 que aparecen más abajo.

</details>

---

### ℹ️ Before you install

- **Windows:** this release is not code-signed yet. SmartScreen may ask before it runs: **More info › Run anyway**. Where Smart App Control is on, Windows refuses unsigned programs; see the [code signing policy](https://github.com/CyberGems/.github/blob/main/CODE_SIGNING.md). Verify the download with the SHA256 checksums below.

---

### 📦 Downloads & Packages

> ⬇️ **Direct download:** click a file name to download it now. Same files as in **Assets** at the bottom of this page.

| File | Description | Platform |
| :--- | :--- | :--- |
| **[`CyberViewer-Setup-{{VERSION_NUM}}.exe`](https://github.com/CyberGems/CyberViewer/releases/download/{{VERSION}}/CyberViewer-Setup-{{VERSION_NUM}}.exe)** | 🚀 **Recommended Installer** (NSIS setup with Start Menu and Desktop shortcuts) | Windows 10 / 11 (x64) |
| **[`CyberViewer-Portable-{{VERSION_NUM}}.exe`](https://github.com/CyberGems/CyberViewer/releases/download/{{VERSION}}/CyberViewer-Portable-{{VERSION_NUM}}.exe)** | 📦 **Portable Build** (no installation required) | Windows 10 / 11 (x64) |

The `latest.yml` and `.blockmap` files support the in-app update workflow and are not intended for direct download.

---

### 🔐 VirusTotal and SHA256

> 🇺🇸 🛡️ The report opens on VirusTotal and does not download anything. Sometimes one or two antivirus providers flag a safe file while the rest clear it; that is usually a false alarm. Our software is threat-free and the [source code is public](https://github.com/CyberGems/CyberViewer), so anyone can check it. Compare the SHA-256 below with your download and use only the links on this page.
> 🇪🇸 🛡️ El informe se abre en VirusTotal y no descarga nada. A veces uno o dos proveedores de antivirus marcan un archivo seguro como amenaza, mientras los demás lo dan por limpio; suele ser una falsa alarma. Nuestro software está libre de amenazas y el [código es público](https://github.com/CyberGems/CyberViewer), cualquiera puede comprobarlo. Compara el SHA-256 de abajo con tu descarga y usa solo los enlaces de esta página.

**Installer**: [View VirusTotal report](https://www.virustotal.com/gui/file/{{INSTALLER_HASH}})

```text
{{INSTALLER_HASH}}
```

**Portable**: [View VirusTotal report](https://www.virustotal.com/gui/file/{{PORTABLE_HASH}})

```text
{{PORTABLE_HASH}}
```

The checksums are also available as a downloadable [SHA256SUMS.txt](https://github.com/CyberGems/CyberViewer/releases/download/{{VERSION}}/SHA256SUMS.txt).

---

📜 **Full changelog:** browse every version in [CHANGELOG.md](https://github.com/CyberGems/CyberViewer/blob/main/CHANGELOG.md).

*Crafted with precision by [CyberGems](https://cybergems.org)*
