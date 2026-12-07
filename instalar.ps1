# GBVILLE | Archive 📂 — instalação via PowerShell (Windows 10/11)
# Repositório privado: precisa de um token fine-grained do SEU GitHub
# (GitHub → Settings → Developer settings → Fine-grained tokens;
#  Repository access: GBVILLE/Archive; Permissions → Contents: Read-only)
$ErrorActionPreference = 'Stop'

Write-Host '=== GBVILLE | Archive 📂 — instalador via PowerShell ===' -ForegroundColor Magenta
Write-Host 'Cole o token abaixo (não aparece na tela). Nada sai da sua máquina além do download.' -ForegroundColor DarkGray
$sec = Read-Host -Prompt 'Token do GitHub (fine-grained, Contents: Read-only)' -AsSecureString
$T = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$h = @{ Authorization = "Bearer $T"; 'User-Agent' = 'gbville-instalador'; Accept = 'application/vnd.github+json' }

Write-Host 'Buscando a versão mais recente...'
$rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/GBVILLE/Archive/releases/latest' -Headers $h -UseBasicParsing
$asset = $rel.assets | Where-Object { $_.name -like '*instalador*.exe' } | Select-Object -First 1
if (-not $asset) { throw 'A release mais recente não tem o instalador. Veja a aba Actions do repositório.' }
Write-Host ("Versão: {0}  |  Arquivo: {1}  ({2:N1} MB)" -f $rel.tag_name, $asset.name, ($asset.size / 1MB))

$out = Join-Path $env:TEMP $asset.name
if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
  # curl.exe (já vem no Windows 10/11) baixa certo: solta a autorização no redirecionamento do GitHub
  curl.exe -sL --fail --retry 3 -H "Authorization: Bearer $T" -H 'Accept: application/octet-stream' -H 'User-Agent: gbville-instalador' -o $out $asset.url
  if ($LASTEXITCODE -ne 0) { throw 'Falha no download (curl.exe).' }
} else {
  Invoke-RestMethod -Uri $asset.url -Headers @{ Authorization = "Bearer $T"; Accept = 'application/octet-stream'; 'User-Agent' = 'gbville-instalador' } -OutFile $out -MaximumRedirection 5
}

# Confere o SHA-256 publicado nas notas da release (se estiver lá)
$nomeRegex = [regex]::Escape($asset.name)
if ($rel.body -match "([0-9A-Fa-f]{64})\s+$nomeRegex") {
  $esperado = $Matches[1].ToUpper()
  $real = (Get-FileHash $out -Algorithm SHA256).Hash
  if ($real -ne $esperado) { Remove-Item $out -Force; throw "HASH NÃO CONFERE. Esperado $esperado; baixou $real. Arquivo apagado por segurança." }
  Write-Host 'SHA-256 conferido e idêntico ao publicado. ✔' -ForegroundColor Green
} else {
  Write-Host ('SHA-256 deste arquivo: ' + (Get-FileHash $out -Algorithm SHA256).Hash) -ForegroundColor Yellow
}

Write-Host 'Instalando... (quando o Windows pedir permissão, clique em Sim)'
Start-Process -FilePath $out -ArgumentList '/S' -Wait
Remove-Item $out -Force -ErrorAction SilentlyContinue

$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter 'GBVILLE*Archive*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($exe) { Start-Process $exe.FullName; Write-Host ('Pronto! Aberto em: ' + $exe.FullName) -ForegroundColor Green }
else { Write-Host 'Instalado. Abra o "GBVILLE | Archive 📂" pelo Menu Iniciar.' -ForegroundColor Green }
