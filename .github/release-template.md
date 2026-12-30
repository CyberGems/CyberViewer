<p align="center">
  <img src="https://raw.githubusercontent.com/CyberGems/CyberViewer/main/assets/icon.png" width="120" alt="CyberViewer">
</p>

## 🖼️ CyberViewer {{VERSION}}: Release Notes

### 🚀 What's new in this release

<!-- IMPORTANT FOR AGENTS & MAINTAINERS: Always rewrite this entire section and highlights with the ACTUAL release notes for this specific new version before tagging. NEVER leave or copy previous version notes! Use 25-45 words for the summary, lead with user-facing changes, and do not repeat the app name or version. Keep the Spanish mirror inside the details block in sync: translate the summary and rewrite the highlights. -->
<!-- COVERAGE: list every commit since the previous tag before drafting. Give every user-facing change at least one highlight and group related commits into one. Skip internal refactors, CI, tests and dependency bumps with no visible effect; keep small visible fixes such as copy, tooltips, shortcuts, themes, icons, spacing, stability and perceptible performance. Review the draft if 15+ user-facing commits produce fewer than 6 highlights, or 40+ total commits fewer than 8. Patch releases may have 1-3 highlights or a plain maintenance-only note. -->
<!-- LENGTH: GitHub cuts release bodies around 10,000 characters on the releases list page and can split a link or table there, so keep this rendered body under 9,700 characters. `node .github/scripts/validate-release-summary.mjs` enforces it. -->
<!-- changelog-summary:start -->
Context menus gain a header action strip with keyboard access and letter accelerators, the Home Recents panel lists closed tabs with per-list clearing, folder sorting arrives in the sidebar, and the Explorer preview, tray and tooltips are refined.
<!-- changelog-summary:end -->

> **New to CyberViewer?** A fast Windows media viewer for images, video and audio, with on-the-spot edits, tabs, favorites, slideshows, and a session that reopens where you left it.

---

### ✨ Key Features & Highlights

**New features**

- 🖱️ **Context menu action strip**: Every file-backed menu opens with four short actions (Copy, Properties, Favorite, Delete and their per-menu equivalents), the entries they repeat are gone from the lists, and tab titles truncate on the base while keeping the extension.
- ⌨️ **Keyboard menus**: Shift+F10 or the Menu key opens the context menu anywhere, arrows, Home/End, Enter and Escape move through it, and the letter badges on the strip run the actions.
- 🕘 **Home Recents and closed tabs**: A Closed tab lists recently closed tabs and reopens the chosen one, each list clears on its own after an inline confirmation, and Interface can hide the whole panel.

**Improvements**

- 📑 **Tab strip**: The new-tab button follows the tabs while it fits, anchors beside the edge chevrons as soon as it would be clipped, returns when tabs close, and duplicate tabs get their own icon.
- 🔃 **Folder order**: Sort the sidebar and navigation by name, modified, created, size or type, ascending or descending.
- 🔔 **Tray**: Three recent files in the tray card, a tooltip that follows the active theme, and Keyboard shortcuts in the Help menu.
- ⚙️ **Settings and shortcuts**: Search every settings tab, read a short description per tab, see controls in normal case, and search the shortcuts guide.
- ✨ **Polish**: Tooltips stay inside the window and the sidebar panel, the viewer bubble is fully opaque, and Hide from this session is gone.

**Fixes**

- 🖱️ **Explorer preview**: The shell preview entry is sized to the image aspect and capped at the menu height.

<details>
<summary><b>🇪🇸 Ver notas de la versión en Español</b></summary>

### 🚀 Novedades de esta versión

Los menús contextuales ganan una franja de acciones con acceso por teclado y letras aceleradoras, el panel de Recientes de Inicio lista pestañas cerradas con limpieza por lista, llega el orden de carpetas a la barra lateral y se pulen la vista previa del Explorador, la bandeja y los tooltips.

> **¿Nuevo en CyberViewer?** Un visor de medios rápido para Windows (imágenes, vídeo y audio), con edición al instante, pestañas, favoritos, pases de diapositivas y una sesión que reabre donde la dejaste.

---

### ✨ Novedades destacadas

**Funciones nuevas**

- 🖱️ **Franja de acciones en menús**: Cada menú de archivo se abre con cuatro acciones cortas (Copiar, Propiedades, Favorito, Eliminar y sus equivalentes), las entradas repetidas desaparecen de las listas y los títulos de pestaña se truncan en la base conservando la extensión.
- ⌨️ **Menús por teclado**: Shift+F10 o la tecla Menú abren el menú contextual en cualquier superficie, las flechas, Inicio/Fin, Intro y Escape lo recorren, y las insignias de letra de la franja ejecutan las acciones.
- 🕘 **Recientes de Inicio y pestañas cerradas**: Una pestaña Cerradas lista las pestañas cerradas hace poco y reabre la elegida, cada lista se limpia por separado tras una confirmación inline, e Interfaz puede ocultar el panel completo.

**Mejoras**

- 📑 **Franja de pestañas**: El botón de nueva pestaña sigue a las pestañas mientras cabe, se ancla junto a las flechas en cuanto se recortaría, regresa al cerrar pestañas y las duplicadas tienen su propio icono.
- 🔃 **Orden de carpetas**: Ordena la barra lateral y la navegación por nombre, modificación, creación, tamaño o tipo, ascendente o descendente.
- 🔔 **Bandeja**: Tres archivos recientes en la tarjeta de la bandeja, un tooltip que sigue el tema activo y Atajos de teclado en el menú Ayuda.
- ⚙️ **Configuración y atajos**: Busca en todas las pestañas de configuración, lee una descripción breve por pestaña, ve los controles en caja normal y busca en la guía de atajos.
- ✨ **Pulido**: Los tooltips permanecen dentro de la ventana y del panel lateral, la burbuja del visor es totalmente opaca y Ocultar de esta sesión desaparece.

**Correcciones**

- 🖱️ **Vista previa del Explorador**: La entrada del menú del Explorador se ajusta a la proporción de la imagen y se limita a la altura del menú.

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
