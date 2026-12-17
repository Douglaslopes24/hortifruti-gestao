# Chamado pelo instalador (HortifrutiGestao-Instalador.exe), como administrador.
#   -Modo servidor : PC da loja. Cria a configuração, libera o firewall só para a rede da loja (e o Tailscale, se usar)
#                    e faz o servidor iniciar sozinho com o Windows.
#   -Modo app      : outro computador. Só grava o endereço do servidor para o app.
param(
  [ValidateSet('servidor', 'app')][string]$Modo = 'servidor',
  [string]$Servidor = ''
)
$ErrorActionPreference = 'Stop'
$Pasta = Split-Path -Parent $PSScriptRoot
Set-Location $Pasta

if ($Modo -eq 'servidor') {
  # Quem está usando o PC (mesmo que o instalador tenha sido aberto com outra conta de administrador).
  $usuario = (Get-CimInstance Win32_ComputerSystem).UserName
  if (-not $usuario) { $usuario = "$env:USERDOMAIN\$env:USERNAME" }

  Write-Output '== Configuracao'
  if (-not (Test-Path 'config.json')) { Copy-Item 'config.exemplo.json' 'config.json' }
  $conf = Get-Content 'config.json' -Raw | ConvertFrom-Json
  $porta = [int]$conf.porta
  New-Item -ItemType Directory -Force 'dados', 'clientes', 'backups', 'logs' | Out-Null
  # O servidor roda com o usuário normal (sem administrador): ele precisa gravar nesta pasta.
  & icacls $Pasta /grant "${usuario}:(OI)(CI)M" /Q | Out-Null

  Write-Output '== Firewall do Windows'
  Get-NetFirewallRule -DisplayName 'Hortifruti Gestão*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  $origens = @('100.64.0.0/10', 'fd7a:115c:a1e0::/48')
  if ($conf.permitirRedeLocal) { $origens += 'LocalSubnet' }
  # A regra é do próprio node.exe: assim o Windows não pergunta nada e só o Tailscale/rede da loja entra.
  New-NetFirewallRule -DisplayName 'Hortifruti Gestão (Tailscale e rede da loja)' -Direction Inbound -Program (Join-Path $Pasta 'node\node.exe') -Protocol TCP -LocalPort $porta -RemoteAddress $origens -Action Allow -Profile Any | Out-Null
  Write-Output "Porta $porta liberada so para: $($origens -join ', ')"

  Write-Output '== Iniciar junto com o Windows'
  & (Join-Path $PSScriptRoot 'parar.ps1')
  $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Pasta\scripts\rodar-oculto.ps1`"" -WorkingDirectory $Pasta
  $gatilho = New-ScheduledTaskTrigger -AtLogOn -User $usuario
  $principal = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName 'Hortifruti Gestão' -Action $acao -Trigger $gatilho -Principal $principal -Settings $ajustes -Force | Out-Null
  Start-ScheduledTask -TaskName 'Hortifruti Gestão'
  Write-Output "O servidor inicia sozinho quando $usuario entra no Windows."

  $url = "http://localhost:$porta"
  Write-Output '== Ligando o servidor'
  $ok = $false
  for ($i = 0; $i -lt 40 -and -not $ok; $i++) {
    try { Invoke-WebRequest "$url/api/sessao" -UseBasicParsing -TimeoutSec 2 | Out-Null; $ok = $true }
    catch { if ($_.Exception.Response) { $ok = $true } else { Start-Sleep -Seconds 1 } }
  }
  if ($ok) { Write-Output 'Servidor no ar.' } else { Write-Output 'O servidor ainda nao respondeu. Veja logs\servidor.log se o app nao abrir.' }

  Write-Output '== Enderecos para abrir nos celulares e outros computadores'
  $locais = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -and $_.InterfaceAlias -notmatch 'vEthernet|VirtualBox|VMware|Loopback|Tailscale' }
  foreach ($l in $locais) { Write-Output "Na loja (mesmo Wi-Fi do PC): http://$($l.IPAddress):$porta" }
  if (-not $locais) { Write-Output 'Este PC nao esta ligado a nenhuma rede local (Wi-Fi ou cabo).' }
  $ts = 'C:\Program Files\Tailscale\tailscale.exe'
  if (Test-Path $ts) {
    $ip = (& $ts ip -4) 2>$null
    if ($ip) { Write-Output "De fora da loja, pelo Tailscale: http://${ip}:$porta" }
  } else { Write-Output 'Opcional: para usar o sistema de fora da loja, instale o Tailscale (tailscale.com/download).' }
} else {
  $url = $Servidor.Trim().TrimEnd('/')
  if (-not $url) { throw 'Informe o endereco do servidor.' }
  if ($url -notmatch '^(?i)https?://') { $url = "http://$url" }
  $u = [Uri]$url
  if ($u.IsDefaultPort -and $u.Scheme -eq 'http') { $url = "http://$($u.Host):8080" }
  Write-Output "Endereco do servidor: $url"
}

# Lido pelo app (HortifrutiGestao.exe).
Set-Content -Path (Join-Path $Pasta 'app.ini') -Value "[app]`r`nservidor=$url" -Encoding ASCII
