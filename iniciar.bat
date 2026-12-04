@echo off
rem Abre o servidor numa janela (para ver o que esta acontecendo).
rem Fechar esta janela desliga o sistema.
cd /d "%~dp0"
title Hortifruti Gestao - servidor
node servidor.js
pause
