; CyberViewer NSIS customizations (electron-builder include)
; - Independent image, video and audio default-app options (checked by default)
; - Per-user HKCU associations when the option is enabled
; - Cleanup on uninstall
;
; electron-builder compiles this script twice (installer + uninstaller with
; BUILD_UNINSTALLER) and treats NSIS warnings as errors. Rules of thumb:
; - No unused `Var` (use register variables for the checkbox page instead)
; - Guard install-only Page/Functions with !ifndef BUILD_UNINSTALLER
; - Avoid MUI_HEADER_TEXT (not always defined in this include context)

!include "nsDialogs.nsh"
!include "LogicLib.nsh"

; LangStrings for custom page localization.
; The language IDs are the Windows LCIDs electron-builder uses for
; `installerLanguages` in package.json: en_US 1033, es_ES 3082, de_DE 1031,
; fr_FR 1036, it_IT 1040 and pt_BR 1046. Every installer language needs a
; LangString here, because the custom page renders in whichever language the
; installer resolved from the OS locale.
LangString CV_DefaultViewerTitle 1033 "Default apps"
LangString CV_DefaultViewerTitle 3082 "Aplicaciones predeterminadas"
LangString CV_DefaultViewerTitle 1031 "Standard-Apps"
LangString CV_DefaultViewerTitle 1036 "Applications par défaut"
LangString CV_DefaultViewerTitle 1040 "App predefinite"
LangString CV_DefaultViewerTitle 1046 "Aplicativos padrão"

; The dialog title is a fixed literal, not a LangString: NSIS resolves
; `$(Name)` once when the installer starts and caches it, so a translated
; title would keep the launch language even after a choice in this dialog.
!define MUI_LANGDLL_WINDOWTITLE "CyberViewer"

LangString CV_LANGDLL_INFO 1033 "Select the installer language.$\r$\nIt applies to the installer only."
LangString CV_LANGDLL_INFO 1031 "Wählen Sie die Sprache des Installers.$\r$\nSie gilt nur für den Installer."
LangString CV_LANGDLL_INFO 1036 "Choisissez la langue de l'installateur.$\r$\nElle s'applique uniquement à l'installateur."
LangString CV_LANGDLL_INFO 1040 "Scegli la lingua del programma di installazione.$\r$\nVale solo per il programma di installazione."
LangString CV_LANGDLL_INFO 1046 "Selecione o idioma do instalador.$\r$\nAplica-se apenas ao instalador."
LangString CV_LANGDLL_INFO 3082 "Selecciona el idioma del instalador.$\r$\nSolo se aplica al instalador."
!define MUI_LANGDLL_INFO "$(CV_LANGDLL_INFO)"

LangString CV_DefaultViewerBody 1033 "Choose which file groups CyberViewer should open by default.$\r$\n$\r$\nAudio: MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A.$\r$\n$\r$\nYou can change these choices later in Windows Settings > Apps > Default apps."
LangString CV_DefaultViewerBody 3082 "Elige los grupos de archivos que CyberViewer abrirá de forma predeterminada.$\r$\n$\r$\nAudio: MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A.$\r$\n$\r$\nPuedes cambiar estas opciones después en Configuración de Windows > Aplicaciones > Aplicaciones predeterminadas."
LangString CV_DefaultViewerBody 1031 "Wählen Sie, welche Dateigruppen CyberViewer standardmäßig öffnen soll.$\r$\n$\r$\nAudio: MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A.$\r$\n$\r$\nSie können diese Auswahl später unter Windows-Einstellungen > Apps > Standard-Apps ändern."
LangString CV_DefaultViewerBody 1036 "Choisissez les groupes de fichiers que CyberViewer doit ouvrir par défaut.$\r$\n$\r$\nAudio : MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A.$\r$\n$\r$\nVous pouvez modifier ces choix plus tard dans Paramètres Windows > Applications > Applications par défaut."
LangString CV_DefaultViewerBody 1040 "Scegli quali gruppi di file CyberViewer deve aprire per impostazione predefinita.$\r$\n$\r$\nAudio: MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A.$\r$\n$\r$\nPuoi modificare queste scelte in seguito in Impostazioni di Windows > App > App predefinite."
LangString CV_DefaultViewerBody 1046 "Escolha quais grupos de arquivos o CyberViewer deve abrir por padrão.$\r$\n$\r$\nÁudio: MP3, WAV, FLAC, OGG, OGA, OPUS, AAC, M4A.$\r$\n$\r$\nVocê pode alterar essas escolhas depois em Configurações do Windows > Aplicativos > Aplicativos padrão."

