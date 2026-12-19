# CyberViewer shell extension

Adds one item to the classic Windows Explorer right-click menu for image files:
a thumbnail of the file plus a label. Clicking it opens the file in CyberViewer.

This is what HoneyView does, and it works the same way: a native COM DLL loaded
into `explorer.exe`, drawing an owner-drawn menu item with GDI.

## Why a native DLL

Electron cannot host a shell extension. Explorer loads context-menu handlers
in-process, so the handler must be a native COM server with a stable ABI. The
Electron app is the *target* of the menu item, not part of the handler.

## Windows 11

The modern Windows 11 context menu only shows `IExplorerCommand` handlers
registered through a package manifest (MSIX or sparse package), and it does not
support arbitrary owner-drawn content. On Windows 11 this handler appears under
**Show more options**, which is the classic menu. On Windows 10 it appears
directly in the right-click menu.

## Files

| File | Purpose |
| --- | --- |
| `CyberViewerShellExt.cpp` | The handler: `IShellExtInit` + `IContextMenu3` |
| `CyberViewerShellExt.def` | Exports for `regsvr32` and COM activation |
| `CyberViewerShellExt.rc` | Embeds the app icon as resource ID 1 |
| `app.ico` | Copy of `assets/icon.ico` for the resource compiler |
| `test-harness.cpp` | Exercises the handler through COM without Explorer |

## Build

```
npm run shell-ext:build
```

Requires Visual Studio Build Tools with the C++ x64 workload. The output is
`native/shell-ext/build/CyberViewerShellExt.dll` (about 200 KB, statically
linked CRT, so it has no redistributable dependency inside Explorer).

`/utf-8` is required: the label strings contain non-ASCII characters and MSVC
otherwise reads the source in the system code page, which mangles them.

`package.json` ships that DLL through `extraResources`, so it lands in
`resources\` inside the installed app.

## Verify

```
npm run shell-ext:check
```

Fails when the DLL is missing, truncated, not a PE image, older than its source,
or absent from `extraResources`. CI and the release workflow run it before
packaging: without the DLL the installer silently loses the preview menu.

## Test

```
npm run shell-ext:build
# then, from native/shell-ext/build:
test-harness.exe CyberViewerShellExt.dll <path-to-an-image> [out.png] [invoke]
```

The harness checks class registration, `IShellExtInit` with a real file, that
`QueryContextMenu` adds exactly one owner-drawn item, that the measure and draw
messages produce a non-empty item with visible pixels, that a missing file adds
nothing, and (with the `invoke` argument) that `InvokeCommand` actually launches
the app. The optional PNG path saves the rendered item so a human can look at
the layout.

The harness cannot check the aspect-dependent preview size: on some Windows
images (the CI runners among them) the shell returns a generic square icon for
any file, so the measured item is the same whatever the image. Check the layout
by eye with the optional PNG path on a real desktop instead.

The `invoke` check is the one that was missing when a click silently did
nothing: the handler returned `E_FAIL` because it could not locate
`CyberViewer.exe`. Always run it after touching the resolution logic.

## Rebuilding while Explorer has the DLL loaded

Explorer keeps the DLL mapped after the first right-click, so the linker cannot
overwrite it. Windows still allows renaming a loaded DLL, so:

```
Rename-Item CyberViewerShellExt.dll CyberViewerShellExt.old.dll
npm run shell-ext:build
```

The stale `.old.dll` disappears on the next Explorer restart. Do not restart
Explorer just to free the file: renaming is enough and does not disturb the
user's desktop.

## Registration

Per-user under `HKCU`, no elevation:

- `Software\Classes\CLSID\{7F3C9A21-5D84-4E6B-9A17-C2D8E4F60123}`
- `Software\Classes\SystemFileAssociations\.<ext>\shellex\ContextMenuHandlers\CyberViewer`

Registered per image extension rather than under `*`, so the DLL is only loaded
into Explorer for files it can actually preview.

`build/installer.nsh` writes these keys during install and removes them on
uninstall. `regsvr32 CyberViewerShellExt.dll` and `regsvr32 /u` do the same
thing by hand, which is how you register a development build.

## How the preview is produced

1. `IShellItemImageFactory::GetImage` first. This reuses whatever codecs
   Explorer already has, including installed WebP/AVIF extensions, and hits the
   thumbnail cache.
2. `IWICImagingFactory` as a fallback, decoding and scaling to a 32bpp DIB.

The item is laid out vertically: a label row (the app icon plus the text) on
top, the thumbnail below filling the full item width. The thumbnail gets the
whole width because a wide image reads far better than one squeezed into a
column beside text.

The preview targets 320 px of width at 96 DPI (scaled with the monitor DPI). It
widens up to 480 px when the menu contains a longer entry, and takes its height
from the image's aspect ratio, capped at 120 px: a square or tall image is never
taller than the wide ones already look. Sizing the item to the drawn image
instead of a fixed box is what keeps a panoramic image from leaving an empty
band above and below it.

The preview is loaded on the first `WM_MEASUREITEM`, not while the menu is being
built: only then is the whole menu known, so the thumbnail can be sized to it.
Measure always precedes draw, so the item is never painted empty.

The label follows the app's language setting; see [Label language](#label-language).

## Finding the app executable

`InvokeCommand` has to launch `CyberViewer.exe`. The installed layout matters
here: `extraResources` puts the DLL in `resources\`, one level below the
executable, not beside it. Resolution order:

1. Beside the DLL, then one directory up (the installed case).
2. The `open` command of an image ProgID, under HKCU then HKLM.
3. `App Paths\CyberViewer.exe`, under HKCU then HKLM.
4. The electron-builder install locations: `%LOCALAPPDATA%\Programs\CyberViewer`,
   `%ProgramFiles%\CyberViewer`, `%ProgramFiles(x86)%\CyberViewer`.

If none resolves, the handler shows a message box instead of failing silently.
A click that does nothing reads as a broken app, and that is exactly the bug
this replaced.

## Label language

The label follows the app's own language setting, not the Windows UI language.
The app already writes its localized verb ("Ver con CyberViewer") into the
registry, and this item sits in the same menu: two entries in two languages read
as a bug.

The app publishes the resolved language in
`HKCU\Software\CyberViewer\ContextMenu`, value `Lang`, re-registering whenever the
setting changes. The handler reads that value. When it is missing (the app never
ran, or a development build), the handler falls back to the Windows UI language.

`build/installer.nsh` writes the same marker from the installer language, so the
item is correct from the first right-click, before the app has ever run.

## Keeping it in sync

The extension list lives in two places and both must change together:

- `kImageExtensions` in `CyberViewerShellExt.cpp`
- the `WriteRegStr`/`DeleteRegKey` lines in `build/installer.nsh`

## Risk

The DLL runs inside `explorer.exe`. A crash takes the desktop with it. Rules for
any change here:

- Never let an exception cross a COM boundary.
- Never block the UI thread for long: the thumbnail load happens during menu
  construction, so it must stay fast.
- Fail closed: if anything is wrong, add no menu item rather than a broken one.
