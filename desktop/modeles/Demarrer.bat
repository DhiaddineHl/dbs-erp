@echo off
chcp 65001 >nul
title @@NOM@@ - ne pas fermer pendant le travail
cd /d "%~dp0"
"%~dp0systeme\node\node.exe" "%~dp0systeme\lanceur.cjs" demarrer
if errorlevel 1 (
  echo.
  echo Un probleme a empeche le demarrage. Le detail est dans Donnees\journaux.
  pause
)
