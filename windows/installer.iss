; Inno Setup script for the JCarlos Windows installer.
; Build with: ISCC.exe windows\installer.iss  (with APP_VERSION set)
#define MyAppName "JCarlos"
#define MyAppVersion GetEnv("APP_VERSION")
#define MyAppPublisher "JCarlos"
#define MyAppURL "https://jcarlos-i1l3.onrender.com/"

[Setup]
AppId={{7E5C2A54-3B7E-4B0A-9C0D-4D2F6B1E8A31}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=installer
OutputBaseFilename=JCarlos-Setup
SetupIconFile=JCarlos\app.ico
UninstallDisplayIcon={app}\JCarlos.exe
UninstallDisplayName={#MyAppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "publish\JCarlos.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\JCarlos"; Filename: "{app}\JCarlos.exe"
Name: "{autodesktop}\JCarlos"; Filename: "{app}\JCarlos.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\JCarlos.exe"; Description: "{cm:LaunchProgram,JCarlos}"; Flags: nowait postinstall skipifsilent
