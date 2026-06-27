@echo off
echo Closing Share MnK...
taskkill /F /T /IM ShareMnK.exe 2>nul
taskkill /F /T /IM "Share MnK.exe" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "$names=@('ShareMnK','Share MnK'); foreach ($n in $names) { Get-Process -Name $n -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }"
timeout /t 2 /nobreak >nul
echo Done. You can run the installer now.