LangString CV_DefaultViewerCheckbox 1033 "Set CyberViewer as the default image viewer"
LangString CV_DefaultViewerCheckbox 3082 "Establecer CyberViewer como el visor de imágenes predeterminado"
LangString CV_DefaultViewerCheckbox 1031 "CyberViewer als Standard-Bildbetrachter festlegen"
LangString CV_DefaultViewerCheckbox 1036 "Définir CyberViewer comme visionneuse d'images par défaut"
LangString CV_DefaultViewerCheckbox 1040 "Imposta CyberViewer come visualizzatore di immagini predefinito"
LangString CV_DefaultViewerCheckbox 1046 "Definir o CyberViewer como visualizador de imagens padrão"

LangString CV_VideoViewerCheckbox 1033 "Set CyberViewer as the default video player"
LangString CV_VideoViewerCheckbox 3082 "Establecer CyberViewer como el reproductor de video predeterminado"
LangString CV_VideoViewerCheckbox 1031 "CyberViewer als Standard-Videoplayer festlegen"
LangString CV_VideoViewerCheckbox 1036 "Définir CyberViewer comme lecteur vidéo par défaut"
LangString CV_VideoViewerCheckbox 1040 "Imposta CyberViewer come lettore video predefinito"
LangString CV_VideoViewerCheckbox 1046 "Definir o CyberViewer como reprodutor de vídeo padrão"

LangString CV_AudioViewerCheckbox 1033 "Set CyberViewer as the default audio player"
LangString CV_AudioViewerCheckbox 3082 "Establecer CyberViewer como el reproductor de audio predeterminado"
LangString CV_AudioViewerCheckbox 1031 "CyberViewer als Standard-Audioplayer festlegen"
LangString CV_AudioViewerCheckbox 1036 "Définir CyberViewer comme lecteur audio par défaut"
LangString CV_AudioViewerCheckbox 1040 "Imposta CyberViewer come lettore audio predefinito"
LangString CV_AudioViewerCheckbox 1046 "Definir o CyberViewer como reprodutor de áudio padrão"

; $R9 = image flag, $R7 = video flag, $R6 = audio flag (1 = yes, 0 = no).
; All three default ON for silent installs.
!macro customInit
  StrCpy $R9 1
  StrCpy $R7 1
  StrCpy $R6 1
!macroend

; Shown after directory page, before files are installed (installer pass only)
!macro customPageAfterChangeDir
  !ifndef BUILD_UNINSTALLER
    Page custom CV_DefaultViewerPage_Show CV_DefaultViewerPage_Leave
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
Function CV_DefaultViewerPage_Show
  ; In-app updates run the Setup with /S. Custom pages can still appear
  ; unless we abort when silent — keep the wizard for manual installs only.
  IfSilent 0 +2
  Abort

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ; The title uses a single 16u line so the body gets 58u: the translations
  ; are longer than English and need one more line than it does, and the
  ; checkbox rows cannot move lower without hitting the dialog's bottom edge.
  ${NSD_CreateLabel} 0 0 100% 16u "$(CV_DefaultViewerTitle)"
  Pop $1

  ${NSD_CreateLabel} 0 18u 100% 58u "$(CV_DefaultViewerBody)"
  Pop $2

  ${NSD_CreateCheckbox} 0 78u 100% 14u "$(CV_DefaultViewerCheckbox)"
  Pop $R8
  ${NSD_Check} $R8

  ${NSD_CreateCheckbox} 0 96u 100% 14u "$(CV_VideoViewerCheckbox)"
  Pop $R7
  ${NSD_Check} $R7

  ${NSD_CreateCheckbox} 0 114u 100% 14u "$(CV_AudioViewerCheckbox)"
  Pop $R6
  ${NSD_Check} $R6

  nsDialogs::Show
