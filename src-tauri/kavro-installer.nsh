!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$INSTDIR\config"
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR\config" /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-11:(RD,REA,RA,X,RC,S,AD)" "*S-1-3-0:(OI)(CI)(IO)F"'
  Pop $0
  StrCmp $0 "0" kavro_config_ready
  DetailPrint "Kavro will use the user configuration folder if the installation folder cannot be written."
  kavro_config_ready:
!macroend
