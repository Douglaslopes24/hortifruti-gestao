# Remove a inicialização automática e as regras do firewall. Os dados (pastas dados, clientes, backups) ficam.
#Requires -RunAsAdministrator
& (Join-Path $PSScriptRoot 'parar.ps1')
Unregister-ScheduledTask -TaskName 'Hortifruti Gestão' -Confirm:$false -ErrorAction SilentlyContinue
Get-NetFirewallRule -DisplayName 'Hortifruti Gestão*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Write-Output 'Hortifruti Gestao desligado e removido da inicializacao. Os dados continuam na pasta do sistema.'
