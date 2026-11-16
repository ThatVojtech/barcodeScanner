/**
 * Files for the warehouse PC (Windows): the PowerShell print agent and its installer.
 * Kept ASCII-only, because Windows PowerShell 5.1 reads scripts without BOM in the local code page.
 */
export type AgentRole = 'labels' | 'orders';

export function agentScript(servers: string[], token: string, role: AgentRole = 'labels') {
	const orders = role === 'orders';
	return String.raw`# WMS print agent (${orders ? 'ORDERS: printed orders on the A4 office printer' : 'LABELS'}) - prints shipping labels from the scanners on the Zebra (raw ZPL)
# and Czech product labels on the label printer TJ45 (a picture, through the Windows driver).
# Asks the WMS server every 2 s for the next label. Only outgoing connections, nothing to open in the firewall.
# Installed by install-wms-tisk.cmd, starts with Windows (Startup folder). Log: wms-tisk.log next to this file.

$Servers = @(${servers.map((s) => `'${s}'`).join(', ')})
$Token   = '${token}'
$PrinterMatch = @('GK420', 'ZDesigner', 'Zebra')
$LabelMatch   = @('TJ45', 'TJ-45', 'TJ 45', 'TJ4')
$Role = '${role}'
$A4Match = @('Brother', 'DCP-L', 'L2600', 'HL-L', 'MFC-L')

$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log  = Join-Path $Here '${orders ? 'wms-objednavky.log' : 'wms-tisk.log'}'
# only one copy may run
$mutex = New-Object System.Threading.Mutex($false, '${orders ? 'Global\\WmsTiskOrders' : 'Global\\WmsTiskAgent'}')
if (-not $mutex.WaitOne(0)) { exit }
function Write-Log($m) {
	$line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m
	Add-Content -Path $Log -Value $line
	if ((Get-Item $Log).Length -gt 1MB) { Move-Item $Log ($Log + '.old') -Force }
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RawPrinter {
	[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
	public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
	[DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
	[DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
	[DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int level, DOCINFO di);
	[DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
	[DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
	[DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
	[DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
	public static void Send(string printer, string doc, byte[] data) {
		IntPtr h;
		if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("OpenPrinter failed: " + Marshal.GetLastWin32Error());
		try {
			DOCINFO di = new DOCINFO(); di.pDocName = doc; di.pDataType = "RAW";
			if (StartDocPrinter(h, 1, di) == 0) throw new Exception("StartDocPrinter failed: " + Marshal.GetLastWin32Error());
			StartPagePrinter(h);
			int w;
			bool ok = WritePrinter(h, data, data.Length, out w);
			EndPagePrinter(h); EndDocPrinter(h);
			if (!ok || w != data.Length) throw new Exception("WritePrinter failed: " + Marshal.GetLastWin32Error());
		} finally { ClosePrinter(h); }
	}
}
'@

Add-Type -AssemblyName System.Drawing

function Find-LabelPrinter {
	$all = Get-CimInstance Win32_Printer | Select-Object -ExpandProperty Name
	foreach ($m in $LabelMatch) { $p = $all | Where-Object { $_ -like "*$m*" } | Select-Object -First 1; if ($p) { return $p } }
	return $null
}

function Get-PrinterDpi($name) {
	try {
		$ps = New-Object System.Drawing.Printing.PrinterSettings
		$ps.PrinterName = $name
		$x = $ps.DefaultPageSettings.PrinterResolution.X
		if ($x -gt 0) { return $x }
	} catch {}
	return 203
}

# prints a PNG label (job data: {"png":base64,"w":mm,"h":mm,"copies":n}) on the label printer, 1:1 to the page
function Print-Png($printerName, $data, $title) {
	$d = $data | ConvertFrom-Json
	$bytes = [Convert]::FromBase64String([string]$d.png)
	$ms = New-Object System.IO.MemoryStream(,$bytes)
	$script:pngImg = [System.Drawing.Image]::FromStream($ms)
	try {
		$pd = New-Object System.Drawing.Printing.PrintDocument
		$pd.PrinterSettings.PrinterName = $printerName
		if (-not $pd.PrinterSettings.IsValid) { throw ('printer not valid: ' + $printerName) }
		$pd.DocumentName = $title
		$pd.PrintController = New-Object System.Drawing.Printing.StandardPrintController
		$w = [int][Math]::Round([double]$d.w / 25.4 * 100)
		$h = [int][Math]::Round([double]$d.h / 25.4 * 100)
		$pd.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('WMS label', $w, $h)
		$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
		$pd.DefaultPageSettings.Landscape = $false
		$script:pngLeft = [Math]::Max(1, [int]$d.copies)
		$pd.add_PrintPage({
			param($sender, $e)
			$g = $e.Graphics
			$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
			$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
			$hx = [single]$e.PageSettings.HardMarginX
			$hy = [single]$e.PageSettings.HardMarginY
			$g.DrawImage($script:pngImg, [single](0 - $hx), [single](0 - $hy), [single]$e.PageBounds.Width, [single]$e.PageBounds.Height)
			$script:pngLeft = $script:pngLeft - 1
			$e.HasMorePages = ($script:pngLeft -gt 0)
		})
		$pd.Print()
	} finally {
		$script:pngImg.Dispose()
		$ms.Dispose()
	}
}

function Find-A4Printer {
	$all = Get-CimInstance Win32_Printer | Select-Object -ExpandProperty Name
	foreach ($m in $A4Match) { $p = $all | Where-Object { $_ -like "*$m*" } | Select-Object -First 1; if ($p) { return $p } }
	return $null
}

# prints an order (job data: {"pages":[base64 png, ...],"copies":n}) on A4, every picture = one page
function Print-A4($printerName, $data, $title) {
	$d = $data | ConvertFrom-Json
	$script:a4Imgs = @()
	foreach ($p in @($d.pages)) {
		$bytes = [Convert]::FromBase64String([string]$p)
		$script:a4Imgs += [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(,$bytes)))
	}
	if ($script:a4Imgs.Count -eq 0) { throw 'no pages in the job (sent more than 2 days ago? send it again)' }
	try {
		$pd = New-Object System.Drawing.Printing.PrintDocument
		$pd.PrinterSettings.PrinterName = $printerName
		if (-not $pd.PrinterSettings.IsValid) { throw ('printer not valid: ' + $printerName) }
		$pd.DocumentName = $title
		$pd.PrintController = New-Object System.Drawing.Printing.StandardPrintController
		$a4 = $pd.PrinterSettings.PaperSizes | Where-Object { $_.Kind -eq [System.Drawing.Printing.PaperKind]::A4 } | Select-Object -First 1
		if ($a4) { $pd.DefaultPageSettings.PaperSize = $a4 } else { $pd.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('A4', 827, 1169) }
		$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
		$pd.DefaultPageSettings.Landscape = $false
		$copies = [Math]::Max(1, [int]$d.copies)
		$script:a4Order = @()
		for ($c = 0; $c -lt $copies; $c++) { $script:a4Order += 0..($script:a4Imgs.Count - 1) }
		$script:a4Next = 0
		$pd.add_PrintPage({
			param($sender, $e)
			$g = $e.Graphics
			$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
			$hx = [single]$e.PageSettings.HardMarginX
			$hy = [single]$e.PageSettings.HardMarginY
			$img = $script:a4Imgs[$script:a4Order[$script:a4Next]]
			$g.DrawImage($img, [single](0 - $hx), [single](0 - $hy), [single]$e.PageBounds.Width, [single]$e.PageBounds.Height)
			$script:a4Next = $script:a4Next + 1
			$e.HasMorePages = ($script:a4Next -lt $script:a4Order.Count)
		})
		$pd.Print()
	} finally {
		foreach ($i in $script:a4Imgs) { $i.Dispose() }
	}
}

function Find-Printer {
	$all = Get-CimInstance Win32_Printer | Select-Object -ExpandProperty Name
	foreach ($m in $PrinterMatch) { $p = $all | Where-Object { $_ -like "*$m*" } | Select-Object -First 1; if ($p) { return $p } }
	return $null
}

$headers = @{ 'x-agent-token' = $Token }
$server = $Servers[0]
if ($Role -eq 'orders') {
	$printer = Find-A4Printer
	$labelPrinter = $null
	$labelDpi = 0
	Write-Log ("start (orders), A4 printer: " + $printer + ", server: " + $server)
} else {
	$printer = Find-Printer
	$labelPrinter = Find-LabelPrinter
	$labelDpi = if ($labelPrinter) { Get-PrinterDpi $labelPrinter } else { 203 }
	Write-Log ("start, printer: " + $printer + ", label printer: " + $labelPrinter + " (" + $labelDpi + " dpi), server: " + $server)
}
Write-Log ("printers in Windows: " + ((Get-CimInstance Win32_Printer | Select-Object -ExpandProperty Name) -join ' | '))
$lastError = ''

while ($true) {
	try {
		if ($Role -eq 'orders') {
			if (-not $printer) { $printer = Find-A4Printer }
			$q = '?printer=' + [uri]::EscapeDataString([string]$printer) + '&host=' + [uri]::EscapeDataString($env:COMPUTERNAME) + '&caps=a4'
		} else {
			if (-not $printer) { $printer = Find-Printer }
			if (-not $labelPrinter) { $labelPrinter = Find-LabelPrinter; if ($labelPrinter) { $labelDpi = Get-PrinterDpi $labelPrinter } }
			$q = '?printer=' + [uri]::EscapeDataString([string]$printer) + '&host=' + [uri]::EscapeDataString($env:COMPUTERNAME) +
				'&caps=png&lprinter=' + [uri]::EscapeDataString([string]$labelPrinter) + '&ldpi=' + $labelDpi
		}
		$r = Invoke-RestMethod -Uri ($server + '/api/print-agent/next' + $q) -Headers $headers -TimeoutSec 15
		$lastError = ''
		if ($r.job) {
			$job = $r.job
			try {
				if ($job.kind -eq 'a4') {
					if (-not $printer) { throw 'A4 printer (Brother) not found in Windows' }
					Print-A4 $printer ([string]$job.data) ([string]$job.title)
				} elseif ($job.kind -eq 'png') {
					if (-not $labelPrinter) { throw 'Label printer TJ45 not found in Windows' }
					Print-Png $labelPrinter ([string]$job.data) ([string]$job.title)
				} else {
					if (-not $printer) { throw 'Zebra printer not found in Windows' }
					$bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$job.data)
					[RawPrinter]::Send($printer, [string]$job.title, $bytes)
				}
				Write-Log ("printed #" + $job.id + " " + $job.title)
				$body = @{ id = $job.id; ok = $true } | ConvertTo-Json
			} catch {
				Write-Log ("print failed #" + $job.id + ": " + $_.Exception.Message)
				$body = @{ id = $job.id; ok = $false; error = $_.Exception.Message } | ConvertTo-Json
			}
			Invoke-RestMethod -Method Post -Uri ($server + '/api/print-agent/done') -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null
			continue
		}
	} catch {
		$msg = $_.Exception.Message
		if ($msg -ne $lastError) { Write-Log ("server " + $server + ": " + $msg); $lastError = $msg }
		# try the other address next time (IP can change; the .local name follows the Mac)
		$i = [array]::IndexOf($Servers, $server); $server = $Servers[($i + 1) % $Servers.Count]
		Start-Sleep -Seconds 5
	}
	Start-Sleep -Seconds 2
}
`.replace(/\n/g, '\r\n');
}

