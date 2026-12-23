!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHELL_CONTEXT "Software\Classes\NeroliSubs Project\DefaultIcon" "" "$INSTDIR\nsubs.ico"
!macroend
