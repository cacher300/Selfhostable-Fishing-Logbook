[CmdletBinding()]
param(
  [string]$Python
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$venvPython = Join-Path $projectRoot ".venv-windows\Scripts\python.exe"

if ($env:OS -ne "Windows_NT") { throw "Build the Windows executable on Windows." }

Push-Location $projectRoot
try {
  if (-not (Test-Path -LiteralPath $venvPython)) {
    if ($Python) {
      & $Python -m venv (Join-Path $projectRoot ".venv-windows")
    } else {
      & py -3.13 -m venv (Join-Path $projectRoot ".venv-windows")
    }
    if ($LASTEXITCODE -ne 0) { throw "Install Python 3.13 (64-bit), or supply -Python with its interpreter path." }
  }
  & $venvPython -c "import struct, sys; assert sys.version_info[:2] == (3, 13) and struct.calcsize('P') == 8, 'Python 3.13 (64-bit) is required'"
  if ($LASTEXITCODE -ne 0) { throw "The .venv-windows interpreter must be Python 3.13 (64-bit)." }

  & $venvPython -m pip install --disable-pip-version-check -r requirements-windows.txt
  if ($LASTEXITCODE -ne 0) { throw "Could not install Windows build dependencies." }
  & npm.cmd ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "Could not install frontend build dependencies." }
  & node scripts\build-frontend.mjs --production
  if ($LASTEXITCODE -ne 0) { throw "The production frontend build failed." }

  & $venvPython -m PyInstaller --noconfirm --clean --distpath dist\windows --workpath build\windows scripts\windows.spec
  if ($LASTEXITCODE -ne 0) { throw "The Windows executable build failed." }
  foreach ($name in ("FishingLogbook.exe", "FishingLogbookMCP.exe")) {
    $executable = Join-Path $projectRoot "dist\windows\$name"
    if (-not (Test-Path -LiteralPath $executable)) { throw "The build did not produce $name." }
    $hash = (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$executable.sha256" -Value "$hash  $name" -Encoding ASCII
    Write-Output "Built $executable"
  }
} finally {
  Pop-Location
}
