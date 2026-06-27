!ifndef nsProcess::FindProcess
  !include "nsProcess.nsh"
!endif

; Kill Share MnK before install/uninstall. Skip during BUILD_UNINSTALLER (electron-builder headless pass).
!macro killShareMnKProcesses
  !ifndef BUILD_UNINSTALLER
    DetailPrint "Stopping Share MnK..."

    nsExec::ExecToLog `"$SYSDIR\cmd.exe" /c taskkill /F /T /IM ShareMnK.exe 2>nul"`
    nsExec::ExecToLog `"$SYSDIR\cmd.exe" /c taskkill /F /T /IM "Share MnK.exe" 2>nul"`

    Sleep 1000
  !endif
!macroend

!macro preInit
  !insertmacro killShareMnKProcesses
!macroend

!macro customUnInit
  !insertmacro killShareMnKProcesses
!macroend

; Never block the installer with a "cannot be closed" dialog.
!macro customCheckAppRunning
  !insertmacro killShareMnKProcesses
!macroend

; If the old uninstaller fails during upgrade, log and continue — do not wipe $INSTDIR here.
!macro customUnInstallCheck
  !insertmacro killShareMnKProcesses

  ${if} $R0 != 0
    DetailPrint "Previous uninstall returned $R0 — continuing with upgrade..."
  ${endif}
!macroend
