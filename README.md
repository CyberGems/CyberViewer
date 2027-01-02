<p align="center">
  English · <a href="./README.es.md">Español</a>
</p>

<p align="center">
  <a href="https://cybergems.org/apps/cyberviewer/">
    <img src="https://cybergems.org/banners/cyberviewer.png" alt="Images, video and audio in one viewer" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/CyberGems/CyberViewer/releases/latest"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FCyberGems%2FCyberViewer%2Fmain%2Fpackage.json&query=%24.version&prefix=%20Download%20v&suffix=%20&style=for-the-badge&label=&labelColor=0891B2&color=0891B2" alt="Download Latest Release" /><img src="https://img.shields.io/badge/Windows_10%2F11_(64--bit)-2563EB?style=for-the-badge" alt="Windows 10/11 (64-bit)" /></a>
  &nbsp;<a href="https://github.com/CyberGems/CyberViewer/releases"><img src="https://img.shields.io/badge/All_releases-30363D?style=for-the-badge&logo=github&logoColor=white" alt="All Releases" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--only-1F2428.svg?style=flat-square&color=334155" alt="License" />&nbsp;
  <img src="https://img.shields.io/badge/Platform-Windows_10%2F11-1F2428.svg?style=flat-square&color=334155" alt="Platform" />&nbsp;
  <img src="https://img.shields.io/badge/Electron-45-1F2428.svg?style=flat-square&logo=electron&logoColor=white&color=334155" alt="Electron" />&nbsp;
  <a href="https://github.com/CyberGems/CyberViewer/wiki"><img src="https://img.shields.io/badge/Wiki-Documentation-1F2428?style=flat-square&logo=gitbook&logoColor=white&color=334155" alt="Wiki" /></a>&nbsp;
  <a href="https://github.com/CyberGems/CyberViewer/blob/main/CHANGELOG.md"><img src="https://img.shields.io/badge/Changelog-1F2428?style=flat-square&color=334155" alt="Changelog" /></a>
</p>

---

<div align="center">

### Browse images, video and audio in one fast window, with fixes that keep you there.

</div>

<p align="center">
  <a href="https://cybergems.org/apps/cyberviewer/">
    <img src="https://cybergems.org/featured/cyberviewer-en.webp" alt="CyberViewer featured desktop preview" width="840" />
  </a>
</p>

---

## 📑 Table of Contents