FunctionEnd

Function CV_DefaultViewerPage_Leave
  ; 1 = checked, 0 = unchecked ($R9 images, $R7 videos, $R6 audio)
  ${NSD_GetState} $R8 $R9
  ${NSD_GetState} $R7 $R7
  ${NSD_GetState} $R6 $R6
FunctionEnd
!endif

; Write a single ProgID + extension default under HKCU (current user)
!macro CV_WriteFileAssoc EXT PROGID DESC
  WriteRegStr HKCU "Software\Classes\${PROGID}" "" "${DESC}"
  WriteRegStr HKCU "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell" "" "open"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open" "" "Open"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\${EXT}" "" "${PROGID}"
  WriteRegStr HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}" ""
!macroend

; ── Explorer preview shell extension ──────────────────────────────────────
;
; Registers CyberViewerShellExt.dll as a context-menu handler for image files.
; The handler draws a thumbnail of the file inside the classic right-click menu
; and opens it in CyberViewer when clicked.
;
; Registration is per-user under HKCU, matching the file associations above, so
; it needs no elevation. The DLL is copied next to the executable by
; extraResources, which is where the handler looks for CyberViewer.exe.
;
; The handler is only registered for image extensions: it has nothing useful to
; show for video or audio, and loading a DLL into Explorer for those files
; would be pure overhead.

!define CV_SHELLEXT_CLSID "{7F3C9A21-5D84-4E6B-9A17-C2D8E4F60123}"
; extraResources lands in resources\, not beside the executable.
!define CV_SHELLEXT_DLL "resources\CyberViewerShellExt.dll"

!macro CV_RegisterShellExt
  ${If} ${FileExists} "$INSTDIR\${CV_SHELLEXT_DLL}"
    WriteRegStr HKCU "Software\Classes\CLSID\${CV_SHELLEXT_CLSID}" "" "CyberViewer Preview"
    WriteRegStr HKCU "Software\Classes\CLSID\${CV_SHELLEXT_CLSID}\InprocServer32" "" "$INSTDIR\${CV_SHELLEXT_DLL}"
    WriteRegStr HKCU "Software\Classes\CLSID\${CV_SHELLEXT_CLSID}\InprocServer32" "ThreadingModel" "Apartment"

    ; Keep this list in sync with kImageExtensions in CyberViewerShellExt.cpp.
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpg\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpeg\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.png\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.gif\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.webp\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.bmp\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.tif\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.tiff\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.ico\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.avif\shellex\ContextMenuHandlers\CyberViewer" "" "${CV_SHELLEXT_CLSID}"

    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
!macroend

; The shell extension reads its label language from this marker, which the app
; also writes on every registration. Writing it here means the menu item is in
; the right language from the first right-click, before the app has ever run.
; The installer has no way to know the app's language setting, so it records the
; Windows UI language, which is what the app resolves 'auto' to anyway.
!macro CV_WriteLanguageMarker
  ; $R5, not $R9: customInstall keeps the image checkbox flag in $R9.
  ${If} $LANGUAGE == 1034
    StrCpy $R5 "es"
  ${ElseIf} $LANGUAGE == 1031
    StrCpy $R5 "de"
  ${ElseIf} $LANGUAGE == 1036
    StrCpy $R5 "fr"
  ${ElseIf} $LANGUAGE == 1040
    StrCpy $R5 "it"
  ${ElseIf} $LANGUAGE == 1046
    StrCpy $R5 "pt"
  ${Else}
    StrCpy $R5 "en"
  ${EndIf}
  WriteRegStr HKCU "Software\CyberViewer\ContextMenu" "Lang" "$R5"
!macroend

