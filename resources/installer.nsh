!ifndef nsProcess::FindProcess
  !include "nsProcess.nsh"
!endif

; Kill every Share MnK process (main app + Electron utility workers).
!macro killShareMnKProcesses
  DetailPrint "Stopping Share MnK..."

  nsExec::ExecToLog `"$SYSDIR\cmd.exe" /c taskkill /F /T /IM ShareMnK.exe 2>nul"`
  nsExec::ExecToLog `"$SYSDIR\cmd.exe" /c taskkill /F /T /IM "Share MnK.exe" 2>nul"`
  nsExec::ExecToLog `"$SYSDIR\cmd.exe" /c taskkill /F /T /IM ShareMnK.exe /FI "USERNAME eq %USERNAME%" 2>nul"`
  nsExec::ExecToLog `"$SYSDIR\cmd.exe" /c taskkill /F /T /IM "Share MnK.exe" /FI "USERNAME eq %USERNAME%" 2>nul"`

  Sleep 3000
!macroend

!macro preInit
  !insertmacro killShareMnKProcesses
!macroend

!macro customInit
  !insertmacro killShareMnKProcesses
!macroend

!macro customUnInit
  !insertmacro killShareMnKProcesses
!macroend

; Never block the installer with a "cannot be closed" dialog.
!macro customCheckAppRunning
  !insertmacro killShareMnKProcesses
!macroend

; Old uninstaller (from previous installs) may fail — kill processes and continue.
!macro customUnInstallCheck
  !insertmacro killShareMnKProcesses

  ${if} $R0 != 0
    DetailPrint "Previous uninstall returned $R0 — removing leftover files..."
    RMDir /r "$INSTDIR"
    Sleep 1500
  ${endif}
!macroend
