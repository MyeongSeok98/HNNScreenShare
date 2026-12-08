$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$PSHOME\Modules;" + $env:PSModulePath
$root = Join-Path $PSScriptRoot '..\.runtime'
New-Item -ItemType Directory -Path $root -Force | Out-Null
$zip = Join-Path $root 'livekit-1.13.11.zip'
$expected = '5d071ea43339f0140d24a66f0b2ff8a7bf6c4d0dceb19b30abca835670213667'
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip).Hash -ne $expected) {
  curl.exe --fail --silent --show-error --location --retry 2 --output $zip 'https://github.com/livekit/livekit/releases/download/v1.13.11/livekit_1.13.11_windows_amd64.zip'
  if ($LASTEXITCODE -ne 0) { throw 'LiveKit download failed' }
}
if ((Get-FileHash -LiteralPath $zip).Hash -ne $expected) { throw 'LiveKit SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath $root -Force
& (Join-Path $root 'livekit-server.exe') --version