- [👋 Introduction](#-introduction)
- [🖼️ Screenshots](#️-screenshots)
- [🎯 Why CyberViewer?](#-why-cyberviewer)
- [✨ Key Features](#-key-features)
- [⬇️ Installation](#️-installation)
- [🧭 Using the App](#-using-the-app)
- [🛠️ Tech Stack & Architecture](#️-tech-stack--architecture)
- [⌨️ Keyboard Shortcuts](#️-keyboard-shortcuts)
- [⭐ Give CyberViewer a Star](#-give-cyberviewer-a-star)
- [❤️ Donate](#️-donate)
- [📄 License](#-license)
- [❓ FAQ](#-faq)
- [🔗 See also](#-see-also)

<details>
<summary><strong>🔗 Related links (outside this README)</strong></summary>

- 🌐 [CyberViewer on the web](https://cybergems.org/apps/cyberviewer/) — overview, download and SmartScreen guide
- 📚 [Documentation & FAQ — Wiki](https://github.com/CyberGems/CyberViewer/wiki) — troubleshooting and deep-dives
- 💾 [Releases](https://github.com/CyberGems/CyberViewer/releases) — installers, portable builds and changelog
- 🟣 [CyberGems suite](https://github.com/CyberGems) — all open-source apps

</details>

---

## 👋 Introduction

Open a photo, a video or an audio track and it appears in the same window, at full size, in seconds. Images stay sharp at any zoom and can be cropped, rotated, resized, flipped or color-corrected on the spot; video plays in media tabs beside them, with speed control, repeat and frame previews on the progress bar; audio shares the same player, shortcuts and position restore. Tabs, favorites and recent items keep your work within reach, and any folder can become a fullscreen slideshow; turn on *Restore previous session* and the whole workspace reopens after a restart. When an image is ready, copy it, print it, export it to PDF or set it as your wallpaper — no full editor required. Your settings and favorites are backed up on a schedule to the folder you pick, so a reinstall doesn't cost you your setup. Built with **Electron 45** and **vanilla JavaScript**.

*Free and open source (SPDX: GPL-3.0-only). CyberViewer adds no advertising or analytics. Optional YouTube playback connects to YouTube and uses its official player.*


- **Privacy:** see [PRIVACY.md](PRIVACY.md). CyberViewer does not send your data anywhere by itself. The connections it makes are listed there, and none of them carries your session data, images or settings.

> 🌐 The interface ships six languages. See [Languages and localization](https://github.com/CyberGems/CyberViewer/wiki/Languages-and-Localization) for the list and how to switch.

---

## 🖼️ Screenshots

<p align="center">
  <img src="./docs/screenshots/main-en.png" alt="CyberViewer dark gallery workspace showing image tabs, thumbnail sidebar, crisp artwork canvas, and bottom editing HUD" />
</p>
<p align="center"><em>Multi-tab image viewer with a folder thumbnail strip, fit and 1:1 controls, quick editing icons and a status bar with zoom, dimensions and file size.</em></p>

<p align="center">
  <img src="./docs/screenshots/home-en.png" alt="CyberViewer Home screen with Open, Paste image and YouTube link buttons and a collapsible Recent panel with Files and Closed tabs showing file thumbnails" />
</p>
<p align="center"><em>Home tab with quick Open, Paste image and YouTube link actions, shared action icons and a collapsible Recent panel with Files and Closed tabs and file thumbnails.</em></p>

<p align="center">
  <img src="./docs/screenshots/audio-en.png" alt="CyberViewer audio playback view with real-time spectrum bars, track waveform seek bar, and floating 10-band equalizer" />
</p>
<p align="center"><em>Built-in audio player with real-time spectrum visualizer, full-track waveform seek bar, and 10-band graphic equalizer.</em></p>

<p align="center">
  <img src="./docs/screenshots/settings-search-en.png" alt="CyberViewer settings window with a search field filtering every tab and results grouped under their tab and section" />
</p>
<p align="center"><em>Settings search filters every tab at once, keeps matching controls editable and groups results by tab and section.</em></p>

See the full screenshot gallery on [cybergems.org](https://cybergems.org/apps/cyberviewer#screenshots).

---

## 🎯 Why CyberViewer?

Most image viewers are either bloated with features you never use or so barebones they feel like an afterthought. CyberViewer strikes the perfect balance: **instant loading, smooth browsing, and essential editing tools**, all wrapped in a sleek, distraction-free interface.

| Need | Solution |
|---|---|
| Open images instantly | Streaming `cvlocal://` protocol with no full RAM load, even for large files |
| Browse a whole folder | Thumbnail sidebar with lazy loading and radar scan progress |
| Quick edits without Photoshop | Rotate, crop, resize, flip, adjust brightness/contrast/saturation/blur |
| Immersive viewing | Fullscreen mode with auto-hiding UI, slideshow with loop |
| Set the desktop wallpaper | Fill, Fit, Center, or Span the current image across Windows |
| Stay in your workflow | System tray, recent images, auto-start, global hotkey, Explorer context menu |
| Six languages | English, Spanish, German, French, Italian and Portuguese (Brazil), with automatic system-language detection |

---

## ✨ Key Features

### 🖼️ Viewing
- **Image tabs:** open multiple files together, reorder tabs, search by name or path, and reopen closed tabs. Repeated files open in independent tabs when tab reuse is disabled; new and reopened tabs follow **Configuration → Interface → Open new tabs next to the current tab**, except when you drop them at a specific position. Each tab keeps its zoom and pan. Folder navigation stays in the current tab; use the thumbnail context menu or middle-click to open another tab. A tab with unsaved changes stays open when navigating to another image.
- **Tab strip extras:** the **+** button opens the welcome screen in a new tab (`Ctrl+T`; labeled **Home**), and the tab list button opens the searchable switcher (`Ctrl+K`). Home never shows the sidebar. When you have recent items, the welcome screen shows a collapsible **Recent** panel beside the card with local images and media plus YouTube videos and playlists that played successfully, and its **Closed** tab lists recently closed tabs and reopens the one you pick; each list has its own clear action, and the whole panel can be hidden from **Configuration → Interface**. Each row shows a thumbnail when available, playlists use their real title, and cached previews are removed as entries leave the list; collapse it to recenter the card. Double-click the empty strip to open files; right-clicking a tab or the empty strip opens a menu whose header carries the four main actions (copy, properties, favorite and close on a tab; new, open, paste and close-all on the strip), with close-left/right, duplicates, all and reopen in the list below. Overflow tabs scroll smoothly with the wheel or the edge arrows and fade softly at clipped edges. The searchable switcher has separate close-all and close-duplicates actions; close-duplicates removes one tab per file group.
- **Favorites view:** the star toggle in the title bar opens Favorites view (the Favorites menu offers the same action). The Favorites tab carries a star icon in the strip and switcher. Leaving Favorites returns to the same folder image you were viewing before entering it.
- **Media tabs:** optional type icons distinguish images, video, audio, and YouTube. In **Configuration → Interface**, you can hide them. **Configuration → General → Remember playback state between tabs** is on by default, so media resumes or stays paused when you return.
- **Drag and drop:** the center of the viewer opens dropped files in new tabs by default, or can replace the current tab. Dropping on the tab strip always opens files at the release position.
- **Optional session restore:** enable **Configuration → General → Restore previous session** to recover tab order, the active tab (including a welcome tab), views, and pasted images after restarting. Missing files stay in their tabs and can be located again. Session data stays local and separate from settings backups; disabling the option removes the saved session.
- **Lightning-fast open:** custom streaming protocol loads images without hogging RAM
- **Supported formats:** JPG, JPEG, PNG, GIF, WebP, BMP, TIFF, TIF, ICO, and AVIF
- **Folder browsing:** thumbnail sidebar with lazy loading, priority queue, and scan progress indicator. Every card carries its file name under the preview, and its tooltip exposes the full path. A name that does not fit scrolls while it is hovered instead of staying cut, unless reduced motion is enabled. Enable **Compact Sidebar Cards** in **Configuration → Interface**, or from the thumbnail context menu, to hide the name strip so more files fit at once; hovering a card then reveals the name. The folder order switches on the fly from the select and direction button at the bottom of the sidebar, or in **Configuration → Interface**: name, date modified, date created, size, or type, ascending or descending. Right-clicking a card highlights it with the active accent tint, and **Properties** in its menu opens the Properties panel for that card's file without switching the open image. File, media, slideshow, canvas and tab menus carry a header strip with the four most used actions (Copy, Properties, Favorite, Delete or their menu equivalent), reachable with the arrow keys.
- **External image changes:** CyberViewer checks the active image's size and timestamps when the window regains focus or you activate its tab. Clean images reload automatically, including their sidebar previews; images with pending edits keep those edits and show a warning instead.
- **Sidebar state:** **Remember the sidebar state per tab** is enabled by default, so each tab keeps the panel open or closed without starting unnecessary folder scans. The panel slides between states, and a tab with a collapsed sidebar carries a marker whose tooltip explains it.
- **Zoom and pan:** 5% to 2000%, fit-to-window, original size (1:1), mouse wheel, and drag
- **Animated GIF support:** toggle playback on or off
- **Fullscreen immersive mode:** ghost UI auto-hides for distraction-free viewing
- **Drag and drop:** drop images or folders directly onto the window
- **Clipboard paste:** paste images from the clipboard (`Ctrl+V`)

### ▶️ Video playback
- Open MP4, M4V, WebM, MOV, and MKV through the file picker, drag and drop, folder navigation, or tabs. Support depends on the video and audio codecs inside each file and the computer's decoder capabilities.
- **Subtitles:** CyberViewer finds matching sidecar `.srt`, `.vtt`, `.ass`, and `.ssa` files placed beside the video (same base name with an optional suffix, such as `movie.es.srt`), decodes UTF-8, UTF-16, and legacy Windows-1252 files, and detects text subtitle tracks embedded in MKV, MP4 (`mov_text`), and WebM files. When tracks are available, a **Subtitles** selector appears in the **…** menu to choose **Off** or a track; embedded tracks are extracted with the bundled FFmpeg and converted to WebVTT. The selection is saved per tab and restored with session restore, and **Settings > Appearance** controls subtitle text size, color, and background opacity. Image-based subtitles such as PGS or VobSub are not supported; when such tracks are present, the selector notes that they cannot be shown.
- Play/pause, seek, adjust volume, mute, and loop. Videos play automatically on open by default; turn **Autoplay on open** off in the **…** menu for manual playback. The preference is saved. Press **Space** to play/pause, **Left/Right** to skip 5 seconds, or **M** to mute. **Up/Down** still navigates between files.
- **YouTube-style touches:** click the video to pause or resume and double-click it for fullscreen; use the previous/next buttons to jump between videos in the folder; open the speed panel (0.25×–3×) from the **…** menu or cycle it with `>` / `<`; and hover the seek bar for a timestamp with a frame preview. Loop, volume, mute, and speed persist between sessions.
- Open the ten-band **Equalizer** from the toolbar for local audio and video. It includes a preamp, limiter, six presets, reusable custom mixes, reset and DSP bypass; settings persist and YouTube stays outside the processing path.
- Compact controls sit over the video and hide during playback after inactivity. The **…** menu provides loop, properties, open, and audio information. Image editing bars are hidden while viewing video.
- The side arrows from the image viewer stay on screen in both players, so moving between files feels the same in every mode. They step through the tab's file list exactly like they do over an image, and fade together with the rest of the playback chrome.
- Use the fullscreen button or **Ctrl+F** for native fullscreen with the complete frame fitted to the screen. Only the video remains after the controls and cursor hide; moving the pointer or pressing a key reveals the controls. **Esc** returns to the window (or closes the playback menu first).
- One active player keeps inactive tabs lightweight. Playback position survives tab changes and, when session restore is enabled, restarts.
- Completed audio and video return to the start when revisited. Previous/next navigation preserves the current Play/Pause state: a completed track starts playing from 0:00 when navigating during playback, or stays paused at 0:00 when navigating while paused. Unfinished tracks retain their saved position, even just before the end.
- Video thumbnails are static frames. Image editing, image copying, wallpaper, and print/export actions are disabled for videos. Slideshows continue to show images and skip videos.
- Unsupported video codecs show an error. Silent videos play without automatic audio notices; volume and mute are dimmed and disabled when playback yields no decodable audio, and recover if audio becomes available later. Audio information is available on request in the playback menu. HEVC and multichannel audio are not universally supported; there is no video transcoder or external player dependency.

### Audio playback and visualizations
- Open MP3, PCM WAV, FLAC, Ogg Vorbis/Opus (.ogg, .oga, .opus), and AAC (.aac ADTS, .m4a MP4) directly, without conversion or an additional playback engine. Unusual codecs or profiles inside these containers may not be supported.
- MP3 playback uses a sliding audio buffer, including files larger than 8 MiB, instead of loading the whole track. Seeking cancels obsolete reads and fetches the required region. Unreadable or stalled blocks can be skipped with a notice; the source file is never changed.
- The seek bar shows a waveform with the played part highlighted and a playhead marking the position. Hovering the bar shows the timestamp at that position. Seeking, shortcuts and keyboard control keep working as before.
- Waveforms are generated completely in the background for tracks of any duration or file size. A low-priority decoder streams samples into fixed-size peak arrays, independently of playback. Hatched warning marks follow the decoded playback boundary where damaged audio was skipped. Hover a mark for the skipped-audio warning and its timestamp; playback continues through recoverable damage.
- Waveforms and damage marks survive restarting the app through a local cache with a configurable space limit, without rereading the whole track. A changed file size or modification time invalidates its cached data.
- Settings > Backup & Data shows a usage bar, occupied space, configured limit and percentage for each cache, and lets you clear them independently. Tracks and the saved session stay intact; waveforms rebuild as you play. Bars turn yellow at 80% and red at 95%; the gray theme uses distinct gray tones.
- Cache space limits are configured independently in Settings > Backup & Data (200 MiB for thumbnails and 16 MiB for waveforms by default). Oldest generated data is removed automatically, including when a limit is reduced.
- If a later read fails while playable audio remains buffered, that audio finishes normally and respects stop, loop or auto-advance. A file that cannot start keeps its error view with folder navigation available.
- Audio shares the video playback controls, shortcuts, volume, loop, speed and optional session position restoration. The transport and track caption stay visible in windowed mode; fullscreen auto-hides both and pointer movement brings them back.
- The toolbar **Equalizer** applies the same ten-band DSP to local tracks, with preamp, limiter, six presets, reusable custom mixes, reset and bypass. Preferences persist; YouTube playback is not processed. While the panel is open, a live pre-EQ spectrum and a post-EQ spectrum overlap behind the curve, and legend buttons in the footer switch each layer on or off; the choice persists between sessions.
- Previous/next stays within audio files and opens the neighboring track in the same tab; enable "Open previous/next in a new tab" in the player menu to keep one tab per track.
- When the file carries title, artist or album tags, the caption replaces the file name with the title and lists the artist and album below it. A track without tags keeps its plain file name.
- Embedded cover art appears beside the caption and on sidebar cards, including art found during background scans. Tags are read in the background after playback is already running, so a slow or damaged file never delays it.
- Click the track title or its cover art to open **Properties** for the playing file, the same inspector `P` opens.
- The toolbar **Visualization** button opens a settings panel for local audio, styled like the Equalizer. It offers Balanced, Calm and Energetic profiles that combine an active style with settings for every visualization, and shows Custom after a control is changed. The panel's previous and next buttons step styles without opening a dropdown, mirrors the style picker and shows only the controls for the active visualization: peak caps, scroll speed, wave gain, envelope height, peak hold, orbit rings, constellation links, curtain layers, tunnel speed, ridge rows, strand amplitude, Spiral style, cell resolution and fan spread. Reset restores the active style defaults, Reset all styles clears every style adjustment while keeping the active style, the panel closes the player menu or Equalizer when opened and closes with `Esc`.
- Style and per-visualization choices, including those applied by a profile, are saved with app settings and backups; a style saved by older builds only in the browser preference migrates on first launch.
- Choose Spectrum, Spectrogram, Oscilloscope, Waveform, Levels, Radial, Particles, Aurora, Tunnel, Terrain, Helix, Spiral, Matrix, Prism or Effects off from the playback menu, which uses the same styled dropdown as Configuration. The arrows beside the picker, the panel buttons, or `V` and `Shift+V`, step through the styles without opening it. The selected style is remembered.
- Each style draws its own composition from the active theme's palette against a neutral ground that follows the theme (near-black in the dark and gray themes, a light neutral ramp in the light theme), and they all react to the track's bass, highs and overall energy.
- Tunnel integrates smoothed travel and rotation, interpolates neighbouring frequency bands and softens its curves, so beats bend the mesh without sudden jumps. Oscilloscope averages waveform windows and eases its gain and trace instead of reproducing every raw sample.
- Spectrum, Spectrogram, Matrix and Terrain expand through the measured space above the track caption, and Prism, Aurora, Oscilloscope, Waveform, Levels and Spiral keep their lower edge inside it, clear of the title, artist and format.
- Matrix uses averaged decibel bands with headroom for accents, smooth attack and release, and a slowly adapting treble range. Its last column follows the track's usable high frequencies, including low-pass recordings.
- Spectrogram scrolls a waterfall of the frequency bands in the shared accent palette: newest audio enters on the right, low frequencies sit at the bottom, and the measured space above the track caption bounds it.
- Waveform scrolls an editor-style envelope with two-tone peak crests around a quiet centre axis and a narrower RMS ribbon whose lit edges and dark core separate it from the peaks.
- Levels plots the left and right channels' RMS and peak levels on a shared -60 to 0 dBFS scale, with held peak markers on each channel, dB ticks and a clip lamp that follow the active theme.
- Prism turns the live waveform into an incoming beam and splits the frequency spectrum into coloured ribbons: bass expands its core, mids shape the fan and highs spark at the tips.
- Spiral wraps the frequency bands into rotating arms around a pulsing core: bass swells the orbit, each band pushes its stretch outward and the strongest frequencies light beads along the curve. Its four styles (Calm, Two arms, Three arms, Four arms) adjust arm count, turns, speed, guides, beads and glow.
- Visuals ease in when playback starts and settle smoothly when paused or finished, then stop drawing. They run at up to 30 fps on a canvas capped at 1440 × 810 pixels and stop immediately while hidden. Reduced-motion preferences hide the animation and keep the track caption. Playing audio continues when hidden to the tray. In fullscreen, when the HUD hides, the compositions ease into the freed lower space over about 160 ms, matching the caption fade.

### Codec compatibility

These are the container and codec combinations exercised by CyberViewer's local playback smoke tests. They are a practical reference, not a guarantee that every file using the same extension or codec profile will decode.

| Media | Container / extension | Combination covered by playback tests |
|---|---|---|
| Video | MP4, M4V, MOV, MKV | H.264/AVC video with AAC-LC audio; tested from MP4 and remuxed into the other containers |
| Video | WebM | VP9 video with Opus audio |
| Audio | MP3 | MPEG-1 Layer III, 128 kb/s |
| Audio | WAV | 16-bit PCM, 44.1 kHz, mono |
| Audio | FLAC | 16-bit FLAC, 16 kHz |
| Audio | OGG, OGA, OPUS | Ogg Vorbis at 16 kHz; Ogg Opus, mono voice encoding |
| Audio | AAC, M4A | AAC-LC in ADTS (`.aac`) and MP4 (`.m4a`) |

Playback can still vary with codec profile, bitrate, sample rate, channel layout, and the decoders available to the Electron/Windows build. HEVC and multichannel audio are not universally supported; CyberViewer does not transcode video or audio.

### YouTube videos and playlists
- Choose **Open YouTube link** in the main menu or press **Ctrl+L**. Paste a video, Shorts, live stream, or public playlist link. Links containing a video and a playlist retain that context; timestamps and playlist indexes are supported.
- The official player handles playback, volume, captions, quality and playlist selection. The compact bar below it adds link copying, opening in YouTube and fullscreen (**Ctrl+F**, **Esc** to exit). Previous, next, position and repeat appear only for playlists.
- Open **…** for Properties, local files, YouTube links and the same playback preferences as local video and audio. In a playlist, the bar copies the playlist link. Use **…** to copy just the current video.
- **Autoplay on open** in the link dialog shares the saved local-video preference. YouTube can still require a click on its own Play button. One online player is active at a time; changing tabs or suspending the application releases it. Optional session restore retains the current item and playback position.
- Internet access and permission to embed are required. Private, age-restricted, removed, region-blocked, and embedding-disabled items may be unavailable. Errors offer retry or opening in YouTube. This phase uses the embedded playlist directly, without a separate searchable playlist catalog, account sign-in, or downloads.
- YouTube controls its stream, recommendations, advertising, and data processing under its own policies. Remote content runs in a separate sandbox without access to CyberViewer's file or settings APIs.

### Media properties
- Open **Properties** for an image, local video, audio track, YouTube video, or playlist to inspect its source and media details. Local video previews use a frame from the file; YouTube previews use the video's thumbnail when available. From a sidebar card's context menu, **Properties** inspects that card's file without switching the open image.
- YouTube playlist properties show the current position and total count when available. Copy actions provide the source path or link and a concise properties summary.
- **MP3 Tag Editor:** opening **Properties** (`P`) on a local MP3 reveals four tabs (**Basic**, **Lyrics**, **ID3v1**, and **ID3v2**) to inspect and edit metadata without altering the audio stream.
- **ID3v1.1, ID3v2.3, and audio tools:** edit standard fields, unsynchronized lyrics (`USLT`), and unknown frames, copy between ID3v1 and ID3v2, fill tags from the filename, adjust text case, or calculate **Track Gain (dB)** and **BPM**.
- **Cover art editing:** change the embedded cover from a file picker, drag and drop an image onto the preview, paste from the clipboard (`Ctrl+V` on **Basic**), export the cover to disk, or remove it, then press `Ctrl+S` or click **Save**.

### ✏️ Editing
- **Rotate:** left 90° (`Q`) or right 90° (`E`). By default, rotation is a preview: use the floating **Save** button or `Enter` to commit it, and **Discard** or `Escape` to cancel it.
- **Optional rotation autosave:** enable **Configuration > Interface > Save Rotations Automatically** to write each turn immediately. Saving keeps the current filename and exports PNG at full resolution without resizing or another lossy pass.
- **Rotate to a copy:** enable **Save copy** beside the pending rotation controls to export a deduplicated `_rotated.png`; the original stays untouched.
- **Rotation export limits:** decoded pixels and transparency are preserved, but metadata, animation, 16-bit/HDR/wide-gamut data, and advanced color profiles may be lost. Keep an original copy when those properties matter.
- **Undo/Redo:** image edits keep a bounded in-memory history per tab. Use `Ctrl+Z` to undo and `Ctrl+Y` to redo; snapshots are not restored after restarting.
- **Crop:** interactive overlay with handles and optional create-copy mode
- **Resize:** width and height controls with aspect lock, presets (720p, 1080p, 25%, 50%, 200%), and quality resampling
- **Adjust:** brightness, contrast, saturation, blur, grayscale, and invert with live A/B preview
- **Flip:** horizontal (`H`) or vertical (`Shift+H`)

### 🎬 Slideshow
- Start, pause, and stop controls with a dedicated HUD
- Configurable interval: 2s, 3s, 5s, or 10s
- Loop mode for the current folder
- Option to enter fullscreen on start

### 📁 File Operations
- **Save** (overwrite) or **Save As**
- **Copy** the image to the clipboard (`Ctrl+C`), copy its name with **Copy File Name**, or copy the source path with **Copy Image Path** for images and **Copy File Path** for video/audio
- **Move to trash** (`Delete`)
- **Show in folder** or open the containing folder
- **Export to PDF** and **Print** with page size, orientation, and margin controls
- **Set as wallpaper** with Fill, Fit, Center, or Span styles, even directly from pasted or dropped images
- **Favorites** with dedicated add, remove, and view actions
- **Recent history** with up to 10 files and 10 folders
- **Open dialog:** remembers the last folder used; `Alt+O` opens a folder for browsing

### ⚙️ System Integration
- **System tray:** suite-standard popup menu anchored to the tray icon with show/hide, open file, recent files with thumbnails, help links, and other CyberGems suite apps (optional, also hidden from About via Configuration); minimize/close-to-tray behavior and a first-close dialog that asks whether to stay in the tray or quit
- **GitHub star:** About and Help include a hybrid action that stars the repository when possible or opens GitHub to finish the action
- **Auto-start with Windows:** launch minimized on sign-in
- **Global hotkey:** configurable show/hide shortcut, default `Alt+Shift+V`
- **Explorer context menu:** right-click a supported image to see a preview entry with a thumbnail, the app icon and a label in the interface language, then open it in CyberViewer
- **File associations:** set CyberViewer as the default viewer for JPG, PNG, GIF, WebP, BMP, TIFF, ICO, or AVIF, with separate image, video and audio default-app checkboxes in the installer (MP4, M4V, WebM, MOV, MKV, MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A). The System tab shows the current viewer per format and links to the Windows settings.
- **Single resident instance:** Explorer opens and additional launches send images to tabs in the existing window
- **Auto-update:** built-in GitHub Releases updater with silent install
- **Settings backup:** export or import configuration and favorites as JSON
- **Scheduled automatic backups:** save settings and favorites on a schedule (on startup, hourly, daily, weekly, or monthly; daily by default), keep a chosen number of backups with automatic pruning, and pick a custom folder. Restore any backup from **Configuration → Backup & Data**: restoring saves a safety backup of the current state first, and **Backup Now** triggers a run on demand

### 🎨 Customization
- **Themes:** CyberViewer (dark with accent), Gray (refined grayscale with accent tints; Silver for a monochrome look), and Light (light with accent)
- **Accent colors:** Cyan, Blue, Violet, Pink, Rose, Red, Coral, Amber, Green, and Silver. Hover a swatch to see its name; earlier Orange, Mint, and the previous Pink and Red values resolve to the current swatches
- **Background styles:** Auto (follows the theme), Checker-dark, Checker-light, or Solid
- **Modal backdrop:** adjustable from 40% to 95% in Settings → Appearance, with 84% as the default and lighter Settings, About, and video-confirmation backdrops
- **Interface tweaks:** sidebar, toolbar, status bar, tooltips, shortcut guide, auto-hide delays, and double-click behavior
- **Tabbed settings:** General, Appearance, Interface, Slideshow, System, and Backup & Data
- **Settings search:** press `Ctrl+F` or type in the pinned search field to filter all six tabs at once, with tab and section headings, a result count, and `Esc` clearing the query before closing Settings

---

## ⬇️ Installation

### WinGet (Windows Package Manager)

Install with **WinGet**, the official Windows package manager:

```powershell
winget install --id CyberGems.CyberViewer --exact --source winget
```

The package runs the same per-user NSIS installer, so no administrator rights are needed. Keep it current with `winget upgrade --id CyberGems.CyberViewer --exact`, check the published version with `winget show --id CyberGems.CyberViewer --exact`, or remove it with `winget uninstall --id CyberGems.CyberViewer --exact`. For unattended installs, add `--silent --accept-package-agreements --accept-source-agreements`.

WinGet publishes each version after moderator review, so the feed can lag behind the latest GitHub release; use [Releases](https://github.com/CyberGems/CyberViewer/releases/latest) when you need the newest build immediately.

WinGet does not take over a copy that you installed by hand, so `winget upgrade` cannot update that copy. To move to WinGet, uninstall the manual copy first, then run the `winget install` command above. Your settings, favorites and session stay in your user profile and are kept.

### Installer or Portable Build

1. Download the latest installer or portable build from [Releases](https://github.com/CyberGems/CyberViewer/releases/latest)
2. Run the `CyberViewer-Setup` installer or the portable executable
3. Launch CyberViewer and press `Alt+Shift+V` to show or hide it from anywhere. No other requirements needed: you do **not** need Node.js

### 💼 Portable Edition

The portable executable needs no installer. Settings, session, backups and thumbnail cache live in a `data` folder beside the executable, so the whole setup can travel on a USB stick. It does not apply the installer's file associations automatically; use Windows Default apps for that. Portable builds cannot install updates in-app; the release page links to the new portable file.

### 🛡️ Windows SmartScreen

Windows may show a SmartScreen warning the first time you run the CyberViewer installer: this is an unsigned hobby app, so Windows hasn't built reputation for the file yet. This is expected; the source is public so you can inspect exactly what it does. The same can appear when launching the portable build.

To continue:

<details>
<summary><strong>See how to run the installer (step by step)</strong></summary>

Windows shows this warning for any installer without a paid code-signing certificate; it does not mean the file is unsafe. Do <strong>not</strong> click "Don't run":

1. Run the `CyberViewer-Setup.exe` installer. Windows may show the blue "Windows protected your PC" dialog.

![Windows SmartScreen warning](https://cybergems.org/branding/smartscreen-warning.svg)

2. Click the small **More info** link. The expanded dialog shows your installer: `CyberViewer-Setup.exe`.

![SmartScreen dialog after More info](https://cybergems.org/branding/smartscreen-runanyway.svg)

3. Click **Run anyway**. The installer starts normally.

You can verify the file independently: compare it with the release's `SHA256SUMS.txt`, scan it on VirusTotal, or build from source. Antivirus flags are not conclusive; check the report and source. More details: [SmartScreen guide on the website](https://cybergems.org/download#smartscreen).

</details>

---

## 🧭 Using the App

CyberViewer shows or hides from anywhere with `Alt+Shift+V`; you can also drop a folder or a media file straight onto the window.

1. Drag a folder onto CyberViewer, or open files with `Ctrl+O`: images, local video (MP4, MKV, WebM…) and audio (MP3, FLAC, Ogg…) open in tabs inside the same window.
2. Move through files with the arrow keys or click thumbnails in the sidebar; the tab bar marks what is an image, a video, audio or YouTube.
3. For images, `B` or `0` fits the window, `A` restores the original size, and scrolling zooms around the pointer; for video and audio, `Space` plays or pauses, `←` / `→` skip 5 seconds and `M` mutes.

Paste a YouTube video, Short, live stream or playlist into **Open YouTube link** (`Ctrl+L`) and watch it without leaving the app — it needs internet and a video that allows embedding. While music plays, pick one of its visualizations from the playback menu. Press `Enter` for fullscreen and `Esc` to leave it. Closing the window can leave CyberViewer running in the tray; a first-close dialog asks whether to stay or quit.

See [How Do You Use CyberViewer?](https://github.com/CyberGems/CyberViewer/wiki/How-Do-You-Use) for everyday examples and the full guides.

---

## 🛠️ Tech Stack & Architecture


### System Requirements

| Requirement | Minimum |
|---|---|
| **Operating system** | Windows 10 or Windows 11, 64-bit |
| **Architecture** | x64 |
| **Processor** | Dual-core 2 GHz or equivalent |
| **Memory** | 4 GB |
| **Disk space** | ~250 MB |
| **Runtime** | None (Electron bundles all dependencies) |
| **Privileges** | Standard user |

- **Platform:** Windows 10 / 11 (x64)
- **Framework:** Electron 45 + vanilla JavaScript
- **Security:** `contextIsolation: true`, `nodeIntegration: false`, custom `cvlocal://` protocol with path allowlist, CSP headers
- **UI:** Custom frameless window, DWM-rounded corners, multi-monitor DPI-aware

```
CyberViewer/
├── main.js              Electron main process: IPC, tray, protocol, and window management
├── preload.js           contextBridge → window.electronAPI (secure IPC)
├── tray-preload.js      Tray menu preload
├── tray-pin-preload.js  Tray pin tip preload
├── CyberViewer.html     Shell markup (all UI modals/menus)
├── tray-menu.html       Custom tray popup
├── tray-pin-tip.html    Standalone tray pin tip window
├── css/app.css          Styles
├── js/
│   ├── app.js           Renderer UI logic
│   ├── workspace.js     Tabs, sidebar, editing and session workflows
│   ├── image-history.js Bounded per-tab image snapshots
│   ├── audio-engine.js  Shared Web Audio DSP graph
│   ├── audio-equalizer.js Ten-band equalizer and custom presets
│   ├── audio-visual-settings.js Shared visualization schema and defaults
│   ├── audio-visualizer.js Reactive audio visualizations
│   ├── video-player.js  Local media playback controls
│   ├── youtube-embed.js Isolated embedded YouTube view
│   └── media-helpers.js Pure helpers (mediaUrl, canvasExport, filters)
├── lib/                 Shared Node helpers
│   ├── paths.js         Path normalization, allowlist, MIME types
│   ├── thumb-cache.js   Thumbnail caching/eviction
│   ├── window-bounds.js Window bounds clamping/DPI awareness
│   ├── portable-data.js Portable userData redirection
│   ├── github-star.js   Hybrid GitHub star action
│   ├── updater.js       electron-updater integration
│   ├── session-store.js Tab session persistence for restore
│   ├── youtube-player.js Isolated YouTube playback state
│   ├── auto-backup.js   Scheduled backups with pruning and restore
│   └── settings-backup.js Import/export settings
├── i18n/
│   ├── languages.js     Language registry (codes, names, Intl tags, auto)
│   ├── locales/         Source catalogs, one JSON per language (en, es, de, fr, it, pt)
│   ├── ui.json          Generated renderer strings (npm run i18n:sync)
│   ├── menu.json        Generated menu, tray and dialog strings
│   ├── ui.js            Generated browser copy of ui.json
│   └── tray.js          Generated tray popup strings
├── assets/              Icons
└── test/                Node unit tests
```

### Building from Source (Developers)

Only needed if you want to work on CyberViewer or build it yourself; regular users can skip this section.

#### Prerequisites

- **Node.js LTS** → https://nodejs.org
- Windows 10/11 (x64)

#### Development

```powershell
cd C:\path\to\CyberViewer
npm install
npm start
```

#### Checks and localization

```powershell
npm test
npm run lint
npm run test:workspace # isolated image/tab regression tests
npm run test:e2e       # Playwright UI suite with an isolated profile
npm run test:e2e:desktop # starts, closes and relaunches the real app (Windows desktop)
npm run test:video     # isolated video tests; requires FFmpeg on PATH (development only)
npm run test:youtube   # live YouTube/playlist tests with an isolated profile; requires internet
npm run i18n:sync       # regenerate the catalogs from i18n/locales/
npm run i18n:check      # fail on missing, orphaned or mismatched translations
npm run installer:check # fail when the NSIS messages and installerLanguages drift
```

Translations live in `i18n/locales/<code>.json`; the other files under `i18n/` are generated. Adding a language means a new locale file, one entry in `i18n/languages.js` and its entry in `build.nsis.installerLanguages`, with the custom installer page messages translated for the language's LCID.

#### Build (Production)

```powershell
npm run build            # NSIS installer + portable
npm run build:portable   # portable only
```

#### Outputs (in `dist/`)

| Artifact | Description |
|---|---|
| `CyberViewer-Setup-<version>.exe` | NSIS installer |
| `CyberViewer-Portable-<version>.exe` | Portable build |

#### NSIS Installer Features
- Optional "Set CyberViewer as default image viewer" (checked by default)
- Per-user (HKCU) file associations
- Desktop/Start Menu shortcuts
- Installer screens in English, Spanish, German, French, Italian and Portuguese, detected from the Windows display language

### 🔒 Security

- `webSecurity` enabled with Content-Security-Policy
- Local images served through `cvlocal://` protocol (streamed) with path allowlist
- Allowlist expansion only accepts **existing supported image or video files**
- Folder scans only run for neighbors of an existing supported media file
- Media streams support byte ranges for seeking without reading a complete video into RAM
- Renderer runs with `nodeIntegration: false` and `contextIsolation: true`
- DevTools IPC disabled in packaged builds

### 🔄 Updates

Installed (NSIS) builds use **electron-updater** against GitHub Releases:

1. **About → Check for Updates** (or menu Help)
2. A button appears in the title bar when a newer version is available; open it to read the release notes and choose **Update now** or **Download in background**
3. **Restart to update:** silent install, no wizard, and automatic relaunch

Download/install is always user-requested. With **Update notifications** enabled in Settings > System (default), the app shows the update notice on its own when a check finds a new version, but will not download until you ask.

Portable builds cannot self-update in-app; use **Open releases page**.

### 🌍 Help translate

Found a wording issue or a better translation? Open a pull request against one language catalog in this repository. Change only the translated value, keep one language per pull request, and run the localization check before submitting. See the [translation guide](https://cybergems.org/translations/) or the [catalog path and check command](https://github.com/CyberGems/CyberViewer/wiki/Languages-and-Localization).

---

## ⌨️ Keyboard Shortcuts

| Key | Action |
|---|---|
| `Ctrl+O` | Open images, videos or audio |
| `Ctrl+L` | Open a YouTube video or playlist link |
| `Ctrl+T` | Open the welcome screen in a new tab |
| `Ctrl+K` | Open or close the tab list |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+W` | Close tab |
| `Ctrl+Shift+T` | Reopen closed tab |
| `W` | Open containing folder |
| `Alt+O` | Open folder |
| `Ctrl+S` | Save As (or save MP3 tags in Properties) |
| `Ctrl+P` | Print / Export PDF |
| `Ctrl+C` | Copy image to clipboard |
| `Ctrl+V` | Paste image from clipboard (or paste MP3 cover in Properties) |
| `F` | Toggle favorite |
| `Ctrl+,` | Open settings |
| `Ctrl+F` | Toggle fullscreen; inside Settings, focus and select the search field |
| `P` | Properties |
| `←` `↑` / `Backspace` | Previous file; in video/audio, `←` seeks 5 seconds |
| `→` `↓` | Next file; in video/audio, `→` seeks 5 seconds |
| `Space` | Next image, play/pause video or audio, or play/pause slideshow |
| `M` | Mute/unmute video or audio |
| `V` | Next audio visualization |
| `Shift+V` | Previous audio visualization |
| `Q` / `E` | Rotate left / right 90° |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo image edits |
| `C` | Crop |
| `R` | Resize |
| `J` | Adjust (color/tone) |
| `H` / `Shift+H` | Flip horizontal / vertical |
| `B` | Fit to window |
| `A` | View at actual size (1:1) |
| `Enter` / `G` | Toggle fullscreen |
| `S` | Start/pause slideshow |
| `Delete` | Move to trash |
| `+` / `-` | Zoom in / out |
| `0` | Fit to window |
| `Esc` | Close overlays/modals or cancel crop; clear a non-empty shortcut guide or Settings search first |

---

## ⭐ Give CyberViewer a Star

Enjoying **CyberViewer**? Leave a ⭐ on GitHub to support development and help others find it.

<p align="center">
  <a href="https://github.com/CyberGems/CyberViewer">
    <img src="https://cybergems.org/media/star/cyberviewer-star-en.gif" alt="Give CyberViewer a Star on GitHub" width="680" />
  </a>
</p>

---

## ❤️ Donate

**CyberViewer** is 100% free and open source. If it helps you, please consider [donating](https://cybergems.org/donate) or [starring the repo on GitHub](https://github.com/CyberGems/CyberViewer) to support continued development. [Read the full story](https://cybergems.org/about/) behind the project. Thank you! 🙏

<p align="center">
  <a href="https://github.com/sponsors/CyberGems"><img src="https://img.shields.io/badge/Sponsor-GitHub-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="Sponsor CyberGems on GitHub" /></a>
</p>

<p align="center">
  <a href="https://www.paypal.com/donate/?hosted_button_id=M4PY3UPJA5Y6Q"><img src="https://img.shields.io/badge/Donate-PayPal-0070BA?style=for-the-badge&logo=paypal" alt="Donate via PayPal" /></a>
</p>

<p align="center">
  <a href="https://ko-fi.com/cybergems"><img src="https://img.shields.io/badge/Support_me_on_Ko--fi-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white" alt="Support me on Ko-fi" /></a>
</p>

<p align="center">
  <a href="https://buymeacoffee.com/cybergems"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Buy Me a Coffee" /></a>
</p>

<div align="center">

<details>
<summary><b>Crypto donations (BTC, ETH, USDT, LTC, DOGE): click to view addresses</b></summary>

| Asset | Address | QR |
|---|---|---|
| **<img src="assets/donate/btc.svg" width="18" height="18" alt="" />&nbsp;&nbsp;BTC** | <pre><code>bc1q5mxzz05nmvsheqzx7970euswta3fksxzcfzag4</code></pre> | <img src="assets/donate/qr-btc.png" width="90" height="90" alt="BTC QR" /> |
| **<img src="assets/donate/eth.svg" width="18" height="18" alt="" />&nbsp;&nbsp;ETH** | <pre><code>0x79b703Ec0f77493679Fcd280aF3b983E20c580B8</code></pre> | <img src="assets/donate/qr-eth.png" width="90" height="90" alt="ETH QR" /> |
| **<img src="assets/donate/usdt.svg" width="18" height="18" alt="" />&nbsp;&nbsp;USDT (ERC20 / BEP20)** | <pre><code>0x79b703Ec0f77493679Fcd280aF3b983E20c580B8</code></pre> | <img src="assets/donate/qr-eth.png" width="90" height="90" alt="USDT QR" /> |
| **<img src="assets/donate/usdt.svg" width="18" height="18" alt="" />&nbsp;&nbsp;USDT (TRC20)** | <pre><code>TSVbSk1HSyZ1NprCnAYiw56ECwXgH887mD</code></pre> | <img src="assets/donate/qr-usdt-tron.png" width="90" height="90" alt="USDT TRC20 QR" /> |
| **<img src="assets/donate/ltc.svg" width="18" height="18" alt="" />&nbsp;&nbsp;LTC** | <pre><code>LWGnEHgcFCE2BRkzLnsdPDD8Y8ZeDK577X</code></pre> | <img src="assets/donate/qr-ltc.png" width="90" height="90" alt="LTC QR" /> |
| **<img src="assets/donate/doge.svg" width="18" height="18" alt="" />&nbsp;&nbsp;DOGE** | <pre><code>DRJ8XKP6PiSZ2amMWDeBawkfD2Sy2WTBsy</code></pre> | <img src="assets/donate/qr-doge.png" width="90" height="90" alt="DOGE QR" /> |

> ⚠️ Send only the selected asset on the indicated network. Using the wrong network will result in permanent loss of funds.

</details>

</div>

---

## 📄 License

CyberViewer is distributed under the GNU General Public License v3.0 only (SPDX: GPL-3.0-only). See [LICENSE](./LICENSE) for the full license text.

Audio waveforms are analyzed locally in the background using bundled [FFmpeg](https://ffmpeg.org/), including long tracks, and embedded text subtitle tracks are extracted locally with the same binary. Waveform analysis streams samples into a fixed peak array instead of retaining the decoded track in memory. The Windows binary comes from [Gyan's builds](https://www.gyan.dev/ffmpeg/builds/) through [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static), under GPLv3. Its license, build information and corresponding source link are included beside the executable in `resources/app.asar.unpacked/node_modules/ffmpeg-static/`. <!-- license-check: allow -->

This project uses AI coding assistants. See [AI disclosure](AI-DISCLOSURE.md).

Copyright (C) 2026 CyberGems

---

## ❓ FAQ

For frequently asked questions, troubleshooting guides, and detailed configuration instructions, visit the [FAQ](https://github.com/CyberGems/CyberViewer/wiki/FAQ) or the [online documentation](https://cybergems.org/docs/cyberviewer/FAQ).

---

<div align="center" style="background:#0D0F17; border:1px solid rgba(0,255,255,0.12); border-radius:12px; padding:28px 20px; margin-top:32px;">

### Thanks for using CyberViewer! 🎉

Made by [**CyberGems**](https://cybergems.org)

</div>
<p align="center">
  <a href="https://www.reddit.com/submit?url=https%3A%2F%2Fcybergems.org%2Fapps%2Fcyberviewer%2F&title=CyberViewer%3A%20free%20%26%20open-source%20desktop%20tool%20for%20Windows"><img src="https://img.shields.io/badge/Share_on_Reddit-FF4500?style=for-the-badge&logo=reddit&logoColor=white" alt="Share on Reddit" /></a>
  &nbsp;<a href="https://twitter.com/intent/tweet?text=CyberViewer%3A%20free%20%26%20open-source%20desktop%20tool%20for%20Windows&url=https%3A%2F%2Fcybergems.org%2Fapps%2Fcyberviewer%2F"><img src="https://img.shields.io/badge/Share_on_X-1DA1F2?style=for-the-badge&logo=x&logoColor=white" alt="Share on X" /></a>
  &nbsp;<a href="https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fcybergems.org%2Fapps%2Fcyberviewer%2F"><img src="https://img.shields.io/badge/Share_on_Facebook-1877F2?style=for-the-badge&logo=facebook&logoColor=white" alt="Share on Facebook" /></a>
  &nbsp;<a href="mailto:?subject=CyberViewer%3A%20free%20%26%20open-source%20desktop%20tool%20for%20Windows&body=CyberViewer%3A%20free%20%26%20open-source%20desktop%20tool%20for%20Windows%20https%3A%2F%2Fcybergems.org%2Fapps%2Fcyberviewer%2F"><img src="https://img.shields.io/badge/Share_by_Email-EA4335?style=for-the-badge&logo=gmail&logoColor=white" alt="Share by Email" /></a>
  &nbsp;<a href="https://t.me/share/url?url=https%3A%2F%2Fcybergems.org%2Fapps%2Fcyberviewer%2F&text=CyberViewer%3A%20free%20%26%20open-source%20desktop%20tool%20for%20Windows"><img src="https://img.shields.io/badge/Share_on_Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white" alt="Share on Telegram" /></a>
  &nbsp;<a href="https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fcybergems.org%2Fapps%2Fcyberviewer%2F"><img src="https://img.shields.io/badge/Share_on_LinkedIn-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white" alt="Share on LinkedIn" /></a>
</p>

---

## 🔗 See also

More free, open-source, privacy-first apps from [**CyberGems**](https://github.com/CyberGems):

| App | Description |
|:---:|---|
| 🕐&nbsp;[**CyberClock**](https://github.com/CyberGems/CyberClock#readme) | Desktop clock with analog & digital display, calendar, timer, stopwatch and relaxation module. |
| 📢&nbsp;[**CyberFeeds**](https://github.com/CyberGems/CyberFeeds#readme) | High-performance, local-first RSS and Atom reader built for speed, privacy and clean reading. |
| 🚀&nbsp;[**CyberLauncher**](https://github.com/CyberGems/CyberLauncher#readme) | Windows application launcher with hot corners, scheduler, system monitor and integrated terminal. |
| 💻&nbsp;[**CyberManager**](https://github.com/CyberGems/CyberManager#readme) | Lightweight, high-performance task manager, virtualized and NT-native, a powerful Task Manager alternative. |
| 📝&nbsp;[**CyberNotes**](https://github.com/CyberGems/CyberNotes#readme) | Privacy-focused note-taking app with rich text, folders, tabs and bcrypt-protected local storage. |
| ⚡&nbsp;[**CyberPaste**](https://github.com/CyberGems/CyberPaste#readme) | Privacy-first clipboard manager for text, code, images, HTML and files. |
| 📸&nbsp;[**CyberSnap**](https://github.com/CyberGems/CyberSnap#readme) | Screen capture and annotation suite with vector tools, high-speed OCR, screen recording and color picker. |
| ⭐&nbsp;[**CyberTray**](https://github.com/CyberGems/CyberTray#readme) | High-performance tray launcher with hotspots, system monitoring, process manager and a searchable shelf for apps, files and links. |
| 🛡️&nbsp;[**CyberWall**](https://github.com/CyberGems/CyberWall#readme) | User-friendly Windows firewall with real-time per-app rules powered by the WFP kernel engine. |

➡️ **[Browse all apps at cybergems.org](https://cybergems.org)**
