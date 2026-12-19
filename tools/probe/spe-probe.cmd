@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0spe-probe.ps1" %*
