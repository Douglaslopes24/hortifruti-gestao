; Instalador do Hortifruti Gestão para Windows 10/11 (64 bits).
; Gerado por instalador/compilar.sh. Leva junto o Node.js e as bibliotecas: não precisa de internet para instalar.
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
ManifestDPIAware true

!define NOME "Hortifruti Gestão"
!define VERSAO "1.0.0"
!define CHAVE_DESINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\HortifrutiGestao"
!ifndef ORIGEM
  !define ORIGEM "build\win"
!endif
!ifndef SAIDA
  !define SAIDA "HortifrutiGestao-Instalador.exe"
!endif

Name "${NOME}"
OutFile "${SAIDA}"
InstallDir "C:\HortifrutiGestao"
InstallDirRegKey HKLM "${CHAVE_DESINST}" "InstallLocation"
RequestExecutionLevel admin
ShowInstDetails show
BrandingText "${NOME} ${VERSAO}"
VIProductVersion "${VERSAO}.0"
VIAddVersionKey "ProductName" "${NOME}"
VIAddVersionKey "FileDescription" "Instalador do ${NOME}"
VIAddVersionKey "FileVersion" "${VERSAO}"
VIAddVersionKey "ProductVersion" "${VERSAO}"
VIAddVersionKey "LegalCopyright" "${NOME}"

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "Sections.nsh"
!include "x64.nsh"

!define MUI_ICON "hortifruti.ico"
!define MUI_UNICON "hortifruti.ico"
!define MUI_ABORTWARNING
!define MUI_COMPONENTSPAGE_SMALLDESC

!define MUI_WELCOMEPAGE_TITLE "Instalar o ${NOME}"
!define MUI_WELCOMEPAGE_TEXT "Este instalador coloca o ${NOME} neste computador.$\r$\n$\r$\n\
• No PC da loja: instala o servidor (vendas, caixa, estoque, WhatsApp e impressora) e o app.$\r$\n\
• Em outro computador: instala só o app, que se conecta ao PC da loja pela rede da loja (ou pelo Tailscale).$\r$\n$\r$\n\
Seus dados não são apagados ao atualizar ou desinstalar."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
Page custom PaginaServidor PaginaServidorSai
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Pronto!"
!define MUI_FINISHPAGE_TEXT "O ${NOME} foi instalado. O atalho está na Área de Trabalho e no Menu Iniciar.$\r$\n$\r$\n\
No PC da loja: o servidor já está ligado e liga sozinho com o Windows. No primeiro acesso, crie o administrador.$\r$\n$\r$\n\
Para ver o endereço dos celulares, abra Aparelhos e segurança no sistema. O Tailscale é opcional: só é preciso para usar o sistema de fora da loja."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o ${NOME} agora"
!define MUI_FINISHPAGE_RUN_FUNCTION AbrirApp
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "PortugueseBR"

InstType "PC da loja (servidor + app)"
InstType "Outro computador (só o app)"

Var Endereco
Var CampoEndereco

Section "Servidor da loja" SecServidor
  SectionIn 1
  ; Atualização: desliga o servidor que está rodando para poder trocar os arquivos.
  ${If} ${FileExists} "$INSTDIR\scripts\parar.ps1"
    DetailPrint "Desligando o servidor para atualizar..."
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\parar.ps1"'
    Pop $0
  ${EndIf}
  SetOutPath "$INSTDIR"
  ; Bibliotecas antigas saem para não sobrar nada de outra versão (os dados ficam em outras pastas).
  RMDir /r "$INSTDIR\node_modules"
  RMDir /r "$INSTDIR\public"
  RMDir /r "$INSTDIR\src"
  File /r "${ORIGEM}\app\*.*"
  SetOutPath "$INSTDIR\node"
  File "${ORIGEM}\node\node.exe"
  File "${ORIGEM}\node\LICENSE"
SectionEnd

