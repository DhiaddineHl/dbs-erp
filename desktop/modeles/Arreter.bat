@echo off
chcp 65001 >nul
title Arreter @@NOM@@
cd /d "%~dp0"
"%~dp0systeme\node\node.exe" "%~dp0systeme\lanceur.cjs" arreter
timeout /t 4 >nul