!macro CV_UnregisterShellExt
  ; Remove only our own handler entries, never another app's.
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpg\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpeg\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.png\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.gif\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.webp\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.bmp\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.tif\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.tiff\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.ico\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.avif\shellex\ContextMenuHandlers\CyberViewer"
  DeleteRegKey HKCU "Software\Classes\CLSID\${CV_SHELLEXT_CLSID}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customInstall
  ; electron-builder 24 writes neither the Add/Remove Programs URL values
  ; nor Comments. APP_DESCRIPTION comes from description in package.json;
  ; UNINSTALL_APP_KEY is a command-line define, available in this header.
  WriteRegStr SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "URLInfoAbout" "https://cybergems.org"
  WriteRegStr SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "URLUpdateInfo" "https://cybergems.org"
  WriteRegStr SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "HelpLink" "https://cybergems.org"
  WriteRegStr SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "Comments" "${APP_DESCRIPTION}"
  ; Only when user left the image checkbox checked (or silent install default)
  ${If} $R9 == 1
    !insertmacro CV_WriteFileAssoc ".jpg"  "CyberViewer.jpg"  "JPEG Image"
    !insertmacro CV_WriteFileAssoc ".jpeg" "CyberViewer.jpg"  "JPEG Image"
    !insertmacro CV_WriteFileAssoc ".png"  "CyberViewer.png"  "PNG Image"
    !insertmacro CV_WriteFileAssoc ".gif"  "CyberViewer.gif"  "GIF Image"
    !insertmacro CV_WriteFileAssoc ".webp" "CyberViewer.webp" "WebP Image"
    !insertmacro CV_WriteFileAssoc ".bmp"  "CyberViewer.bmp"  "BMP Image"
    !insertmacro CV_WriteFileAssoc ".tif"  "CyberViewer.tiff" "TIFF Image"
    !insertmacro CV_WriteFileAssoc ".tiff" "CyberViewer.tiff" "TIFF Image"
    !insertmacro CV_WriteFileAssoc ".ico"  "CyberViewer.ico"  "Icon Image"
    !insertmacro CV_WriteFileAssoc ".avif" "CyberViewer.avif" "AVIF Image"
  ${EndIf}

  ; Only when user left the video checkbox checked (or silent install default)
  ${If} $R7 == 1
    !insertmacro CV_WriteFileAssoc ".mp4"  "CyberViewer.video" "Video"
    !insertmacro CV_WriteFileAssoc ".m4v"  "CyberViewer.video" "Video"
    !insertmacro CV_WriteFileAssoc ".webm" "CyberViewer.video" "Video"
    !insertmacro CV_WriteFileAssoc ".mov"  "CyberViewer.video" "Video"
    !insertmacro CV_WriteFileAssoc ".mkv"  "CyberViewer.video" "Video"
  ${EndIf}

  ${If} $R6 == 1
    !insertmacro CV_WriteFileAssoc ".mp3"  "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".wav"  "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".flac" "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".ogg" "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".oga" "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".opus" "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".aac" "CyberViewer.audio" "Audio"
    !insertmacro CV_WriteFileAssoc ".m4a" "CyberViewer.audio" "Audio"
  ${EndIf}

  ${If} $R9 == 1
    ${OrIf} $R7 == 1
    ${OrIf} $R6 == 1
    WriteRegStr HKCU "Software\CyberViewer\Capabilities" "ApplicationName" "CyberViewer"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities" "ApplicationDescription" "CyberViewer image, video and audio viewer"
  ${EndIf}

  ${If} $R9 == 1
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".jpg" "CyberViewer.jpg"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".jpeg" "CyberViewer.jpg"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".png" "CyberViewer.png"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".gif" "CyberViewer.gif"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".webp" "CyberViewer.webp"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".bmp" "CyberViewer.bmp"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".tif" "CyberViewer.tiff"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".tiff" "CyberViewer.tiff"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".ico" "CyberViewer.ico"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".avif" "CyberViewer.avif"
  ${EndIf}

  ${If} $R7 == 1
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".mp4" "CyberViewer.video"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".m4v" "CyberViewer.video"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".webm" "CyberViewer.video"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".mov" "CyberViewer.video"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".mkv" "CyberViewer.video"
  ${EndIf}

  ${If} $R6 == 1
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".mp3" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".wav" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".flac" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".ogg" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".oga" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".opus" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".aac" "CyberViewer.audio"
    WriteRegStr HKCU "Software\CyberViewer\Capabilities\FileAssociations" ".m4a" "CyberViewer.audio"
  ${EndIf}

  ${If} $R9 == 1
    ${OrIf} $R7 == 1
    ${OrIf} $R6 == 1
    WriteRegStr HKCU "Software\RegisteredApplications" "CyberViewer" "Software\CyberViewer\Capabilities"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}

  ; The Explorer preview menu follows the image checkbox: it only makes sense
  ; for users who let CyberViewer handle images.
  ${If} $R9 == 1
    !insertmacro CV_RegisterShellExt
    !insertmacro CV_WriteLanguageMarker
  ${EndIf}
