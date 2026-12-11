; Instalador do Karaokê para Windows 10/11 (Inno Setup) — gerado pelo GitHub Actions.
; Instala só para o usuário (sem administrador) em %LOCALAPPDATA%\Programs\Karaoke.
#define Versao GetEnv("VERSAO")
#if Versao == ""
  #define Versao "1.0"
#endif

[Setup]
AppId={{6B1E2C47-9D3A-4F58-8E21-5A7C0D9B3F14}
AppName=Karaokê
AppVersion={#Versao}
AppVerName=Karaokê {#Versao}
AppPublisher=@sidneyamorim
DefaultDirName={localappdata}\Programs\Karaoke
DefaultGroupName=Karaokê
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
OutputDir=..\saida
OutputBaseFilename=Karaoke-Setup
SetupIconFile=karaoke.ico
UninstallDisplayIcon={app}\Karaoke.exe
UninstallDisplayName=Karaokê
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes

[Languages]
Name: "pt"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "atalho"; Description: "Criar atalho na Área de Trabalho"; GroupDescription: "Atalhos:"

[InstallDelete]
; versão antiga (pacote .zip): atalhos que abriam o PowerShell
Type: files; Name: "{autodesktop}\Karaokê.lnk"
Type: files; Name: "{autoprograms}\Karaokê.lnk"

[Files]
Source: "..\saida\app\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\index.html"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\app.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\estilo.css"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\pontuacao.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\qrcode.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\celular.html"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\celular.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\indice.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\youtube.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\servidor\servidor.ps1"; DestDir: "{app}\servidor"; Flags: ignoreversion
Source: "karaoke.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Karaokê"; Filename: "{app}\Karaoke.exe"; IconFilename: "{app}\karaoke.ico"
Name: "{autodesktop}\Karaokê"; Filename: "{app}\Karaoke.exe"; IconFilename: "{app}\karaoke.ico"; Tasks: atalho

[Registry]
; versão antiga (pacote .zip) registrada com outro nome em "Aplicativos instalados"
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\Karaoke"; Flags: deletekey dontcreatekey

[Run]
Filename: "{app}\Karaoke.exe"; Description: "Abrir o Karaokê agora"; Flags: nowait postinstall skipifsilent
