param(
    [string]$OutputExe
)
. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot

$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc)) {
    throw "Missing C# compiler at $csc"
}

$source = Join-Path $ProjectRoot 'scripts\desktop\Connection.cs'
if (!(Test-Path -LiteralPath $source)) {
    throw "Missing desktop source: $source"
}

$outDir = Join-Path $ProjectRoot 'artifacts'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
if (!$OutputExe) { $OutputExe = Join-Path $outDir 'Connection.exe' }

# Generate Connection.ico matching web/icon.svg (dark panel + warm gold >_)
Add-Type -AssemblyName System.Drawing
$iconPath = Join-Path $outDir 'Connection.ico'
$sizes = @(16, 32, 48, 256)
$pngBlobs = New-Object System.Collections.Generic.List[byte[]]
foreach ($sz in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap $sz, $sz
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($sz * 0.06)
    $w = [float]($sz - 2 * $pad)
    $radius = [float]($sz * 0.22)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $radius * 2
    $path.AddArc($pad, $pad, $d, $d, 180, 90)
    $path.AddArc($pad + $w - $d, $pad, $d, $d, 270, 90)
    $path.AddArc($pad + $w - $d, $pad + $w - $d, $d, $d, 0, 90)
    $path.AddArc($pad, $pad + $w - $d, $d, $d, 90, 90)
    $path.CloseFigure()

    $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(33, 37, 43))
    $borderPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(62, 68, 81)), ([float][Math]::Max(1.0, $sz / 16.0))
    $g.FillPath($bgBrush, $path)
    $g.DrawPath($borderPen, $path)

    $goldPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(235, 195, 105)), ([float][Math]::Max(1.8, $sz * 0.11))
    $goldPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $goldPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $goldPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    # ">" glyph
    $pts = [System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF ([float]($sz * 0.26), [float]($sz * 0.33))),
        (New-Object System.Drawing.PointF ([float]($sz * 0.48), [float]($sz * 0.50))),
        (New-Object System.Drawing.PointF ([float]($sz * 0.26), [float]($sz * 0.67)))
    )
    $g.DrawLines($goldPen, $pts)
    # "_" glyph
    $g.DrawLine($goldPen, [float]($sz * 0.52), [float]($sz * 0.67), [float]($sz * 0.76), [float]($sz * 0.67))

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngBlobs.Add($ms.ToArray())
    $ms.Dispose(); $goldPen.Dispose(); $borderPen.Dispose(); $bgBrush.Dispose(); $path.Dispose(); $g.Dispose(); $bmp.Dispose()
}

$fs = [System.IO.File]::Open($iconPath, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0) # reserved
$bw.Write([uint16]1) # icon type
$bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]
    $blob = $pngBlobs[$i]
    $bw.Write([byte]($(if ($sz -ge 256) { 0 } else { $sz })))
    $bw.Write([byte]($(if ($sz -ge 256) { 0 } else { $sz })))
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]$blob.Length)
    $bw.Write([uint32]$offset)
    $offset += $blob.Length
}
foreach ($blob in $pngBlobs) { $bw.Write($blob) }
$bw.Dispose(); $fs.Dispose()

& $csc /nologo /target:winexe /utf8output /optimize+ "/win32icon:$iconPath" "/out:$OutputExe" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll $source
if ($LASTEXITCODE -ne 0) {
    throw "Failed to compile Connection.exe ($LASTEXITCODE)"
}
Write-Host "Built desktop executable: $OutputExe ($((Get-Item -LiteralPath $OutputExe).Length) bytes)"
