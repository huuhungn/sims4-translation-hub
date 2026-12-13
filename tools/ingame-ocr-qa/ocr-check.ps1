<#
.SYNOPSIS
  OCR a region of an in-game screenshot with Tesseract ('vie') and check the Vietnamese text it finds.

.DESCRIPTION
  Modes:
    default          print the clean Vietnamese lines found in the region
    -Against <file>  one expected phrase per line; prints PASS or MISS for each phrase, exit 1 on any MISS
    -HubSet <file>   the hub's approved strings, one per line; reports OCR lines that are not in the hub, exit 1 if any

  Works on Windows PowerShell 5.1 and PowerShell 7. Tesseract writes its result to a FILE that is read back as UTF-8
  with .NET: PowerShell 5.1 decodes a native program's stdout with the OEM code page and mangles Vietnamese.
  The region is upscaled (2x by default) before OCR, the text is normalized to NFC, and icon noise is dropped.
  OCR reads list and table UIs well and radial (pie) menus poorly; see README.md.

.EXAMPLE
  .\ocr-check.ps1 -Image shot.png -Crop 100,200,800,600
.EXAMPLE
  .\ocr-check.ps1 -Image shot.png -Crop 100,200,800,600 -Against expected.txt
.EXAMPLE
  .\ocr-check.ps1 -Image shot.png -HubSet hubset.txt
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Image,
    # x,y,width,height in screenshot pixels; the whole image when omitted. String array: works as 1,2,3,4 in a
    # PowerShell session and as "1,2,3,4" through powershell -File.
    [string[]]$Crop,
    [string]$Against,
    [string]$HubSet,
    [ValidateRange(1, 4)][int]$Scale = 2,
    # 6 = one uniform block of text (lists, tables); try 11 (sparse text) for scattered labels
    [int]$Psm = 6,
    [string]$Lang = 'vie',
    [string]$Tesseract,
    # folder holding vie.traineddata from tessdata_best; default %LOCALAPPDATA%\tessdata_best when the model is
    # there, else Tesseract's own tessdata
    [string]$TessdataDir
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8

if ($Against -and $HubSet) { throw 'Use either -Against or -HubSet, not both.' }
if (-not $Tesseract) {
    $cmd = Get-Command tesseract -ErrorAction SilentlyContinue
    $Tesseract = if ($cmd) { $cmd.Source } else { Join-Path $env:ProgramFiles 'Tesseract-OCR\tesseract.exe' }
}
if (-not $TessdataDir) {
    $userModels = Join-Path $env:LOCALAPPDATA 'tessdata_best'
    if (Test-Path -LiteralPath (Join-Path $userModels "$Lang.traineddata")) { $TessdataDir = $userModels }
}
if (-not (Test-Path -LiteralPath $Tesseract)) { throw "Tesseract not found at $Tesseract; install it or pass -Tesseract." }

function ConvertTo-Key([string]$Text) {
    # Comparison form: NFC, lower case, one space between words, no quote marks (OCR often drops or bends them).
    $t = $Text.Normalize([Text.NormalizationForm]::FormC).ToLowerInvariant()
    return ($t -replace '[\u2018\u2019\u201C\u201D''"]', '' -replace '\s+', ' ').Trim()
}

function Get-CleanLines([string]$Text) {
    foreach ($raw in ($Text.Normalize([Text.NormalizationForm]::FormC) -split "`r?`n")) {
        # Icons come out as stray symbols at the edges of a line (bars, copyright signs, guillemets, ~ _ = *).
        $line = ($raw -replace '\s+', ' ').Trim()
        $line = $line -replace '^[^\p{L}\p{N}"\u2018\u2019\u201C\u201D(\[]+', '' -replace '[^\p{L}\p{N}.!?:;)"\u2018\u2019\u201C\u201D%\]]+$', ''
        # A lone digit or symbol before the first word is usually an icon read as text (a coin as 9 or @).
        $line = $line -replace '^[\p{N}\p{S}\p{P}] (?=\p{L})', ''
        $letters = ([regex]::Matches($line, '\p{L}')).Count
        # Keep lines that are mostly letters; short symbol runs are icon noise.
        if ($letters -ge 2 -and $letters -ge 0.5 * ($line -replace ' ', '').Length) { $line }
    }
}

