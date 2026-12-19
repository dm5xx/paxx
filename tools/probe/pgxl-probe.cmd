@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pgxl-probe.ps1" %*
