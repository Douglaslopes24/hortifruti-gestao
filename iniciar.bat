@echo off
rem Abre o servidor numa janela (para ver o que esta acontecendo).
rem Fechar esta janela desliga o sistema.
cd /d "%~dp0"
title Hortifruti Gestao - servidor
if exist node\node.exe (node\node.exe servidor.js) else (node servidor.js)
pause
