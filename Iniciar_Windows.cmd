@echo off
setlocal
if exist "%~dp0TEST-GO_1-0-0_Instalar_Windows_x64.exe" (
  start "" "%~dp0TEST-GO_1-0-0_Instalar_Windows_x64.exe"
  exit /b %ERRORLEVEL%
)
echo Falta TEST-GO_1-0-0_Instalar_Windows_x64.exe. Extrae todos los archivos del ZIP de la aplicacion.
pause
exit /b 1
