@echo off
rem Abre o Karaoke no navegador por um endereco local (http://localhost),
rem para as musicas do YouTube tocarem dentro do player. Deixe esta janela aberta enquanto usa.
title Karaoke
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0servidor\servidor.ps1"
if errorlevel 1 pause