# 1. Crop and upscale.
$work = Join-Path ([IO.Path]::GetTempPath()) ('ocr-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $source = [Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Image).Path)
    try {
        $rect = if ($Crop) {
            $c = @(($Crop -join ',') -split '[,\s]+' | Where-Object { $_ } | ForEach-Object { [int]$_ })
            if ($c.Count -ne 4) { throw '-Crop takes four numbers: x,y,width,height.' }
            New-Object Drawing.Rectangle($c[0], $c[1], $c[2], $c[3])
        } else { New-Object Drawing.Rectangle(0, 0, $source.Width, $source.Height) }
        $inside = New-Object Drawing.Rectangle(0, 0, $source.Width, $source.Height)
        if ($rect.Width -le 0 -or $rect.Height -le 0 -or -not $inside.Contains($rect)) {
            throw "-Crop $($rect.X),$($rect.Y),$($rect.Width),$($rect.Height) is not inside the $($source.Width)x$($source.Height) image."
        }
        $bitmap = New-Object Drawing.Bitmap(($rect.Width * $Scale), ($rect.Height * $Scale))
        $g = [Drawing.Graphics]::FromImage($bitmap)
        $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        # Without a tiled wrap mode, bicubic scaling blends the edges with transparent black and draws a thin border
        # that Tesseract reads as letters.
        $wrap = New-Object Drawing.Imaging.ImageAttributes
        $wrap.SetWrapMode([Drawing.Drawing2D.WrapMode]::TileFlipXY)
        $g.DrawImage($source, (New-Object Drawing.Rectangle(0, 0, $bitmap.Width, $bitmap.Height)), $rect.X, $rect.Y, $rect.Width, $rect.Height, [Drawing.GraphicsUnit]::Pixel, $wrap)
        $wrap.Dispose()
        $g.Dispose()
        $png = Join-Path $work 'region.png'
        $bitmap.Save($png, [Drawing.Imaging.ImageFormat]::Png)
        $bitmap.Dispose()
    } finally { $source.Dispose() }

    # 2. OCR to a file, read back as UTF-8.
    $outBase = Join-Path $work 'ocr'
    $tessArgs = @($png, $outBase, '-l', $Lang, '--psm', $Psm)
    if ($TessdataDir) { $tessArgs += @('--tessdata-dir', $TessdataDir) }
    # Windows PowerShell 5.1 turns any native stderr line into a terminating error under 'Stop'; check the exit code instead.
    $ErrorActionPreference = 'Continue'
    & $Tesseract @tessArgs 2>$null
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -ne 0) { throw "Tesseract failed (exit $LASTEXITCODE). Is '$Lang' installed? Pass -TessdataDir if it lives elsewhere." }
    $lines = @(Get-CleanLines ([IO.File]::ReadAllText("$outBase.txt", $utf8)))
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

# 3. Report. No text at all is a failed check, not a pass: a wrong crop or screenshot must not look clean.
if ($lines.Count -eq 0) {
    [Console]::Error.WriteLine('No text found in the region: check -Crop, the screenshot and -Psm.')
    exit 2
}

# A phrase counts only on whole-word boundaries, so a fragment such as "ngu" does not match inside "nguoi".
function Test-Phrase([string]$Haystack, [string]$Needle) {
    $at = $Haystack.IndexOf($Needle, [StringComparison]::Ordinal)
    while ($at -ge 0) {
        $end = $at + $Needle.Length
        $before = ($at -eq 0) -or -not [char]::IsLetterOrDigit($Haystack[$at - 1])
        $after = ($end -ge $Haystack.Length) -or -not [char]::IsLetterOrDigit($Haystack[$end])
        if ($before -and $after) { return $true }
        $at = $Haystack.IndexOf($Needle, $at + 1, [StringComparison]::Ordinal)
    }
    return $false
}

if ($Against) {
    $ocr = ConvertTo-Key ($lines -join ' ')
    $miss = 0
    foreach ($phrase in [IO.File]::ReadAllLines((Resolve-Path -LiteralPath $Against).Path, $utf8)) {
        if (-not $phrase.Trim()) { continue }
        if (Test-Phrase $ocr (ConvertTo-Key $phrase)) { "PASS  $phrase" } else { "MISS  $phrase"; $miss++ }
    }
    "--- $miss missing"
    exit [int]($miss -gt 0)
}

if ($HubSet) {
    # One big searchable text in comparison form, one hub string per line; a line is "in the hub" when it is a
    # substring of some hub string. Normalized in one pass: a per-line loop is slow on the ~150k distinct hub strings in PowerShell 5.1.
    $hub = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $HubSet).Path, $utf8).Normalize([Text.NormalizationForm]::FormC).ToLowerInvariant()
    $hub = "`n" + ($hub -replace '[\u2018\u2019\u201C\u201D''"]', '' -replace '[^\S\n]+', ' ' -replace ' ?\n ?', "`n") + "`n"
    $notFound = 0
    foreach ($line in $lines) {
        $key = ConvertTo-Key $line
        if (Test-Phrase $hub $key) { "OK       $line"; continue }
        # Names, numbers and other tokens the game fills in at run time break a whole-line match:
        # accept a line whose leading words (at least 60% of it) are in the hub.
        $words = $key -split ' '
        $partial = $false
        for ($n = $words.Count - 1; $n -ge 2; $n--) {
            $head = $words[0..($n - 1)] -join ' '
            if ($head.Length -lt 0.6 * $key.Length) { break }
            if (Test-Phrase $hub $head) { $partial = $true; break }
        }
        if ($partial) { "PARTIAL  $line" } else { "NOT HUB  $line"; $notFound++ }
    }
    "--- $($lines.Count) line(s), $notFound not in the hub"
    exit [int]($notFound -gt 0)
}

$lines
