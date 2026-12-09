# GBVILLE | Archive 📂 — instalação via PowerShell (Windows 10/11)
# Repositório público: não precisa de token.
$ErrorActionPreference = 'Stop'
$rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/GBVILLE/Archive/releases/latest' -Headers @{ 'User-Agent' = 'gbville-instalador'; 'Accept' = 'application/vnd.github+json' } -UseBasicParsing
$asset = $rel.assets | Where-Object { $_.name -like '*instalador*.exe' } | Select-Object -First 1
if (-not $asset) { throw 'A release mais recente não tem o instalador. Veja as Releases no GitHub.' }
Write-Host ("Versão: {0}  |  Arquivo: {1}  ({2:N1} MB)" -f $rel.tag_name, $asset.name, ($asset.size / 1MB)) -ForegroundColor Cyan
$out = Join-Path $env:TEMP $asset.name
if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
  curl.exe -sL --fail --retry 3 -H 'User-Agent: gbville-instalador' -H 'Accept: application/octet-stream' -o $out $asset.browser_download_url
  if ($LASTEXITCODE -ne 0) { throw 'Falha no download (curl.exe).' }
} else {
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $out -UseBasicParsing
}
$nomeRegex = [regex]::Escape($asset.name)
if ($rel.body -match "([0-9A-Fa-f]{64})\s+$nomeRegex") {
  $esperado = $Matches[1].ToUpper()
  $real = (Get-FileHash $out -Algorithm SHA256).Hash
  if ($real -ne $esperado) { Remove-Item $out -Force; throw "HASH NÃO CONFERE. Esperado $esperado; baixou $real. Arquivo apagado por segurança." }
  Write-Host 'SHA-256 conferido.' -ForegroundColor Green
} else {
  Write-Host ('SHA-256: ' + (Get-FileHash $out -Algorithm SHA256).Hash) -ForegroundColor Yellow
}
Start-Process -FilePath $out -ArgumentList '/S' -Wait
Remove-Item $out -Force -ErrorAction SilentlyContinue
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs\GBVILLE Archive" -Filter 'GBVILLE Archive.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($exe) { Start-Process $exe.FullName; Write-Host ('Pronto! Aberto em: ' + $exe.FullName) -ForegroundColor Green }
else { Write-Host 'Instalado. Abra o atalho GBVILLE Archive no Menu Iniciar.' -ForegroundColor Green }
