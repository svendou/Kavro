param([Parameter(Mandatory)][string]$Installed)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WindowProbe {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int X,Y,R,B; }
    delegate bool Visitor(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visitor, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,System.Text.StringBuilder title,int count);
    public static IntPtr Workspace(uint pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h,l) => {
            GetWindowThreadProcessId(h,out var owner);
            if (owner!=pid || !IsWindowVisible(h)) return true;
            var title = new System.Text.StringBuilder(256);
            GetWindowText(h,title,256);
            if (title.ToString().Contains("Kavro") && GetWindowRect(h,out var rect) && rect.R-rect.X>400 && rect.B-rect.Y>300) {
                found=h;
                return false;
            }
            return true;
        },IntPtr.Zero);
        return found;
    }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle, out Rect rect);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr handle,int x,int y,int width,int height,bool repaint);
}
"@
function Get-KavroFrame($Handle) {
    $rect = [WindowProbe+Rect]::new()
    if (![WindowProbe]::GetWindowRect($Handle,[ref]$rect)) { throw "Missing window" }
    return $rect
}
foreach ($pass in 1,2) {
    $process = Start-Process -FilePath $Installed -PassThru
    try {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 40
            $process.Refresh()
            $handle = [WindowProbe]::Workspace($process.Id)
            if ($process.HasExited -or $timer.Elapsed.TotalSeconds -gt 25) { throw "No visible workspace, title=$($process.MainWindowTitle)" }
        } until ($handle -ne 0)
        Write-Output "::notice::Startup pid $($process.Id) main $($process.MainWindowHandle) workspace $handle ms $($timer.ElapsedMilliseconds)"
        $frame = Get-KavroFrame $handle
        Write-Output "Pass $pass visible at $($timer.ElapsedMilliseconds) ms, $($frame.X),$($frame.Y)"
        $bitmap = [Drawing.Bitmap]::new(180,120)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            foreach ($sample in 1..10) {
                $graphics.CopyFromScreen($frame.X+60,$frame.Y+60,0,0,$bitmap.Size)
                $white = 0
                foreach ($x in 0..17) {
                    foreach ($y in 0..11) {
                        if ($bitmap.GetPixel($x*10,$y*10).GetBrightness() -gt 0.98) { $white++ }
                    }
                }
                if ($white -eq 216) { throw "White first frame" }
                Start-Sleep -Milliseconds 100
            }
        } finally { $graphics.Dispose(); $bitmap.Dispose() }
        $settled = Get-KavroFrame $handle
        $settingsPath = Join-Path (Split-Path $Installed) "config/user-$env:USERNAME/config.json"
        $config = if (Test-Path -LiteralPath $settingsPath) { Get-Content -Raw -LiteralPath $settingsPath | ConvertFrom-Json }
        $localFrame = Join-Path $env:LOCALAPPDATA 'com.svendou.kavro/main-frame.json'
        $record = if (Test-Path -LiteralPath $localFrame) {Get-Content -Raw -LiteralPath $localFrame}
        Write-Output "::notice::Startup config $(Test-Path -LiteralPath $settingsPath) frame $record size $($frame.R-$frame.X)x$($frame.B-$frame.Y)"
        $mode = $config.'kavro-preferences'.windowMode
        $bounds = $config.'kavro-window-bounds' | ConvertTo-Json -Compress
        Write-Output "::notice::Pass $pass, initial $($frame.X),$($frame.Y) settled $($settled.X),$($settled.Y) mode $mode saved $bounds"
        if ($pass -eq 1) {
            if (![WindowProbe]::MoveWindow($handle,41,48,880,600,$true)) { throw "Move failed" }
            Start-Sleep -Seconds 2
            $saved = Get-KavroFrame $handle
        } elseif ([Math]::Abs($frame.X-$saved.X) -gt 2 -or [Math]::Abs($frame.Y-$saved.Y) -gt 2 -or [Math]::Abs($settled.X-$saved.X) -gt 2 -or [Math]::Abs($settled.Y-$saved.Y) -gt 2) {
            throw "Position changed from $($saved.X),$($saved.Y) to $($frame.X),$($frame.Y) settled $($settled.X),$($settled.Y) mode $mode saved $bounds"
        }
    } finally {
        if (!$process.HasExited) {
            [void]$process.CloseMainWindow()
            if (!$process.WaitForExit(10000)) { $process.Kill(); $process.WaitForExit(); throw "Window failed to close normally" }
        }
    }
}
