# Captures the real Explorer context menu item that CyberViewer adds: the
# thumbnail, app icon and localized label. The item is found through the menu's
# HMENU (MN_GETHMENU + GetMenuItemRect), so the capture works even when the full
# menu is taller than the screen. Sets the label language marker and restores it.
# Requires the CyberViewer shell extension installed and registered for the
# current user (the 1.28+ installer does this).
param(
    [Parameter(Mandatory = $true)][ValidateSet('en', 'es')][string]$Lang,
    [Parameter(Mandatory = $true)][string]$ImagePath,
    [Parameter(Mandatory = $true)][string]$Out,
    [int]$ItemHeight = 100,
    [switch]$DumpItems
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CVPreviewNative {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr extra);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder name, int max);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr hMenu);
  [DllImport("user32.dll")] public static extern bool GetMenuItemRect(IntPtr hWnd, IntPtr hMenu, uint item, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  public static IntPtr[] FindVisibleWindowsByClass(string className) {
    System.Collections.Generic.List<IntPtr> found = new System.Collections.Generic.List<IntPtr>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr extra) {
      if (!IsWindowVisible(hWnd)) return true;
      StringBuilder cls = new StringBuilder(256);
      GetClassName(hWnd, cls, cls.Capacity);
      if (cls.ToString() == className) found.Add(hWnd);
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
}
'@
[void][CVPreviewNative]::SetProcessDpiAwarenessContext([IntPtr](-4))

function Get-ExplorerWindows {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ClassNameProperty, 'CabinetWClass')
    return @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))
}

$image = (Resolve-Path -LiteralPath $ImagePath).Path
$imageLeaf = Split-Path -Leaf $image
$folderName = Split-Path -Leaf (Split-Path -Parent $image)
$outPath = [System.IO.Path]::GetFullPath($Out)
$outDir = Split-Path -Parent $outPath
if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }

$langKey = 'HKCU:\Software\CyberViewer\ContextMenu'
$originalLang = (Get-ItemProperty -Path $langKey -Name Lang -ErrorAction SilentlyContinue).Lang
$before = @(Get-ExplorerWindows | ForEach-Object { [IntPtr]$_.Current.NativeWindowHandle })
$explorerHandle = [IntPtr]::Zero
$menu = [IntPtr]::Zero

