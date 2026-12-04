; App do Hortifruti Gestão para PC: abre o sistema numa janela própria (Edge ou Chrome em modo app).
; O endereço do servidor fica em app.ini, na mesma pasta (o instalador grava).
Unicode true
!ifndef SAIDA
  !define SAIDA "HortifrutiGestao.exe"
!endif
Name "Hortifruti Gestão"
OutFile "${SAIDA}"
Icon "hortifruti.ico"
RequestExecutionLevel user
SilentInstall silent
VIProductVersion "1.0.0.0"
VIAddVersionKey "ProductName" "Hortifruti Gestão"
VIAddVersionKey "FileDescription" "Hortifruti Gestão"
VIAddVersionKey "FileVersion" "1.0.0"
VIAddVersionKey "ProductVersion" "1.0.0"
VIAddVersionKey "LegalCopyright" "Hortifruti Gestão"

Var url
Var nav

Function AcharNavegador
  ; Edge vem em todo Windows 10/11; o Chrome serve se o Edge tiver sido removido.
  StrCpy $nav "$PROGRAMFILES32\Microsoft\Edge\Application\msedge.exe"
  IfFileExists $nav pronto
  StrCpy $nav "$PROGRAMFILES64\Microsoft\Edge\Application\msedge.exe"
  IfFileExists $nav pronto
  SetRegView 64
  ReadRegStr $nav HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" ""
  IfFileExists $nav pronto
  ReadRegStr $nav HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  IfFileExists $nav pronto
  ReadRegStr $nav HKCU "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  IfFileExists $nav pronto
  SetRegView 32
  ReadRegStr $nav HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  IfFileExists $nav pronto
  StrCpy $nav "$LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  IfFileExists $nav pronto
  StrCpy $nav ""
  pronto:
FunctionEnd

Section
  ReadINIStr $url "$EXEDIR\app.ini" "app" "servidor"
  StrCmp $url "" 0 +2
    StrCpy $url "http://localhost:8080"
  Call AcharNavegador
  StrCmp $nav "" 0 +3
    ExecShell "open" "$url/"
    Goto fim
  ; Perfil próprio: a janela do sistema fica separada do navegador e o alarme de pedido toca sozinho.
  Exec '"$nav" --app="$url/" --user-data-dir="$LOCALAPPDATA\HortifrutiGestao\perfil" --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check --disable-features=Translate'
  fim:
SectionEnd
