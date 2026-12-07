!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$INSTDIR\config"
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR\config" /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-11:(RD,REA,RA,X,RC,S,AD)" "*S-1-3-0:(OI)(CI)(IO)F"'
  Pop $0
  StrCmp $0 "0" kavro_config_ready
  DetailPrint "Kavro will use the user configuration folder if the installation folder cannot be written."
  kavro_config_ready:
  IfFileExists "$DESKTOP\Kavro.lnk" 0 kavro_refresh_icon
  !insertmacro IsShortcutTarget "$DESKTOP\Kavro.lnk" "$INSTDIR\kavro.exe"
  Pop $0
  StrCmp $0 1 0 kavro_refresh_icon
  CreateShortCut "$DESKTOP\Kavro.lnk" "$INSTDIR\kavro.exe" "" "$INSTDIR\kavro-desktop.ico" 0
  System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x5, w "$DESKTOP\Kavro.lnk", p 0)'
  kavro_refresh_icon:
  System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x5, w "$INSTDIR\kavro.exe", p 0)'
!macroend