try {
    Set-ItemProperty -Path $langKey -Name Lang -Value $Lang
    Start-Process -FilePath explorer.exe -ArgumentList ('/n,/select,"{0}"' -f $image)

    $deadline = (Get-Date).AddSeconds(15)
    $window = $null
    while ((Get-Date) -lt $deadline -and $null -eq $window) {
        Start-Sleep -Milliseconds 250
        foreach ($candidate in Get-ExplorerWindows) {
            $handle = [IntPtr]$candidate.Current.NativeWindowHandle
            if ($before -contains $handle) { continue }
            if ($candidate.Current.Name -notlike "*$folderName*") { continue }
            $window = $candidate
            break
        }
    }
    if ($null -eq $window) { throw "Explorer did not open '$folderName'." }

    $explorerHandle = [IntPtr]$window.Current.NativeWindowHandle
    # Lower half of the screen so the tall menu opens downward and its top band
    # (the preview thumbnail) stays on-screen.
    [void][CVPreviewNative]::ShowWindow($explorerHandle, 9)
    [void][CVPreviewNative]::SetWindowPos($explorerHandle, [IntPtr](-1), 120, 300, 900, 400, 0x0040)
    [void][CVPreviewNative]::SetForegroundWindow($explorerHandle)
    Start-Sleep -Milliseconds 900

    $nameCondition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $imageLeaf)
    $item = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $nameCondition)
    if ($null -eq $item) { throw "Explorer does not expose '$imageLeaf'." }
    try {
        $item.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView()
        Start-Sleep -Milliseconds 250
    } catch { }

    $bounds = $item.Current.BoundingRectangle
    if ($bounds.IsEmpty) { throw "Empty bounds for '$imageLeaf'." }
    Write-Host "Target item: $($item.Current.ControlType.ProgrammaticName) at $($bounds.Left),$($bounds.Top) $($bounds.Width)x$($bounds.Height)"
    $x = [int]($bounds.Left + $bounds.Width / 2)
    $y = [int]($bounds.Top + $bounds.Height / 2)
    $point = New-Object 'CVPreviewNative+POINT'
    $point.X = $x
    $point.Y = $y
    $under = [CVPreviewNative]::GetAncestor([CVPreviewNative]::WindowFromPoint($point), 2)
    if ($under -ne $explorerHandle) { throw "The item at ${x},${y} is covered by another window." }
    [void][CVPreviewNative]::SetCursorPos($x, $y)
    Start-Sleep -Milliseconds 150
    # Close any stray menu left by another window, select the file with a left
    # click, then open its context menu with the keyboard. A synthetic right
    # click can land on a neighboring window's system menu on a busy desktop.
    [CVPreviewNative]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero)
    [CVPreviewNative]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 200
    [CVPreviewNative]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    [CVPreviewNative]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 300
    [CVPreviewNative]::keybd_event(0x10, 0, 0, [UIntPtr]::Zero)
    [CVPreviewNative]::keybd_event(0x79, 0, 0, [UIntPtr]::Zero)
    [CVPreviewNative]::keybd_event(0x79, 0, 2, [UIntPtr]::Zero)
    [CVPreviewNative]::keybd_event(0x10, 0, 2, [UIntPtr]::Zero)

    $deadline = (Get-Date).AddSeconds(10)
    $menu = [IntPtr]::Zero
    $itemRect = New-Object 'CVPreviewNative+RECT'
    $itemIndex = -1
    $dumpedMenu = $false
    while ((Get-Date) -lt $deadline -and $menu -eq [IntPtr]::Zero) {
        foreach ($candidate in [CVPreviewNative]::FindVisibleWindowsByClass('#32768')) {
            $hmenu = [CVPreviewNative]::SendMessage($candidate, 0x01E1, [IntPtr]::Zero, [IntPtr]::Zero)
            if ($DumpItems) {
                $gm = [CVPreviewNative]::GetMenu($candidate)
                Write-Host "menu candidate $($candidate.ToInt64()): hmenu=$($hmenu.ToInt64()) getmenu=$($gm.ToInt64())"
            }
            if ($hmenu -eq [IntPtr]::Zero) { continue }
            $count = [CVPreviewNative]::GetMenuItemCount($hmenu)
            if ($DumpItems -and -not $dumpedMenu) {
                Write-Host "candidate $($candidate.ToInt64()) items=$count"
                for ($d = 0; $d -lt $count; $d++) {
                    $dr = New-Object 'CVPreviewNative+RECT'
                    if ([CVPreviewNative]::GetMenuItemRect($candidate, $hmenu, [uint32]$d, [ref]$dr)) {
                        Write-Host ("  #{0} {1},{2} {3}x{4}" -f $d, $dr.Left, $dr.Top, ($dr.Right - $dr.Left), ($dr.Bottom - $dr.Top))
                    } else {
                        Write-Host "  #$d <no rect>"
                    }
                }
                $dumpedMenu = $true
            }
            for ($i = 0; $i -lt $count; $i++) {
                $r = New-Object 'CVPreviewNative+RECT'
                if (-not [CVPreviewNative]::GetMenuItemRect($candidate, $hmenu, [uint32]$i, [ref]$r)) { continue }
                $w = $r.Right - $r.Left
                $h = $r.Bottom - $r.Top
                if ($w -ge 100 -and $h -ge 100) {
                    $menu = $candidate
                    $itemRect = $r
                    $itemIndex = $i
                    break
                }
            }
            if ($menu -ne [IntPtr]::Zero) { break }
        }
        if ($menu -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 200 }
    }
    if ($menu -eq [IntPtr]::Zero) {
        throw 'The preview item was not found in any open context menu.'
    }

    Start-Sleep -Milliseconds 1800
    # Re-read after the thumbnail finishes loading; the owner-draw item can be
    # re-measured when the preview bitmap arrives.
    $hmenu = [CVPreviewNative]::SendMessage($menu, 0x01E1, [IntPtr]::Zero, [IntPtr]::Zero)
    [void][CVPreviewNative]::GetMenuItemRect($menu, $hmenu, [uint32]$itemIndex, [ref]$itemRect)

    if ($DumpItems) {
        $count = [CVPreviewNative]::GetMenuItemCount($hmenu)
        Write-Host "Menu items: $count"
        for ($i = 0; $i -lt $count; $i++) {
            $r = New-Object 'CVPreviewNative+RECT'
            if ([CVPreviewNative]::GetMenuItemRect($menu, $hmenu, [uint32]$i, [ref]$r)) {
                Write-Host ("  #{0} {1},{2} {3}x{4}" -f $i, $r.Left, $r.Top, ($r.Right - $r.Left), ($r.Bottom - $r.Top))
            }
        }
    }

    $previewW = $itemRect.Right - $itemRect.Left
    $previewH = $itemRect.Bottom - $itemRect.Top
    Write-Host "Preview item rect: $($itemRect.Left),$($itemRect.Top) ${previewW}x${previewH}"
    if ($previewW -lt 100 -or $previewH -lt $ItemHeight) {
        throw "The preview item is too small: ${previewW}x${previewH}."
    }
    $screenHeight = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height
    if ($itemRect.Top -lt 0 -or $itemRect.Bottom -gt $screenHeight) {
        throw "The preview item is off-screen: $($itemRect.Left),$($itemRect.Top) ${previewW}x${previewH} (screen height $screenHeight)."
    }

    $bitmap = New-Object System.Drawing.Bitmap($previewW, $previewH)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen($itemRect.Left, $itemRect.Top, 0, 0, $bitmap.Size)
        $colors = New-Object 'System.Collections.Generic.HashSet[int]'
        $stepX = [Math]::Max(1, [int]($previewW / 32))
        $stepY = [Math]::Max(1, [int]($previewH / 24))
        for ($py = 0; $py -lt $previewH; $py += $stepY) {
            for ($px = 0; $px -lt $previewW; $px += $stepX) {
                [void]$colors.Add($bitmap.GetPixel($px, $py).ToArgb())
            }
        }
        if ($colors.Count -lt 16) { throw "The captured item looks blank ($($colors.Count) colours)." }
        $bitmap.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $graphics.Dispose()
        $bitmap.Dispose()
    }

    $size = (Get-Item -LiteralPath $outPath).Length
    if ($size -lt 3000) { throw "The saved PNG is suspiciously small ($size bytes)." }
    Write-Host "Captured $Lang Explorer preview item (${previewW}x${previewH}) -> $outPath"
} finally {
    if ($menu -ne [IntPtr]::Zero) {
        [CVPreviewNative]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero)
        [CVPreviewNative]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero)
    }
    if ($explorerHandle -ne [IntPtr]::Zero) {
        [void][CVPreviewNative]::SetWindowPos($explorerHandle, [IntPtr](-2), 0, 0, 0, 0, 0x0003)
        [void][CVPreviewNative]::PostMessage($explorerHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
    }
    if ($null -ne $originalLang) {
        Set-ItemProperty -Path $langKey -Name Lang -Value $originalLang
    } else {
        Remove-ItemProperty -Path $langKey -Name Lang -ErrorAction SilentlyContinue
    }
}
