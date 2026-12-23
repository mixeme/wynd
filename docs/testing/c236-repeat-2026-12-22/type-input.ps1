param([int]$x, [int]$y, [string]$text, [int]$hwnd, [int]$x2, [int]$y2)

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class InpW {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int s);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public struct INPUT { public uint type; public KEYBDINPUT ki; public IntPtr extra; }
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; }
  public static void Key(ushort scan, uint flags) {
    INPUT[] inp = new INPUT[1];
    inp[0].type = 1;
    inp[0].ki.wScan = scan;
    inp[0].ki.dwFlags = flags;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void TypeText(string s) {
    foreach (char c in s) {
      Key((ushort)c, 4);
      System.Threading.Thread.Sleep(15);
      Key((ushort)c, 4 | 2);
      System.Threading.Thread.Sleep(15);
    }
  }
}
'@

[InpW]::SetForegroundWindow([IntPtr]$hwnd) | Out-Null
Start-Sleep -Milliseconds 300
[InpW]::SetCursorPos($x, $y) | Out-Null
Start-Sleep -Milliseconds 150
[InpW]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60
[InpW]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
Start-Sleep -Milliseconds 300
if ($text -ne '') { [InpW]::TypeText($text) }
Start-Sleep -Milliseconds 200
if ($x2 -gt 0) {
  [InpW]::SetCursorPos($x2, $y2) | Out-Null
  Start-Sleep -Milliseconds 150
  [InpW]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60
  [InpW]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
}
Write-Host INPUT_DONE
