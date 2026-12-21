@echo off
set "SEPTY_BAT_PATH=%~f0"
set "SEPTY_PS_PATH=%TEMP%\septy-print-bridge.ps1"
title Septy POS - Bridge Print USB Thermal (ESC/POS RAW)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c=[System.IO.File]::ReadAllText($env:SEPTY_BAT_PATH,[System.Text.Encoding]::UTF8);$m='###'+'PS_START'+'###';$i=$c.IndexOf($m);[System.IO.File]::WriteAllText($env:SEPTY_PS_PATH,$c.Substring($i+$m.Length).TrimStart(),(New-Object System.Text.UTF8Encoding($false)))"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SEPTY_PS_PATH%"
pause
exit /b
###PS_START###
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = "Stop"

$rawHelperSrc = @"
using System;
using System.Runtime.InteropServices;

public class SeptyRawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class DOCINFOA {
        [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterA", SetLastError = true, CharSet = CharSet.Ansi, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool OpenPrinter([MarshalAs(UnmanagedType.LPStr)] string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterA", SetLastError = true, CharSet = CharSet.Ansi, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

    public static int SendBytes(string printerName, byte[] bytes) {
        IntPtr hPrinter = IntPtr.Zero;
        DOCINFOA di = new DOCINFOA();
        di.pDocName = "Septy POS Struk";
        di.pDataType = "RAW";
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            throw new Exception("Gagal membuka printer '" + printerName + "' (Win32 error " + Marshal.GetLastWin32Error() + ")");
        }
        try {
            if (!StartDocPrinter(hPrinter, 1, di)) {
                throw new Exception("StartDocPrinter gagal (Win32 error " + Marshal.GetLastWin32Error() + ")");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new Exception("StartPagePrinter gagal (Win32 error " + Marshal.GetLastWin32Error() + ")");
                }
                try {
                    IntPtr pUnmanaged = Marshal.AllocCoTaskMem(bytes.Length);
                    try {
                        Marshal.Copy(bytes, 0, pUnmanaged, bytes.Length);
                        int written = 0;
                        if (!WritePrinter(hPrinter, pUnmanaged, bytes.Length, out written)) {
                            throw new Exception("WritePrinter gagal (Win32 error " + Marshal.GetLastWin32Error() + ")");
                        }
                        return written;
                    } finally {
                        Marshal.FreeCoTaskMem(pUnmanaged);
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@

Add-Type -TypeDefinition $rawHelperSrc -Language CSharp

Clear-Host
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "   SEPTY POS - BRIDGE PRINT USB THERMAL (ESC/POS RAW)" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host ""

$printers = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters)
if ($printers.Count -eq 0) {
    Write-Host "Tidak ada printer terpasang di Windows!" -ForegroundColor Red
    exit 1
}

$defaultIdx = 0
for ($i = 0; $i -lt $printers.Count; $i++) {
    $marker = ""
    if ($printers[$i] -match "58|80|POS|RONGTA|RPP|XP-|Xprinter|Eppos|Thermal|Panda|Zjiang|VSC|Printer") {
        if ($printers[$i] -notmatch "OneNote|PDF|Fax|XPS") {
            if ($defaultIdx -eq 0) { $defaultIdx = $i }
            $marker = " [REKOMENDASI]"
        }
    }
    Write-Host ("  [{0}] {1}{2}" -f ($i + 1), $printers[$i], $marker)
}

Write-Host ""
$promptDefault = $defaultIdx + 1
$choice = Read-Host "Pilih nomor printer thermal [Enter = $promptDefault]"
if ([string]::IsNullOrWhiteSpace($choice)) {
    $selectedIndex = $defaultIdx
} else {
    $parsed = 0
    if ([int]::TryParse($choice.Trim(), [ref]$parsed) -and $parsed -ge 1 -and $parsed -le $printers.Count) {
        $selectedIndex = $parsed - 1
    } else {
        $selectedIndex = $defaultIdx
    }
}

$selectedPrinter = $printers[$selectedIndex]
Write-Host ""
Write-Host "Printer aktif : $selectedPrinter" -ForegroundColor Green

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:19100/")
$listener.Start()

Write-Host "Bridge aktif  : http://127.0.0.1:19100" -ForegroundColor Green
Write-Host "Biarkan jendela ini tetap terbuka saat mencetak struk di browser." -ForegroundColor Yellow
Write-Host ""

function Add-CorsHeaders($res) {
    $res.Headers["Access-Control-Allow-Origin"] = "*"
    $res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    $res.Headers["Access-Control-Allow-Headers"] = "Content-Type, Access-Control-Request-Private-Network"
    $res.Headers["Access-Control-Allow-Private-Network"] = "true"
}

function Write-Json($res, [int]$code, [string]$json) {
    $res.StatusCode = $code
    $res.ContentType = "application/json; charset=utf-8"
    $buf = [System.Text.Encoding]::UTF8.GetBytes($json)
    $res.ContentLength64 = $buf.Length
    $res.OutputStream.Write($buf, 0, $buf.Length)
    $res.Close()
}

while ($listener.IsListening) {
    try {
        $ctx = $listener.GetContext()
        $req = $ctx.Request
        $res = $ctx.Response
        Add-CorsHeaders $res

        if ($req.HttpMethod -eq "OPTIONS") {
            $res.StatusCode = 204
            $res.Close()
            continue
        }

        if ($req.HttpMethod -eq "GET" -and $req.Url.AbsolutePath -eq "/status") {
            $escaped = $selectedPrinter.Replace('\', '\\').Replace('"', '\"')
            Write-Json $res 200 ("{""ok"":true,""printer"":""$escaped""}")
            continue
        }

        if ($req.HttpMethod -eq "POST" -and $req.Url.AbsolutePath -eq "/print") {
            $ms = New-Object System.IO.MemoryStream
            $req.InputStream.CopyTo($ms)
            $bytes = $ms.ToArray()
            $ms.Dispose()
            if ($bytes.Length -eq 0) {
                Write-Json $res 400 '{"ok":false,"message":"Data struk kosong."}'
                continue
            }
            $written = [SeptyRawPrinter]::SendBytes($selectedPrinter, $bytes)
            Write-Host ("[{0}] Cetak RAW OK -> {1} bytes ke {2}" -f (Get-Date -Format "HH:mm:ss"), $written, $selectedPrinter) -ForegroundColor Cyan
            Write-Json $res 200 ("{""ok"":true,""bytes"":$written}")
            continue
        }

        Write-Json $res 404 '{"ok":false,"message":"Endpoint tidak ditemukan."}'
    } catch {
        Write-Host ("Error cetak: " + $_.Exception.Message) -ForegroundColor Red
        try {
            $msg = $_.Exception.Message.Replace('\', '\\').Replace('"', '\"')
            Write-Json $ctx.Response 500 ("{""ok"":false,""message"":""$msg""}")
        } catch {}
    }
}