export function installScript(role: AgentRole = 'labels') {
	const name = role === 'orders' ? 'wms-objednavky' : 'wms-tisk';
	const dir = role === 'orders' ? 'WMS-objednavky' : 'WMS-tisk';
	// a backslash right before \${…} would stop the substitution in String.raw
	const BS = '\\';
	return String.raw`@echo off
rem Installs the WMS print agent: copies it to %USERPROFILE%${BS}${dir} and starts it with Windows.
set DIR=%USERPROFILE%${BS}${dir}
if not exist "%DIR%" mkdir "%DIR%"
copy /Y "%~dp0${name}.ps1" "%DIR%${BS}${name}.ps1" >nul
if errorlevel 1 (echo Soubor ${name}.ps1 musi byt ve stejne slozce jako tento instalator. & pause & exit /b 1)
set STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
> "%STARTUP%${BS}${name}.cmd" echo @start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%DIR%${BS}${name}.ps1"
rem stop an older copy that may be running
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*${name}.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%DIR%${BS}${name}.ps1"
echo.
echo Hotovo. Tiskovy pomocnik bezi a spusti se sam po kazdem zapnuti PC.
echo Log je v %DIR%${BS}${name}.log
echo ${role === 'orders' ? 'Na admin strance WMS (Tiskarny) das "Testovaci objednavka" a mela by vyjet z tiskarny Brother.' : 'Na admin strance WMS das "Testovaci stitek" a mel by vyjet ze Zebry.'}
echo.
pause
`.replace(/\n/g, '\r\n');
}
