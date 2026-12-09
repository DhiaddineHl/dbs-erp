@echo off
chcp 65001 >nul
title Restaurer une sauvegarde - @@NOM@@
cd /d "%~dp0"
"%~dp0systeme\node\node.exe" "%~dp0systeme\lanceur.cjs" restaurer %1
echo.
pause
