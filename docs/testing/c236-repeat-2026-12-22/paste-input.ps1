param([int]$x, [int]$y, [string]$text, [int]$hwnd, [int]$x2, [int]$y2, [string]$text2)

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class InpP {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@

function ClickAt([int]$cx, [int]$cy) {
  [InpP]::SetCursorPos($cx, $cy) | Out-Null
  Start-Sleep -Milliseconds 150
  [InpP]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60
  [InpP]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 300
}
function PasteText([string]$t) {
  Set-Clipboard -Value $t
  Start-Sleep -Milliseconds 200
  [InpP]::keybd_event(0x11,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [InpP]::keybd_event(0x56,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [InpP]::keybd_event(0x56,0,2,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [InpP]::keybd_event(0x11,0,2,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 300
}

[InpP]::SetForegroundWindow([IntPtr]$hwnd) | Out-Null
Start-Sleep -Milliseconds 400
ClickAt $x $y
if ($text -ne '') { PasteText $text }
if ($x2 -gt 0) {
  ClickAt $x2 $y2
  if ($text2 -ne '') { PasteText $text2 }
}
Set-Clipboard -Value ' '
Write-Host PASTE_DONE