Section "-App"
  SectionIn 1 2
  SetOutPath "$INSTDIR"
  File "${ORIGEM}\HortifrutiGestao.exe"
  File "hortifruti.ico"
  SetOutPath "$INSTDIR\scripts"
  File "${ORIGEM}\app\scripts\configurar.ps1"
  File "${ORIGEM}\app\scripts\parar.ps1"
  File "${ORIGEM}\app\scripts\desinstalar.ps1"

  ${If} ${SectionIsSelected} ${SecServidor}
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\configurar.ps1" -Modo servidor'
  ${Else}
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\configurar.ps1" -Modo app -Servidor "$Endereco"'
  ${EndIf}
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Parte da configuração não terminou (código $0). Veja os detalhes nesta tela e, se precisar, rode o instalador de novo." /SD IDOK
  ${EndIf}

  SetShellVarContext all
  CreateShortCut "$DESKTOP\${NOME}.lnk" "$INSTDIR\HortifrutiGestao.exe" "" "$INSTDIR\hortifruti.ico"
  CreateDirectory "$SMPROGRAMS\${NOME}"
  CreateShortCut "$SMPROGRAMS\${NOME}\${NOME}.lnk" "$INSTDIR\HortifrutiGestao.exe" "" "$INSTDIR\hortifruti.ico"
  CreateShortCut "$SMPROGRAMS\${NOME}\Desinstalar.lnk" "$INSTDIR\Desinstalar.exe"
  ${If} ${SectionIsSelected} ${SecServidor}
    CreateShortCut "$SMPROGRAMS\${NOME}\Pasta dos clientes.lnk" "$INSTDIR\clientes"
    CreateShortCut "$SMPROGRAMS\${NOME}\Pasta do sistema (recuperar senha).lnk" "$INSTDIR"
    CreateShortCut "$SMPROGRAMS\${NOME}\Servidor (janela de diagnóstico).lnk" "$INSTDIR\iniciar.bat" "" "$INSTDIR\hortifruti.ico"
  ${EndIf}

  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKLM "${CHAVE_DESINST}" "DisplayName" "${NOME}"
  WriteRegStr HKLM "${CHAVE_DESINST}" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKLM "${CHAVE_DESINST}" "Publisher" "${NOME}"
  WriteRegStr HKLM "${CHAVE_DESINST}" "DisplayIcon" "$INSTDIR\hortifruti.ico"
  WriteRegStr HKLM "${CHAVE_DESINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${CHAVE_DESINST}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKLM "${CHAVE_DESINST}" "NoModify" 1
  WriteRegDWORD HKLM "${CHAVE_DESINST}" "NoRepair" 1
SectionEnd

LangString DESC_Servidor ${LANG_PORTUGUESEBR} "Marque só no PC da loja: guarda os dados, imprime, conecta o WhatsApp e atende os celulares."
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecServidor} $(DESC_Servidor)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "O ${NOME} precisa do Windows 10 ou 11 de 64 bits." /SD IDOK
    Abort
  ${EndIf}
  ; Atualização de um computador que tem só o app: já vem marcado assim e com o endereço salvo.
  ReadINIStr $Endereco "$INSTDIR\app.ini" "app" "servidor"
  ${If} ${FileExists} "$INSTDIR\HortifrutiGestao.exe"
  ${AndIfNot} ${FileExists} "$INSTDIR\servidor.js"
    SetCurInstType 1
  ${EndIf}
FunctionEnd

; Endereço do servidor (só quando é outro computador).
Function PaginaServidor
  ${If} ${SectionIsSelected} ${SecServidor}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "Endereço do servidor" "Onde está o PC da loja?"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 36u "Digite o endereço do PC da loja, que aparece no sistema em Aparelhos e segurança. Na loja, é algo como 192.168.0.10:8080. De fora da loja, pelo Tailscale, começa com 100."
  Pop $0
  ${NSD_CreateText} 0 42u 100% 13u "$Endereco"
  Pop $CampoEndereco
  ${NSD_CreateLabel} 0 64u 100% 30u "Este computador precisa estar na mesma rede (Wi-Fi ou cabo) do PC da loja, ou com o Tailscale ligado. No primeiro acesso, o administrador aprova este computador em Aparelhos e segurança."
  Pop $0
  ${NSD_SetFocus} $CampoEndereco
  nsDialogs::Show
FunctionEnd

Function PaginaServidorSai
  ${NSD_GetText} $CampoEndereco $Endereco
  ${If} $Endereco == ""
    MessageBox MB_ICONEXCLAMATION "Digite o endereço do servidor (exemplo: 100.101.102.103:8080)."
    Abort
  ${EndIf}
FunctionEnd

Function AbrirApp
  ; Abre como o usuário normal, não como administrador.
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\HortifrutiGestao.exe"'
FunctionEnd

Section "Uninstall"
  ${If} ${FileExists} "$INSTDIR\scripts\desinstalar.ps1"
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\desinstalar.ps1"'
    Pop $0
  ${EndIf}
  SetShellVarContext all
  Delete "$DESKTOP\${NOME}.lnk"
  RMDir /r "$SMPROGRAMS\${NOME}"
  ; Só os arquivos do programa. Ficam: dados, clientes, backups, logs, config.json e a sessão do WhatsApp.
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\node_modules"
  RMDir /r "$INSTDIR\public"
  RMDir /r "$INSTDIR\src"
  RMDir /r "$INSTDIR\scripts"
  Delete "$INSTDIR\servidor.js"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\package-lock.json"
  Delete "$INSTDIR\config.exemplo.json"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\iniciar.bat"
  Delete "$INSTDIR\app.ini"
  Delete "$INSTDIR\HortifrutiGestao.exe"
  Delete "$INSTDIR\hortifruti.ico"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${CHAVE_DESINST}"
  IfFileExists "$INSTDIR\dados\*.*" 0 +2
    MessageBox MB_ICONINFORMATION "O ${NOME} foi removido. Seus dados continuam em $INSTDIR (pastas dados, clientes e backups)." /SD IDOK
SectionEnd
