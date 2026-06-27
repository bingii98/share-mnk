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

; Allow LAN discovery and inbound connections after install (Windows Firewall).
!macro customInstall
  DetailPrint "Adding Windows Firewall rules for Share MnK..."
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Share MnK (App)" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" profile=private,public enable=yes'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Share MnK (TCP)" dir=in action=allow protocol=TCP localport=24800 profile=private,public enable=yes'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Share MnK (mDNS)" dir=in action=allow protocol=UDP localport=5353 profile=private,public enable=yes'
!macroend
