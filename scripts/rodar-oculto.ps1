# Usado pela tarefa agendada: roda o servidor sem janela e reinicia se ele cair.
# O que o servidor escreve vai para logs\servidor.log.
$Raiz = Split-Path -Parent $PSScriptRoot
Set-Location $Raiz
New-Item -ItemType Directory -Force 'logs' | Out-Null
# Usa o Node que vem com o instalador; sem ele, o Node instalado no Windows.
$node = if (Test-Path 'node\node.exe') { 'node\node.exe' } else { 'node' }
while ($true) {
  $log = 'logs\servidor.log'
  if ((Test-Path $log) -and ((Get-Item $log).Length -gt 10MB)) { Move-Item $log 'logs\servidor-anterior.log' -Force }
  cmd /c "$node servidor.js >> logs\servidor.log 2>&1"
  Start-Sleep -Seconds 5
}
