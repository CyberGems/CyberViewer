# The windows-latest image ships with Windows animations turned off, and
# Chromium reports that as prefers-reduced-motion: reduce. The app honors that
# preference, so the smoke suites that assert motion (sidebar marquee, audio
# visualizer) would see a static interface. Turn animations back on for the run
# and print both values so a future image change stays diagnosable.
Add-Type @'
using System.Runtime.InteropServices;
public static class NativeAnimations {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint action, uint param, ref int value, uint winIni);
}
'@

$value = 0
# SPI_GETCLIENTAREAANIMATION
[void][NativeAnimations]::SystemParametersInfo(0x1042, 0, [ref]$value, 0)
Write-Host "Client-area animations before: $value"
if ($value -ne 1) {
  # SPI_SETCLIENTAREAANIMATION with uiParam = TRUE
  [void][NativeAnimations]::SystemParametersInfo(0x1043, 1, [ref]$value, 0)
  $value = 0
  [void][NativeAnimations]::SystemParametersInfo(0x1042, 0, [ref]$value, 0)
  Write-Host "Client-area animations after: $value"
}
