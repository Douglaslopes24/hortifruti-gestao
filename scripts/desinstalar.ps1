# Remove a inicialização automática e a regra do firewall. Os dados (pastas dados, clientes, backups) ficam.
#Requires -RunAsAdministrator
Unregister-ScheduledTask -TaskName 'Hortifruti Gestão' -Confirm:$false -ErrorAction SilentlyContinue
Get-NetFirewallRule -DisplayName 'Hortifruti Gestão*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*servidor.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host 'Hortifruti Gestão desligado e removido da inicialização. Seus dados continuam na pasta do sistema.'
