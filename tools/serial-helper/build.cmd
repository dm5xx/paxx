@echo off
rem Builds resources\SerialHelper.exe from tools\serial-helper\SerialHelper.cs with the csc.exe that
rem ships with the .NET Framework 4.x on every Windows 10/11.
setlocal
set CSC=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" set CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo csc.exe not found - install the .NET Framework 4.x
  exit /b 1
)
if not exist "%~dp0..\..\resources" mkdir "%~dp0..\..\resources"
"%CSC%" /nologo /optimize+ /target:exe /out:"%~dp0..\..\resources\SerialHelper.exe" "%~dp0SerialHelper.cs"
if errorlevel 1 exit /b 1
echo built %~dp0..\..\resources\SerialHelper.exe
