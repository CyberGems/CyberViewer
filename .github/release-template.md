<p align="center">
  <img src="https://raw.githubusercontent.com/CyberGems/CyberViewer/main/assets/icon.png" width="120" alt="CyberViewer">
</p>

## 🖼️ CyberViewer {{VERSION}}: Release Notes

### 🚀 What's new in this release

<!-- IMPORTANT FOR AGENTS & MAINTAINERS: Always rewrite this entire section and highlights with the ACTUAL release notes for this specific new version before tagging. NEVER leave or copy previous version notes! Use 25-45 words for the summary, lead with user-facing changes, and do not repeat the app name or version. Keep the Spanish mirror inside the details block in sync: translate the summary and rewrite the highlights. -->
<!-- COVERAGE: list every commit since the previous tag before drafting. Give every user-facing change at least one highlight and group related commits into one. Skip internal refactors, CI, tests and dependency bumps with no visible effect; keep small visible fixes such as copy, tooltips, shortcuts, themes, icons, spacing, stability and perceptible performance. Review the draft if 15+ user-facing commits produce fewer than 6 highlights, or 40+ total commits fewer than 8. Patch releases may have 1-3 highlights or a plain maintenance-only note. -->
<!-- changelog-summary:start -->
Six interface languages and a six-language installer, an MP3 tag editor with cover art, streamed audio waveforms, configurable cache limits with oldest-first pruning, a first-run onboarding wizard and hardened local security round out this release.
<!-- changelog-summary:end -->

> **New to CyberViewer?** A fast Windows media viewer for images, video and audio, with on-the-spot edits, tabs, favorites, slideshows, and a session that reopens where you left it.

---

### ✨ Key Features & Highlights

- **Six languages, everywhere**: The interface, the language picker (with an Automatic option) and the NSIS installer ship English, Spanish, German, French, Italian and Portuguese (Brazil).
- **MP3 tag editor**: Edit tags and cover art from Properties, with drag-and-drop, paste, export, and safer saves that preserve ID3v1 and resume playback.
- **Audio and waveforms**: Stream large MP3s, recover damaged audio, keep waveforms across restarts, and set cache limits with oldest-first pruning.
- **First-run onboarding**: A guided wizard introduces the app and its main flows, and the tray pin reminder gains an animated guide.
- **Interface polish**: Keyboard-accessible context menus, a roomier shortcuts popover, hover auto-reveal for clipped tabs, and a CyberClock-style sidebar grip.
- **Security**: Stricter local CSPs, an external-link allowlist, blocked in-window navigation and tighter IPC file handling.

<details>
<summary><b>🇪🇸 Ver notas de la versión en Español</b></summary>

### 🚀 Novedades de esta versión

Seis idiomas de interfaz y un instalador en seis idiomas, un editor de etiquetas MP3 con carátulas, formas de onda de audio en streaming, límites de caché configurables con depuración de lo más antiguo, un asistente de primer inicio y seguridad local reforzada completan esta versión.

> **¿Nuevo en CyberViewer?** Un visor de medios rápido para Windows (imágenes, vídeo y audio), con edición al instante, pestañas, favoritos, pases de diapositivas y una sesión que reabre donde la dejaste.

---

### ✨ Novedades destacadas

- **Seis idiomas en todas partes**: La interfaz, el selector de idioma (con opción Automático) y el instalador NSIS incluyen inglés, español, alemán, francés, italiano y portugués (Brasil).
- **Editor de etiquetas MP3**: Edita etiquetas y carátulas desde Propiedades, con arrastrar y soltar, pegar, exportar y guardados más seguros que conservan ID3v1 y reanudan la reproducción.
- **Audio y formas de onda**: Reproduce MP3 grandes en streaming, recupera audio dañado, conserva las formas de onda entre reinicios y ajusta límites de caché depurando lo más antiguo.
- **Primer inicio**: Un asistente guiado presenta la app y sus flujos principales, y el recordatorio de anclaje a la bandeja gana una guía animada.
- **Pulido de interfaz**: Menús contextuales accesibles por teclado, un panel de atajos más amplio, revelado automático de pestañas recortadas y un asa lateral al estilo CyberClock.
- **Seguridad**: CSP locales más estrictas, lista permitida de enlaces externos, navegación bloqueada dentro de la ventana y manejo de archivos por IPC más cerrado.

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

*Crafted with precision by [CyberGems](https://cybergems.org) · 🇺🇸 Support the project: [Donate](https://cybergems.org/donate) · 🇪🇸 Apoya el proyecto: [Donar](https://cybergems.org/donate)*
