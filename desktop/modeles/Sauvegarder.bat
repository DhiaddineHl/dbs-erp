@echo off
chcp 65001 >nul
title Sauvegarder @@NOM@@
cd /d "%~dp0"
echo Sauvegarde en cours, patientez...
"%~dp0systeme\node\node.exe" "%~dp0systeme\lanceur.cjs" sauvegarder
echo.
pause
