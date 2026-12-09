; Installateur Windows de PilotPro — fabriqué par desktop/construire.sh
; Variables passées par -D : ID, NOM, DOSSIER, SOURCE, VERSION, SORTIE
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

Name "${NOM}"
OutFile "${SORTIE}"
InstallDir "${DOSSIER}"
InstallDirRegKey HKLM "Software\PilotPro\${ID}" "Dossier"
RequestExecutionLevel admin
BrandingText "${NOM} ${VERSION}"
VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1036 "ProductName" "${NOM}"
VIAddVersionKey /LANG=1036 "FileDescription" "Installation de ${NOM}"
VIAddVersionKey /LANG=1036 "FileVersion" "${VERSION}"

!define MUI_ICON "${SOURCE}\pilotpro.ico"
!define MUI_UNICON "${SOURCE}\pilotpro.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "Cet assistant installe ${NOM} sur cet ordinateur : l'application, sa base de données et ses sauvegardes automatiques.$\r$\n$\r$\nRien n'est envoyé sur Internet : tout reste sur ce PC.$\r$\n$\r$\nSi ${NOM} est déjà installé, vos données et vos sauvegardes sont conservées (mise à jour)."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Démarrer ${NOM} maintenant"
!define MUI_FINISHPAGE_RUN_FUNCTION Lancer
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\LISEZ-MOI.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Lire la notice (sauvegardes, restauration)"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

Function Lancer
  ExecShell "" "$INSTDIR\Demarrer.bat" "" SW_SHOWMINIMIZED
FunctionEnd

Section "${NOM} (obligatoire)" SecApp
  SectionIn RO
  ; mise à jour : fermer proprement une version ouverte (avec sauvegarde)
  ${If} ${FileExists} "$INSTDIR\systeme\lanceur.cjs"
    DetailPrint "Fermeture de la version en cours (sauvegarde)…"
    nsExec::Exec '"$INSTDIR\systeme\node\node.exe" "$INSTDIR\systeme\lanceur.cjs" arreter'
    RMDir /r "$INSTDIR\systeme"
  ${EndIf}
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}\systeme"
  File "${SOURCE}\Demarrer.bat"
  File "${SOURCE}\Arreter.bat"
  File "${SOURCE}\Sauvegarder.bat"
  File "${SOURCE}\Restaurer.bat"
  File "${SOURCE}\LISEZ-MOI.txt"
  File "${SOURCE}\pilotpro.ico"
  CreateDirectory "$INSTDIR\Donnees"
  CreateDirectory "$INSTDIR\Sauvegardes"
  ; l'application tourne sans droits administrateur : les utilisateurs du PC
  ; doivent pouvoir écrire dans les données et les sauvegardes
  nsExec::Exec 'icacls "$INSTDIR" /grant *S-1-5-32-545:(OI)(CI)M /T /Q'

  CreateShortCut "$DESKTOP\${NOM}.lnk" "$INSTDIR\Demarrer.bat" "" "$INSTDIR\pilotpro.ico" 0 SW_SHOWMINIMIZED
  CreateDirectory "$SMPROGRAMS\${NOM}"
  CreateShortCut "$SMPROGRAMS\${NOM}\${NOM}.lnk" "$INSTDIR\Demarrer.bat" "" "$INSTDIR\pilotpro.ico" 0 SW_SHOWMINIMIZED
  CreateShortCut "$SMPROGRAMS\${NOM}\Arrêter ${NOM}.lnk" "$INSTDIR\Arreter.bat" "" "$INSTDIR\pilotpro.ico"
  CreateShortCut "$SMPROGRAMS\${NOM}\Sauvegarder maintenant.lnk" "$INSTDIR\Sauvegarder.bat" "" "$INSTDIR\pilotpro.ico"
  CreateShortCut "$SMPROGRAMS\${NOM}\Restaurer une sauvegarde.lnk" "$INSTDIR\Restaurer.bat" "" "$INSTDIR\pilotpro.ico"
  CreateShortCut "$SMPROGRAMS\${NOM}\Dossier des sauvegardes.lnk" "$INSTDIR\Sauvegardes"
  CreateShortCut "$SMPROGRAMS\${NOM}\Dossier des données.lnk" "$INSTDIR\Donnees"
  CreateShortCut "$SMPROGRAMS\${NOM}\Notice.lnk" "$INSTDIR\LISEZ-MOI.txt"
  CreateShortCut "$SMPROGRAMS\${NOM}\Désinstaller.lnk" "$INSTDIR\Desinstaller.exe"

  WriteUninstaller "$INSTDIR\Desinstaller.exe"
  WriteRegStr HKLM "Software\PilotPro\${ID}" "Dossier" "$INSTDIR"
  !define CLE_DESINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\PilotPro-${ID}"
  WriteRegStr HKLM "${CLE_DESINST}" "DisplayName" "${NOM}"
  WriteRegStr HKLM "${CLE_DESINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${CLE_DESINST}" "Publisher" "PilotPro"
  WriteRegStr HKLM "${CLE_DESINST}" "DisplayIcon" "$INSTDIR\pilotpro.ico"
  WriteRegStr HKLM "${CLE_DESINST}" "UninstallString" '"$INSTDIR\Desinstaller.exe"'
  WriteRegDWORD HKLM "${CLE_DESINST}" "NoModify" 1
  WriteRegDWORD HKLM "${CLE_DESINST}" "NoRepair" 1
SectionEnd

Section "Démarrer avec Windows" SecAuto
  CreateShortCut "$SMSTARTUP\${NOM}.lnk" "$INSTDIR\Demarrer.bat" "" "$INSTDIR\pilotpro.ico" 0 SW_SHOWMINIMIZED
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} "L'application, sa base de données et ses sauvegardes automatiques."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAuto} "Ouvre ${NOM} automatiquement à l'allumage du PC."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  ${If} ${FileExists} "$INSTDIR\systeme\lanceur.cjs"
    nsExec::Exec '"$INSTDIR\systeme\node\node.exe" "$INSTDIR\systeme\lanceur.cjs" arreter'
  ${EndIf}
  RMDir /r "$INSTDIR\systeme"
  Delete "$INSTDIR\Demarrer.bat"
  Delete "$INSTDIR\Arreter.bat"
  Delete "$INSTDIR\Sauvegarder.bat"
  Delete "$INSTDIR\Restaurer.bat"
  Delete "$INSTDIR\LISEZ-MOI.txt"
  Delete "$INSTDIR\pilotpro.ico"
  Delete "$INSTDIR\Desinstaller.exe"
  Delete "$DESKTOP\${NOM}.lnk"
  Delete "$SMSTARTUP\${NOM}.lnk"
  RMDir /r "$SMPROGRAMS\${NOM}"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\PilotPro-${ID}"
  DeleteRegKey HKLM "Software\PilotPro\${ID}"
  ; Donnees et Sauvegardes sont CONSERVÉS
  MessageBox MB_OK|MB_ICONINFORMATION "${NOM} est désinstallé.$\r$\n$\r$\nVos données et vos sauvegardes sont conservées dans :$\r$\n$INSTDIR\Donnees$\r$\n$INSTDIR\Sauvegardes$\r$\n$\r$\nUne réinstallation les retrouvera."
SectionEnd
