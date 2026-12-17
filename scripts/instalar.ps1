# Instala o Hortifruti Gestão neste PC (Windows 10 ou 11).
# Como rodar: clique com o botão direito em "instalar.ps1" > "Executar com o PowerShell"
# (ou abra o PowerShell como administrador e rode:  powershell -ExecutionPolicy Bypass -File scripts\instalar.ps1)
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$Raiz = Split-Path -Parent $PSScriptRoot
Set-Location $Raiz
function Passo($t) { Write-Host "`n== $t" -ForegroundColor Green }

Passo 'Node.js'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Instalando o Node.js LTS pelo winget...'
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
$maior = [int]((node -v).TrimStart('v').Split('.')[0])
if ($maior -lt 20) { throw "É preciso o Node.js 20 ou mais novo (este PC tem $(node -v))." }
Write-Host "Node.js $(node -v)"

Passo 'Bibliotecas do sistema'
npm ci --omit=dev
if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar as bibliotecas (npm ci).' }

Passo 'Configuração'
if (-not (Test-Path 'config.json')) { Copy-Item 'config.exemplo.json' 'config.json'; Write-Host 'config.json criado.' }
$conf = Get-Content 'config.json' -Raw | ConvertFrom-Json
$porta = [int]$conf.porta

Passo 'Endereços para os aparelhos'
$locais = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -and $_.InterfaceAlias -notmatch 'vEthernet|VirtualBox|VMware|Loopback|Tailscale' }
foreach ($l in $locais) { Write-Host "Na loja (mesmo Wi-Fi do PC): http://$($l.IPAddress):$porta" }
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
if (Test-Path $ts) {
  $ip = (& $ts ip -4) 2>$null
  if ($ip) { Write-Host "De fora da loja, pelo Tailscale: http://${ip}:$porta" }
} else {
  Write-Host 'Opcional: para usar o sistema de fora da loja, instale o Tailscale (https://tailscale.com/download/windows).'
}

Passo 'Firewall do Windows'
Get-NetFirewallRule -DisplayName 'Hortifruti Gestão*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
$origens = @('100.64.0.0/10', 'fd7a:115c:a1e0::/48')
if ($conf.permitirRedeLocal) { $origens += 'LocalSubnet' }
# A regra é do próprio node.exe: assim o Windows não pergunta nada (clicar em "Cancelar" naquela pergunta cria um bloqueio).
New-NetFirewallRule -DisplayName 'Hortifruti Gestão (Tailscale e rede da loja)' -Direction Inbound -Program (Get-Command node).Source -Protocol TCP -LocalPort $porta -RemoteAddress $origens -Action Allow -Profile Any | Out-Null
Write-Host "Porta $porta liberada só para: $($origens -join ', ')"

Passo 'Iniciar junto com o Windows'
$acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Raiz\scripts\rodar-oculto.ps1`"" -WorkingDirectory $Raiz
$gatilho = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Hortifruti Gestão' -Action $acao -Trigger $gatilho -Settings $ajustes -RunLevel Limited -Force | Out-Null
Start-ScheduledTask -TaskName 'Hortifruti Gestão'
Write-Host 'O servidor inicia sozinho quando este usuário entra no Windows, e já foi iniciado agora.'

Passo 'Pronto'
Write-Host "1. Neste PC, abra http://localhost:$porta e crie o administrador."
Write-Host '2. Em Aparelhos e segurança, clique em "Abrir cadastro" e abra o endereço mostrado lá em cada celular/tablet.'
Write-Host '3. Em Configurações, ligue a impressora e leia o QR Code do WhatsApp.'
Write-Host 'Dica: desative a suspensão do PC (Configurações > Sistema > Energia) para o sistema ficar sempre no ar.' -ForegroundColor Yellow
Start-Process "http://localhost:$porta"
