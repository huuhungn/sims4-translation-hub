# In-game OCR QA

Checks the Vietnamese text the game actually shows, from screenshots: did a translated string reach the screen,
and is every line on screen one of the hub's approved strings (or still English, or garbled)?

`ocr-check.ps1` crops a region of a screenshot, upscales it, runs Tesseract with the Vietnamese model, and cleans
the result. Three modes:

| Mode | Command | Output | Exit code |
| --- | --- | --- | --- |
| Read | `.\ocr-check.ps1 -Image shot.png -Crop 100,200,800,600` | clean Vietnamese lines | 0 |
| Expected phrases | `... -Against expected.txt` | `PASS` / `MISS` per phrase | 1 if any `MISS` |
| Hub set | `... -HubSet hubset.txt` | `OK` / `PARTIAL` / `NOT HUB` per OCR line | 1 if any `NOT HUB` |

Every mode exits 2 when the region yields no text (a wrong crop or screenshot is a failed check, not a pass), and
stops with an error when `-Crop` is not inside the image.

## Requirements

- Windows PowerShell 5.1 or PowerShell 7 (uses `System.Drawing`, so Windows only).
- [Tesseract OCR 5](https://github.com/UB-Mannheim/tesseract/wiki): `winget install UB-Mannheim.TesseractOCR`.
  The script finds `tesseract` on `PATH`, else `C:\Program Files\Tesseract-OCR\tesseract.exe`; or pass `-Tesseract`.
- The Vietnamese model from **tessdata_best** (`vie.traineddata`, about 12 MB), the most accurate of Tesseract's
  model sets; tone marks are where Vietnamese OCR goes wrong, so accuracy matters more than speed here.

  ```powershell
  $dir = Join-Path $env:LOCALAPPDATA 'tessdata_best'
  New-Item -ItemType Directory -Force $dir | Out-Null
  Invoke-WebRequest https://github.com/tesseract-ocr/tessdata_best/raw/main/vie.traineddata -OutFile "$dir\vie.traineddata"
  ```

  The script uses `%LOCALAPPDATA%\tessdata_best` on its own when the model is there. Elsewhere, pass
  `-TessdataDir <folder>`, or copy the file into Tesseract's own `tessdata` folder.

## Method

1. **Crop** to the UI panel under test (`-Crop x,y,width,height` in screenshot pixels; the whole image when omitted).
   Cropping out the 3D scene removes most false text.
2. **Upscale** 2x (`-Scale`, 1 to 4) with bicubic filtering: game UI text is small and Tesseract reads tone marks
   much better at a larger size.
3. **OCR** with `-l vie --psm 6` (one block of text; try `-Psm 11` for scattered labels).
4. **Read the result from a file.** Tesseract writes `ocr.txt` and the script reads it back with .NET as UTF-8.
   Windows PowerShell 5.1 decodes a native program's stdout with the console code page, which mangles Vietnamese;
   capturing `tesseract ... stdout` directly gives wrong letters.
5. **Normalize to NFC.** Tesseract can emit decomposed tone marks; the hub stores NFC, so both sides are normalized
   before any comparison.
6. **Drop icon noise.** Icons come out as stray symbols at the start or end of a line, or as a lone digit or symbol
   before the first word (a coin read as `9`). Those are stripped, and lines that are not mostly letters are dropped.
7. **Compare** in a forgiving form: lower case, single spaces, quote marks removed (OCR often drops or bends them).
   `-Against` checks that each expected phrase occurs somewhere in the OCR text. `-HubSet` checks that each OCR line
   occurs inside some hub string. Both match on whole-word boundaries, so a fragment never matches inside a longer
   word; when the game fills in a name or number at run time, a whole-line match fails,
   so a line whose leading words (at least 60% of it) are in the hub is reported as `PARTIAL` instead of `NOT HUB`.

## What OCR reads well, and what it does not

- **Good:** lists and tables (career panels, skill lists, Build/Buy catalog rows, settings, tooltips with a plain
  background). Straight lines on a flat background read almost word for word.
- **Poor:** the radial (pie) interaction menu: short labels in bubbles at angles, over a moving 3D scene. Expect
  misses there; check those strings by eye, or crop one bubble at a time with `-Psm 7` (single line).
- Fancy title fonts, text over photos and very small text (below about 12 px before upscaling) also read poorly.

A `MISS` or `NOT HUB` is a lead, not a verdict: look at the screenshot before filing anything.

## The hub set file

One approved Vietnamese string per line, whitespace collapsed. Export it from the hub database (read-only):

```powershell
docker exec sims4-db psql -U postgres -d sims4_translation_hub -At -o /tmp/hubset.txt `
  -c "select distinct regexp_replace(vietnamese_text, '\s+', ' ', 'g') from translations where status = 'approved'"
docker cp sims4-db:/tmp/hubset.txt .\hubset.txt
docker exec sims4-db rm /tmp/hubset.txt
```

`psql -o` writes UTF-8 inside the container and `docker cp` copies the bytes as they are, which avoids PowerShell's
redirection re-encoding the file. About 150,000 distinct strings from the 167,228 approved rows (December 2026); `-HubSet` takes a few seconds on it.

## Expected phrases file

UTF-8, one phrase per line, blank lines ignored. A phrase passes when it appears anywhere in the region's text, so
use a distinctive part of the string rather than the whole of a long tooltip.