!macroend

!macro customUnInstall
  ; Best-effort cleanup of per-user defaults we may have written. Our ProgID
  ; keys go away entirely; the extension default values are cleared only when
  ; they still point at us, so third-party choices are never touched.
  DeleteRegKey HKCU "Software\Classes\CyberViewer.jpg"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.png"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.gif"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.webp"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.bmp"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.tiff"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.ico"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.avif"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.video"
  DeleteRegKey HKCU "Software\Classes\CyberViewer.audio"
  ClearErrors
  ReadRegStr $R8 HKCU "Software\Classes\.jpg" ""
  ${If} $R8 == "CyberViewer.jpg"
    DeleteRegValue HKCU "Software\Classes\.jpg" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.jpeg" ""
  ${If} $R8 == "CyberViewer.jpg"
    DeleteRegValue HKCU "Software\Classes\.jpeg" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.png" ""
  ${If} $R8 == "CyberViewer.png"
    DeleteRegValue HKCU "Software\Classes\.png" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.gif" ""
  ${If} $R8 == "CyberViewer.gif"
    DeleteRegValue HKCU "Software\Classes\.gif" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.webp" ""
  ${If} $R8 == "CyberViewer.webp"
    DeleteRegValue HKCU "Software\Classes\.webp" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.bmp" ""
  ${If} $R8 == "CyberViewer.bmp"
    DeleteRegValue HKCU "Software\Classes\.bmp" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.tif" ""
  ${If} $R8 == "CyberViewer.tiff"
    DeleteRegValue HKCU "Software\Classes\.tif" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.tiff" ""
  ${If} $R8 == "CyberViewer.tiff"
    DeleteRegValue HKCU "Software\Classes\.tiff" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.ico" ""
  ${If} $R8 == "CyberViewer.ico"
    DeleteRegValue HKCU "Software\Classes\.ico" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.avif" ""
  ${If} $R8 == "CyberViewer.avif"
    DeleteRegValue HKCU "Software\Classes\.avif" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.mp4" ""
  ${If} $R8 == "CyberViewer.video"
    DeleteRegValue HKCU "Software\Classes\.mp4" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.m4v" ""
  ${If} $R8 == "CyberViewer.video"
    DeleteRegValue HKCU "Software\Classes\.m4v" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.webm" ""
  ${If} $R8 == "CyberViewer.video"
    DeleteRegValue HKCU "Software\Classes\.webm" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.mov" ""
  ${If} $R8 == "CyberViewer.video"
    DeleteRegValue HKCU "Software\Classes\.mov" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.mkv" ""
  ${If} $R8 == "CyberViewer.video"
    DeleteRegValue HKCU "Software\Classes\.mkv" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.mp3" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.mp3" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.wav" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.wav" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.flac" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.flac" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.ogg" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.ogg" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.oga" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.oga" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.opus" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.opus" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.aac" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.aac" ""
  ${EndIf}
  ReadRegStr $R8 HKCU "Software\Classes\.m4a" ""
  ${If} $R8 == "CyberViewer.audio"
    DeleteRegValue HKCU "Software\Classes\.m4a" ""
  ${EndIf}
  DeleteRegKey HKCU "Software\CyberViewer"
  DeleteRegValue HKCU "Software\RegisteredApplications" "CyberViewer"
  !insertmacro CV_UnregisterShellExt
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
