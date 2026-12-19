; Instalador de Kiosco (ADR 009). Inno Setup 7.1, un solo KioscoSetup.exe con todo adentro.
;
; Dos procesos (ADR 009 sección 6):
;   * El proceso VISIBLE arranca SIN permisos de administrador. Muestra la bienvenida, hace la revisión previa, pide
;     permiso a Windows UNA vez (relanza este mismo .exe con /KIOSCOWORKER=1) y dibuja el avance leyendo
;     C:\ProgramData\Kiosco\estado\progreso.json. Al final abre Kiosco con el usuario de siempre.
;   * El proceso "worker" (con permisos, invisible) hace la instalación de verdad: copia los archivos y corre
;     scripts\install.ps1 (pasos 2 a 4). Nunca recibe contraseñas por la línea de comandos.
; El armado lo hace deploy\installer\build.mjs (npm run instalador), que define KioscoVersion, StagingDir y OutDir.

#ifndef KioscoVersion
  #define KioscoVersion "0.0.0"
#endif
#ifndef StagingDir
  #define StagingDir "staging"
#endif
#ifndef OutDir
  #define OutDir "out"
#endif

[Setup]
AppId={{6F1C2D7A-8B3E-4C59-9A1D-0E2F4B6C8D10}
AppName=Kiosco
AppVersion={#KioscoVersion}
AppVerName=Kiosco {#KioscoVersion}
AppPublisher=Kiosco
VersionInfoVersion={#KioscoVersion}
VersionInfoProductName=Kiosco
VersionInfoDescription=Instalador de Kiosco
DefaultDirName={code:GetDefaultDir}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
; La bienvenida es la que avisa "Windows te va a pedir permiso" (Inno 6+ la oculta por defecto).
DisableWelcomePage=no
DisableReadyMemo=yes
DisableStartupPrompt=yes
AllowNoIcons=yes
UsePreviousAppDir=no
UsePreviousLanguage=no
ShowLanguageDialog=no
CloseApplications=no
RestartApplications=no
SetupLogging=yes
; Sin permisos al arrancar; el worker se relanza con /ALLUSERS y pide permiso a Windows una sola vez.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=commandline
; Instalador de 64 bits: los PowerShell, sc.exe y rutas ({sys}, Program Files) son los nativos, sin WOW64.
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
; Solo el worker deja desinstalador y entrada en "Aplicaciones".
Uninstallable=IsWorker
CreateUninstallRegKey=IsWorker
UninstallDisplayIcon={app}\launcher\Kiosco.exe
UninstallDisplayName=Kiosco
OutputDir={#OutDir}
OutputBaseFilename=KioscoSetup
SetupIconFile=assets\kiosco.ico
WizardStyle=modern
WizardImageFile=assets\wizard-164.bmp,assets\wizard-192.bmp,assets\wizard-246.bmp,assets\wizard-328.bmp
WizardSmallImageFile=assets\wizard-small-55.bmp,assets\wizard-small-64.bmp,assets\wizard-small-80.bmp,assets\wizard-small-110.bmp
Compression=lzma2/ultra64
SolidCompression=yes
LZMAUseSeparateProcess=yes

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Messages]
SetupAppTitle=Instalar Kiosco
SetupWindowTitle=Kiosco
ExitSetupTitle=Salir
ExitSetupMessage=Kiosco todavía no está instalado. Si salís ahora, no se va a instalar.%n%n¿Querés salir?
ButtonFinish=&Listo
FinishedHeadingLabel=Kiosco está listo
FinishedLabelNoIcons=Ya podés usar Kiosco.
FinishedLabel=Ya podés usar Kiosco. Te dejamos accesos directos en el escritorio y en el menú Inicio.
ClickFinish=Tocá Listo para cerrar esta ventana.
ConfirmUninstall=¿Querés desinstalar Kiosco? Tus datos se conservan salvo que elijas borrarlos.
UninstallStatusLabel=Sacando Kiosco de esta PC. Esto tarda un momento.

[Files]
; Ayudantes que el asistente necesita ANTES de instalar: se extraen a {tmp}. Quedan en su propio bloque comprimido
; (solidbreak en la primera entrada de abajo) para que extraerlos no obligue a descomprimir todo.
Source: "{#StagingDir}\scripts\comun.ps1"; DestDir: "{tmp}"; Flags: dontcopy
Source: "{#StagingDir}\scripts\install.ps1"; DestDir: "{tmp}"; Flags: dontcopy
Source: "{#StagingDir}\scripts\piezas.json"; DestDir: "{tmp}"; Flags: dontcopy
Source: "{#StagingDir}\scripts\lanzar-worker.ps1"; DestDir: "{tmp}"; Flags: dontcopy
Source: "{#StagingDir}\scripts\informe-usuario.ps1"; DestDir: "{tmp}"; Flags: dontcopy
; Programas (solo el worker).
Source: "{#StagingDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: IsWorker

[Icons]
Name: "{commondesktop}\Kiosco"; Filename: "{app}\launcher\Kiosco.exe"; IconFilename: "{app}\launcher\Kiosco.exe"; Check: IsWorker
Name: "{commonprograms}\Kiosco"; Filename: "{app}\launcher\Kiosco.exe"; IconFilename: "{app}\launcher\Kiosco.exe"; Check: IsWorker
Name: "{commonprograms}\Reparar Kiosco"; Filename: "{app}\launcher\Kiosco.exe"; Parameters: "--reparar"; IconFilename: "{app}\launcher\Kiosco.exe"; Check: IsWorker

[Run]
; "Abrir Kiosco" ya marcado. Lo lanza el proceso visible (sin permisos): el navegador no se abre como administrador.
Filename: "{code:GetLauncherPath}"; Description: "Abrir Kiosco"; Flags: postinstall nowait skipifsilent; Check: not IsWorker

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{6F1C2D7A-8B3E-4C59-9A1D-0E2F4B6C8D10}_is1';
  MaxWaitMs = 5400000;       // 90 minutos como tope absoluto de la instalación
  ClasePasoFin1 = 25;        // porcentaje donde termina cada paso (para el avance suave)
  ClasePasoFin2 = 60;
  ClasePasoFin3 = 80;

function GetTickCount: Cardinal; external 'GetTickCount@kernel32.dll stdcall';
procedure ExitProcess(uExitCode: UINT); external 'ExitProcess@kernel32.dll stdcall';

var
  PageProgress: TOutputProgressWizardPage;
  PageError: TWizardPage;
  ErrBody: TNewStaticText;
  BtnRetry, BtnReport: TNewButton;
  LinkAdvanced: TNewStaticText;
  AdvDir, AdvApi, AdvDb: String;
  AdvChanged: Boolean;
  ErrCode, ErrExtra: String;
  InstVersion, InstFase, Modo: String;
  RunId: String;
  Busy: Boolean;

// ---------------------------------------------------------------- utilidades
function IsWorker: Boolean;
begin
  Result := ExpandConstant('{param:KIOSCOWORKER|0}') = '1';
end;

function WorkerInstallDir: String;
var
  D: String;
begin
  D := ExpandConstant('{param:DIR|}');
  if D = '' then D := ExpandConstant('{commonpf64}') + '\Kiosco';
  while (Length(D) > 3) and (D[Length(D)] = '\') do D := Copy(D, 1, Length(D) - 1);
  Result := D;
end;

// La carpeta de programas solo puede estar dentro de Program Files: sin "..", "~" ni rutas de red (ahí solo escriben administradores).
function SafeProgramDir(const D: String): Boolean;
var
  Full: String;
begin
  Result := False;
  if (Pos('..', D) > 0) or (Pos('~', D) > 0) or (Copy(D, 1, 2) = '\\') then Exit;
  Full := Lowercase(ExpandFileName(D)) + '\';
  Result := Pos(Lowercase(ExpandConstant('{commonpf64}')) + '\', Full) = 1;
end;

function GetDefaultDir(Param: String): String;
begin
  // El proceso visible no instala nada: su "carpeta" es una temporal que Windows borra sola.
  if IsWorker then Result := WorkerInstallDir
  else Result := ExpandConstant('{tmp}\kiosco-app');
end;

function GetLauncherPath(Param: String): String;
var
  D: String;
begin
  D := AdvDir;
  if D = '' then D := ExpandConstant('{commonpf64}') + '\Kiosco';
  Result := D + '\launcher\Kiosco.exe';
end;

function StateDir: String;
begin
  Result := ExpandConstant('{commonappdata}') + '\Kiosco\estado';
end;

function PsExe: String;
begin
  Result := ExpandConstant('{sys}') + '\WindowsPowerShell\v1.0\powershell.exe';
end;

function ReadText(const FileName: String): String;
var
  A: AnsiString;
begin
  Result := '';
  if FileExists(FileName) then
    if LoadStringFromFile(FileName, A) then Result := String(A);
end;

// Búsqueda simple en el JSON (solo ASCII, valores sin comillas escapadas: así lo escribe install.ps1).
function JsonGet(const S, Key: String): String;
var
  P, Q: Integer;
  Pat: String;
begin
  Result := '';
  Pat := '"' + Key + '"';
  P := Pos(Pat, S);
  if P = 0 then Exit;
  P := P + Length(Pat);
  while (P <= Length(S)) and ((S[P] = ' ') or (S[P] = ':')) do P := P + 1;
  if P > Length(S) then Exit;
  if S[P] = '"' then
  begin
    P := P + 1;
    Q := P;
    while (Q <= Length(S)) and (S[Q] <> '"') do Q := Q + 1;
    Result := Copy(S, P, Q - P);
  end else
  begin
    Q := P;
    while (Q <= Length(S)) and (S[Q] <> ',') and (S[Q] <> '}') and (S[Q] <> ' ') do Q := Q + 1;
    Result := Copy(S, P, Q - P);
  end;
end;

// Compara versiones x.y.z: -1, 0 o 1.
function VerPart(var S: String): Integer;
var
  P: Integer;
begin
  P := Pos('.', S);
  if P = 0 then
  begin
    Result := StrToIntDef(S, 0);
    S := '';
  end else
  begin
    Result := StrToIntDef(Copy(S, 1, P - 1), 0);
    S := Copy(S, P + 1, Length(S));
  end;
end;

function VerCmp(A, B: String): Integer;
var
  I, X, Y: Integer;
begin
  Result := 0;
  for I := 1 to 4 do
  begin
    X := VerPart(A);
    Y := VerPart(B);
    if X < Y then begin Result := -1; Exit; end;
    if X > Y then begin Result := 1; Exit; end;
  end;
end;

function MakeRunId: String;
begin
  Result := GetDateTimeString('yyyymmddhhnnss', #0, #0) + '-' + IntToStr(GetTickCount) + '-' + IntToStr(Random(100000));
end;

// ---------------------------------------------------------------- textos (ADR 009 sección 14)
function ErrText(const Code, Extra: String): String;
begin
  Result := '';
  if Code = 'UAC_DENIED' then Result := 'Windows no dio permiso para instalar. No se cambió nada en tu PC. Tocá Reintentar y, cuando Windows pregunte, tocá Sí.'
  else if Code = 'WINDOWS_UNSUPPORTED' then Result := 'Kiosco necesita Windows 10 (versión 1809 o más nueva) u 11, de 64 bits. No se cambió nada en tu PC.'
  else if Code = 'DISK_SPACE' then Result := 'Falta espacio en el disco C: (hacen falta ' + Extra + ' GB libres). No se cambió nada. Liberá espacio y tocá Reintentar.'
  else if Code = 'MANUAL_INSTALL_FOUND' then Result := 'Esta PC tiene una instalación de Kiosco hecha a mano. Para cuidar esos datos, el instalador no sigue y no cambió nada. Llamá a soporte.'
  else if Code = 'FOLDER_NOT_SAFE' then Result := 'Encontramos una carpeta de Kiosco que no creó este instalador. Por seguridad no seguimos. No se cambió nada. Llamá a soporte.'
  else if Code = 'NO_FREE_PORT' then Result := 'Otro programa está usando lo que Kiosco necesita para atender. Tus datos no se tocaron. Cerrá los demás programas y tocá Reintentar.'
  else if Code = 'DB_INIT_FAILED' then Result := 'No pudimos preparar la base de datos. Todavía no había datos tuyos. Tocá Reintentar; si vuelve a pasar, guardá el informe y llamá a soporte.'
  else if Code = 'START_FAILED' then Result := 'Kiosco quedó instalado pero no arrancó. Tus datos están a salvo. Tocá Reintentar.'
  else if Code = 'INTERRUPTED' then Result := 'La instalación anterior quedó a medias (por ejemplo, se apagó la PC). Tus datos están a salvo. Tocá Continuar para terminarla.'
  else if Code = 'DATA_WITHOUT_SECRETS' then Result := 'Encontramos datos de una instalación anterior, pero falta su configuración. No tocamos nada. Llamá a soporte.'
  else if Code = 'DOWNGRADE' then Result := 'Ya tenés una versión más nueva de Kiosco (' + Extra + '). No hace falta instalar esta.'
  else if Code = 'UPDATE_ROLLED_BACK' then Result := 'No se pudo actualizar. Volvimos a la versión anterior y tus datos quedaron como estaban antes de empezar. Podés seguir trabajando.'
  else if Code = 'UPDATE_ROLLBACK_FAILED' then Result := 'No se pudo actualizar ni volver a la versión anterior. Tus datos están guardados en una copia hecha antes de empezar. No borres nada y llamá a soporte.'
  else Result := 'Algo no salió como esperábamos. Tus datos están a salvo. Tocá Reintentar; si vuelve a pasar, guardá el informe y llamá a soporte.';
end;

function CanRetry(const Code: String): Boolean;
begin
  Result := (Code = 'UAC_DENIED') or (Code = 'DISK_SPACE') or (Code = 'NO_FREE_PORT') or (Code = 'DB_INIT_FAILED') or
            (Code = 'START_FAILED') or (Code = 'INTERRUPTED') or (Code = 'FALLO');
end;

function StepText(Paso: Integer): String;
begin
  if Paso <= 1 then Result := 'Copiando archivos (paso 1 de 4)'
  else if Paso = 2 then Result := 'Preparando la base de datos (paso 2 de 4)'
  else if Paso = 3 then Result := 'Configurando el sistema (paso 3 de 4)'
  else Result := 'Revisando que todo funcione (paso 4 de 4)';
end;

function StepEnd(Paso: Integer): Integer;
begin
  if Paso <= 1 then Result := ClasePasoFin1
  else if Paso = 2 then Result := ClasePasoFin2
  else if Paso = 3 then Result := ClasePasoFin3
  else Result := 99;
end;

// ---------------------------------------------------------------- revisión previa (sin permisos, sin cambiar nada)
procedure ReadInstalled;
var
  S, V: String;
begin
  InstVersion := '';
  InstFase := '';
  S := ReadText(StateDir + '\instalacion.json');
  if S <> '' then
  begin
    InstVersion := JsonGet(S, 'version');
    InstFase := JsonGet(S, 'fase');
  end;
  if (InstVersion = '') and RegQueryStringValue(HKLM, UninstallKey, 'DisplayVersion', V) then
  begin
    InstVersion := V;
    if InstFase = '' then InstFase := 'LISTA';
  end;
  Modo := 'nueva';
  if InstFase = 'LISTA' then
  begin
    if VerCmp(InstVersion, '{#KioscoVersion}') < 0 then Modo := 'actualizar'
    else if VerCmp(InstVersion, '{#KioscoVersion}') = 0 then Modo := 'reparar'
    else Modo := 'bajar';
  end
  else if InstFase <> '' then Modo := 'continuar';
end;

function RunPrecheck(var Code, Extra: String): Boolean;
var
  Ver: TWindowsVersion;
  Free, Total: Int64;
  Img: String;
begin
  Code := '';
  Extra := '';
  GetWindowsVersionEx(Ver);
  if (not IsWin64) or (Ver.Major < 10) or ((Ver.Major = 10) and (Ver.Build < 17763)) then
    Code := 'WINDOWS_UNSUPPORTED'
  else
  begin
    ReadInstalled;
    if FileExists('C:\kiosco\app\apps\api\dist\server.mjs') or DirExists('C:\kiosco\data\uploads') or DirExists('C:\kiosco\data\backup-tmp') or
       (RegQueryStringValue(HKLM, 'SYSTEM\CurrentControlSet\Services\kiosco-api', 'ImagePath', Img) and (Pos('c:\kiosco\', Lowercase(Img)) > 0)) then
    begin
      // Solo una instalación manual de verdad frena (ADR 006 1.1); una carpeta C:\kiosco con otra cosa, no.
      Code := 'MANUAL_INSTALL_FOUND';
      Log('MANUAL_INSTALL_FOUND: hay datos o programas de una instalación manual en C:\kiosco (o el servicio kiosco-api apunta ahí)');
    end
    else if Modo = 'bajar' then
    begin
      Code := 'DOWNGRADE';
      Extra := InstVersion;
    end
    else if GetSpaceOnDisk64(ExpandConstant('{sd}'), Free, Total) and (Free < Int64(2) * 1024 * 1024 * 1024) then
    begin
      Code := 'DISK_SPACE';
      Extra := '2';
    end;
  end;
  Result := Code = '';
end;

// ---------------------------------------------------------------- opciones avanzadas
procedure ShowAdvanced;
var
  F: TSetupForm;
  L1, L2, L3, Note: TNewStaticText;
  E1, E2, E3: TNewEdit;
  Ok, Cancel: TNewButton;
  Dir: String;
begin
  F := CreateCustomForm(ScaleX(440), ScaleY(300), False, True);
  try
    F.Caption := 'Opciones avanzadas';
    Note := TNewStaticText.Create(F);
    Note.Parent := F;
    Note.WordWrap := True;
    Note.SetBounds(ScaleX(16), ScaleY(14), ScaleX(408), ScaleY(48));
    Note.Caption := 'Casi nunca hace falta cambiar esto. Si no sabés qué poner, dejá los valores que ya están: Kiosco los elige solo.';

    L1 := TNewStaticText.Create(F);
    L1.Parent := F;
    L1.Caption := 'Carpeta de los programas';
    L1.SetBounds(ScaleX(16), ScaleY(76), ScaleX(408), ScaleY(16));
    E1 := TNewEdit.Create(F);
    E1.Parent := F;
    E1.SetBounds(ScaleX(16), ScaleY(94), ScaleX(408), ScaleY(24));
    Dir := AdvDir;
    if Dir = '' then Dir := ExpandConstant('{commonpf64}') + '\Kiosco';
    E1.Text := Dir;

    L2 := TNewStaticText.Create(F);
    L2.Parent := F;
    L2.Caption := 'Número de acceso de Kiosco (se prueba y se cambia solo si está ocupado)';
    L2.SetBounds(ScaleX(16), ScaleY(130), ScaleX(408), ScaleY(16));
    E2 := TNewEdit.Create(F);
    E2.Parent := F;
    E2.SetBounds(ScaleX(16), ScaleY(148), ScaleX(120), ScaleY(24));
    if AdvApi = '' then E2.Text := '3700' else E2.Text := AdvApi;

    L3 := TNewStaticText.Create(F);
    L3.Parent := F;
    L3.Caption := 'Número de acceso de la base de datos';
    L3.SetBounds(ScaleX(16), ScaleY(184), ScaleX(408), ScaleY(16));
    E3 := TNewEdit.Create(F);
    E3.Parent := F;
    E3.SetBounds(ScaleX(16), ScaleY(202), ScaleX(120), ScaleY(24));
    if AdvDb = '' then E3.Text := '5491' else E3.Text := AdvDb;

    Ok := TNewButton.Create(F);
    Ok.Parent := F;
    Ok.Caption := 'Aceptar';
    Ok.ModalResult := mrOk;
    Ok.Default := True;
    Ok.SetBounds(ScaleX(244), ScaleY(256), ScaleX(86), ScaleY(26));
    Cancel := TNewButton.Create(F);
    Cancel.Parent := F;
    Cancel.Caption := 'Cancelar';
    Cancel.ModalResult := mrCancel;
    Cancel.Cancel := True;
    Cancel.SetBounds(ScaleX(338), ScaleY(256), ScaleX(86), ScaleY(26));

    if F.ShowModal = mrOk then
    begin
      Dir := Trim(E1.Text);
      while (Length(Dir) > 3) and (Dir[Length(Dir)] = '\') do Dir := Copy(Dir, 1, Length(Dir) - 1);
      // Los programas solo pueden ir dentro de Program Files: ahí solo escriben los administradores.
      if not SafeProgramDir(Dir) then
        MsgBox('La carpeta de los programas tiene que estar dentro de ' + ExpandConstant('{commonpf64}') + '. Se deja la carpeta de siempre.', mbInformation, MB_OK)
      else
        AdvDir := Dir;
      if (StrToIntDef(E2.Text, 0) >= 1024) and (StrToIntDef(E2.Text, 0) <= 65000) then AdvApi := E2.Text;
      if (StrToIntDef(E3.Text, 0) >= 1024) and (StrToIntDef(E3.Text, 0) <= 65000) then AdvDb := E3.Text;
      AdvChanged := True;
    end;
  finally
    F.Free;
  end;
end;

procedure LinkAdvancedClick(Sender: TObject);
begin
  ShowAdvanced;
end;

// ---------------------------------------------------------------- informe para soporte
procedure SaveReportClick(Sender: TObject);
var
  Dest: String;
  Rc: Integer;
begin
  Dest := ExpandConstant('{userdesktop}') + '\Informe Kiosco ' + GetDateTimeString('yyyy-mm-dd hh-nn', '-', #0) + '.zip';
  try
    ExtractTemporaryFile('comun.ps1');
    ExtractTemporaryFile('informe-usuario.ps1');
    if Exec(PsExe, '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}') + '\informe-usuario.ps1" -InnoLog "' +
            ExpandConstant('{log}') + '" -Destino "' + Dest + '"', '', SW_HIDE, ewWaitUntilTerminated, Rc) and (Rc = 0) and FileExists(Dest) then
      MsgBox('Guardamos el informe en tu escritorio: ' + ExtractFileName(Dest) + '. Mandáselo a soporte.', mbInformation, MB_OK)
    else
      MsgBox('No pudimos guardar el informe. Tus datos están a salvo. Probá de nuevo o llamá a soporte.', mbError, MB_OK);
  except
    MsgBox('No pudimos guardar el informe. Tus datos están a salvo. Probá de nuevo o llamá a soporte.', mbError, MB_OK);
  end;
end;

// ---------------------------------------------------------------- instalación (proceso visible)
function CodeFromExit(N: Integer; var Extra: String): String;
begin
  Extra := '';
  Result := 'INTERRUPTED';
  if N = 11 then Result := 'FOLDER_NOT_SAFE'
  else if N = 12 then Result := 'MANUAL_INSTALL_FOUND'
  else if N = 14 then begin Result := 'DOWNGRADE'; Extra := InstVersion; end
  else if N = 15 then Result := 'DATA_WITHOUT_SECRETS'
  else if N = 16 then Result := 'UPDATE_ROLLED_BACK'
  else if N = 17 then Result := 'UAC_DENIED'
  else if N = 18 then Result := 'NO_FREE_PORT'
  else if N = 19 then Result := 'INTERRUPTED'
  else if N = 20 then Result := 'DB_INIT_FAILED'
  else if N = 21 then Result := 'START_FAILED'
  else if N = 22 then Result := 'UPDATE_ROLLBACK_FAILED'
  else if N >= 100 then begin Result := 'DISK_SPACE'; Extra := IntToStr(N - 100); end;
end;

// ¿Sigue vivo el proceso con permisos? (lanzar-worker.ps1 deja su PID en worker.pid)
function WorkerAlive: Boolean;
var
  Pid: String;
  Rc: Integer;
begin
  Result := True;
  Pid := Trim(ReadText(ExpandConstant('{tmp}') + '\worker.pid'));
  if StrToIntDef(Pid, 0) = 0 then Exit;
  if Exec(PsExe, '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command "if (Get-Process -Id ' + Pid + ' -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"', '', SW_HIDE, ewWaitUntilTerminated, Rc) then
    Result := Rc = 0;
end;

// Corre el worker y muestra el avance. Deja ErrCode vacío si todo salió bien.
procedure RunWorkerFlow;
var
  ResFile, Args, Res, J, Estado, Dots: String;
  Rc, Pct, Disp, Target, PasoN, Tick, I, N: Integer;
  Started, LastPctTick, Final, FinalTick, LastChangeTick, LastCheck: Cardinal;
  LastTs, Ts: String;
  Done: Boolean;
begin
  ErrCode := '';
  ErrExtra := '';
  if not RunPrecheck(ErrCode, ErrExtra) then Exit;

  RunId := MakeRunId;
  ResFile := ExpandConstant('{tmp}') + '\worker.res';
  DeleteFile(ResFile);
  Args := '/ALLUSERS /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /KIOSCOWORKER=1 /RUNID=' + RunId;
  if AdvChanged then
  begin
    if AdvDir <> '' then Args := Args + ' /DIR="' + AdvDir + '"';
    if AdvApi <> '' then Args := Args + ' /APIPORT=' + AdvApi;
    if AdvDb <> '' then Args := Args + ' /DBPORT=' + AdvDb;
  end;
  StringChangeEx(Args, '"', '\"', True);
  ExtractTemporaryFile('lanzar-worker.ps1');
  if not Exec(PsExe, '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}') + '\lanzar-worker.ps1" -Exe "' +
              ExpandConstant('{srcexe}') + '" -ArgLine "' + Args + '" -Result "' + ResFile + '"', '', SW_HIDE, ewNoWait, Rc) then
  begin
    ErrCode := 'INTERRUPTED';
    Exit;
  end;

  Busy := True;
  WizardForm.NextButton.Enabled := False;
  WizardForm.BackButton.Enabled := False;
  WizardForm.CancelButton.Enabled := False;
  PageProgress.SetText(StepText(1), 'Esperando el permiso de Windows…');
  PageProgress.SetProgress(0, 1000);
  PageProgress.Show;
  try
    Started := GetTickCount;
    LastPctTick := Started;
    LastChangeTick := Started;
    LastCheck := Started;
    LastTs := '';
    Disp := 0;
    Pct := 0;
    PasoN := 1;
    Tick := 0;
    Done := False;
    Final := 0;
    FinalTick := 0;
    while not Done do
    begin
      Sleep(250);
      Tick := Tick + 1;
      // 1) Archivo de resultado del lanzador (permiso denegado o worker terminado).
      Res := Trim(ReadText(ResFile));
      if Res <> '' then Done := True;
      // 2) Avance que escribe install.ps1.
      J := ReadText(StateDir + '\progreso.json');
      if (J <> '') and (JsonGet(J, 'runId') = RunId) then
      begin
        Estado := JsonGet(J, 'estado');
        N := StrToIntDef(JsonGet(J, 'paso'), PasoN);
        if N > PasoN then PasoN := N;
        Ts := JsonGet(J, 'ts');
        if Ts <> LastTs then begin LastTs := Ts; LastChangeTick := GetTickCount; end;
        Target := StrToIntDef(JsonGet(J, 'porcentaje'), 0) * 10;
        if Target > Disp then begin Disp := Target; LastPctTick := GetTickCount; end;
        if (Estado = 'ok') or (Estado = 'error') then
        begin
          if FinalTick = 0 then FinalTick := GetTickCount;
          // Dejamos que el worker termine solo; si tarda más de 20 s en cerrar, seguimos igual.
          if (GetTickCount - FinalTick) > 20000 then Done := True;
        end;
      end;
      // Avance suave: si pasan más de 2 s sin novedades, la barra se mueve apenas (sin pasar del fin del paso).
      if (GetTickCount - LastPctTick) > 2000 then
        if Disp < (StepEnd(PasoN) * 10 - 5) then Disp := Disp + 1;
      Dots := '';
      for I := 1 to (Tick div 2) mod 4 do Dots := Dots + '.';
      PageProgress.SetText(StepText(PasoN), 'Esto puede tardar unos minutos. No apagues la PC' + Dots);
      PageProgress.SetProgress(Disp, 1000);
      // Si el avance no cambia en 3 minutos y el proceso con permisos ya no existe, no se espera más.
      if (not Done) and ((GetTickCount - LastChangeTick) > 180000) and ((GetTickCount - LastCheck) > 15000) then
      begin
        LastCheck := GetTickCount;
        if not WorkerAlive then Done := True;
      end;
      if (GetTickCount - Started) > MaxWaitMs then Done := True;
    end;
  finally
    PageProgress.Hide;
    WizardForm.NextButton.Enabled := True;
    WizardForm.BackButton.Enabled := True;
    WizardForm.CancelButton.Enabled := True;
    Busy := False;
  end;

  // Resultado final: primero lo que dice el worker en el JSON, después el código de salida.
  J := ReadText(StateDir + '\progreso.json');
  Estado := '';
  if (J <> '') and (JsonGet(J, 'runId') = RunId) then Estado := JsonGet(J, 'estado');
  if Estado = 'ok' then Exit;
  if Estado = 'error' then
  begin
    ErrCode := JsonGet(J, 'codigo');
    ErrExtra := JsonGet(J, 'extra');
    if ErrCode = '' then ErrCode := 'START_FAILED';
    Exit;
  end;
  if Res = 'uac' then begin ErrCode := 'UAC_DENIED'; Exit; end;
  if (Res = 'gone') or (Res = 'fail') then begin ErrCode := 'INTERRUPTED'; Exit; end;
  if Copy(Res, 1, 5) = 'exit:' then
  begin
    N := StrToIntDef(Copy(Res, 6, 10), 1);
    if N = 0 then ErrCode := 'INTERRUPTED' else ErrCode := CodeFromExit(N, ErrExtra);
    Exit;
  end;
  ErrCode := 'INTERRUPTED';
end;

procedure RetryClick(Sender: TObject);
begin
  RunWorkerFlow;
  if ErrCode = '' then
  begin
    WizardForm.NextButton.Visible := True;
    WizardForm.NextButton.OnClick(WizardForm.NextButton);
  end else
  begin
    ErrBody.Caption := ErrText(ErrCode, ErrExtra);
    BtnRetry.Visible := CanRetry(ErrCode);
    if ErrCode = 'INTERRUPTED' then BtnRetry.Caption := 'Continuar' else BtnRetry.Caption := 'Reintentar';
  end;
end;

// ---------------------------------------------------------------- páginas del asistente
procedure InitializeWizard;
begin
  if IsWorker then Exit;
  ReadInstalled;
  PageProgress := CreateOutputProgressPage('Instalando Kiosco', 'No cierres esta ventana. Kiosco se está preparando.');

  PageError := CreateCustomPage(wpWelcome, 'No pudimos terminar', 'Esto fue lo que pasó.');
  ErrBody := TNewStaticText.Create(PageError);
  ErrBody.Parent := PageError.Surface;
  ErrBody.WordWrap := True;
  ErrBody.AutoSize := False;
  ErrBody.SetBounds(0, 0, PageError.SurfaceWidth, ScaleY(110));
  BtnRetry := TNewButton.Create(PageError);
  BtnRetry.Parent := PageError.Surface;
  BtnRetry.Caption := 'Reintentar';
  BtnRetry.SetBounds(0, ScaleY(124), ScaleX(150), ScaleY(28));
  BtnRetry.OnClick := @RetryClick;
  BtnReport := TNewButton.Create(PageError);
  BtnReport.Parent := PageError.Surface;
  BtnReport.Caption := 'Guardar informe para soporte';
  BtnReport.SetBounds(ScaleX(160), ScaleY(124), ScaleX(200), ScaleY(28));
  BtnReport.OnClick := @SaveReportClick;

  LinkAdvanced := TNewStaticText.Create(WizardForm);
  LinkAdvanced.Parent := WizardForm.WelcomePage;
  LinkAdvanced.Caption := 'Opciones avanzadas';
  LinkAdvanced.Cursor := crHand;
  LinkAdvanced.Font.Style := [fsUnderline];
  LinkAdvanced.Font.Color := clHotLight;
  LinkAdvanced.SetBounds(WizardForm.WelcomeLabel2.Left, WizardForm.WelcomePage.Height - ScaleY(26), ScaleX(150), ScaleY(18));
  LinkAdvanced.OnClick := @LinkAdvancedClick;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if IsWorker then Exit;
  if (PageError <> nil) and (PageID = PageError.ID) then Result := ErrCode = '';
end;

procedure CurPageChanged(CurPageID: Integer);
var
  Verbo, Texto: String;
begin
  if IsWorker then Exit;
  if CurPageID = wpWelcome then
  begin
    ReadInstalled;
    Verbo := 'Instalar';
    Texto := 'Vamos a instalar Kiosco en esta PC. Tarda unos minutos y no tenés que hacer nada más.' + #13#10#13#10 +
             'Cuando toques Instalar, Windows te va a pedir permiso: tocá Sí.';
    if Modo = 'actualizar' then
    begin
      Verbo := 'Actualizar';
      Texto := 'Vamos a actualizar Kiosco de la versión ' + InstVersion + ' a la {#KioscoVersion}. Antes guardamos una copia de tus datos. ' +
               'Mientras tanto no se puede vender (unos minutos). Si estás en medio de una venta, terminala antes de seguir.' + #13#10#13#10 +
               'Cuando toques Actualizar, Windows te va a pedir permiso: tocá Sí.';
    end
    else if Modo = 'reparar' then
    begin
      Verbo := 'Reparar';
      Texto := 'Kiosco ya está instalado (versión ' + InstVersion + '). Si algo no anda, lo revisamos y lo arreglamos sin perder tus datos.' + #13#10#13#10 +
               'Cuando toques Reparar, Windows te va a pedir permiso: tocá Sí.';
    end
    else if Modo = 'continuar' then
    begin
      Verbo := 'Continuar';
      Texto := 'La instalación anterior quedó a medias. Tus datos están a salvo. Tocá Continuar para terminarla.' + #13#10#13#10 +
               'Windows te va a pedir permiso: tocá Sí.';
    end
    else if Modo = 'bajar' then
    begin
      Texto := ErrText('DOWNGRADE', InstVersion);
    end;
    WizardForm.WelcomeLabel1.Caption := 'Bienvenido a Kiosco';
    WizardForm.WelcomeLabel2.Caption := Texto;
    WizardForm.NextButton.Caption := Verbo;
    WizardForm.NextButton.Visible := Modo <> 'bajar';
    LinkAdvanced.Visible := Modo = 'nueva';
  end
  else if CurPageID = PageError.ID then
  begin
    ErrBody.Caption := ErrText(ErrCode, ErrExtra);
    BtnRetry.Visible := CanRetry(ErrCode);
    if ErrCode = 'INTERRUPTED' then BtnRetry.Caption := 'Continuar' else BtnRetry.Caption := 'Reintentar';
    WizardForm.NextButton.Visible := False;
    WizardForm.CancelButton.Caption := 'Cerrar';
  end
  else if CurPageID = wpFinished then
  begin
    WizardForm.CancelButton.Visible := False;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if IsWorker then Exit;
  if CurPageID = wpWelcome then RunWorkerFlow;
  // Con error, la página siguiente es la de "No pudimos terminar".
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if IsWorker then Exit;
  if Busy then Cancel := False
  else if (PageError <> nil) and (CurPageID = PageError.ID) then Confirm := False
  else if CurPageID = wpFinished then Confirm := False;
end;

// ---------------------------------------------------------------- proceso con permisos (worker)
function RunInstallScript(const Script, Fase: String): Integer;
var
  Rc: Integer;
begin
  Result := 1;
  if Exec(PsExe, '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + Script + '" -Fase ' + Fase +
          ' -RunId "' + ExpandConstant('{param:RUNID|manual}') + '" -InstallDir "' + WorkerInstallDir + '" -Version "{#KioscoVersion}"' +
          ' -ApiPort ' + ExpandConstant('{param:APIPORT|0}') + ' -DbPort ' + ExpandConstant('{param:DBPORT|0}'), '', SW_HIDE, ewWaitUntilTerminated, Rc) then
    Result := Rc;
end;

function InitializeSetup: Boolean;
var
  Rc: Integer;
begin
  Result := True;
  if not IsWorker then Exit;
  if not IsAdmin then
  begin
    ExitProcess(17);
  end;
  if not SafeProgramDir(WorkerInstallDir) then ExitProcess(11);
  // Revisión de carpetas, espacio y (si hace falta) copia de los datos: ANTES de copiar nada.
  ExtractTemporaryFile('comun.ps1');
  ExtractTemporaryFile('install.ps1');
  ExtractTemporaryFile('piezas.json');
  Rc := RunInstallScript(ExpandConstant('{tmp}') + '\install.ps1', 'Previa');
  if Rc <> 0 then
  begin
    // El motivo concreto (qué carpeta o chequeo, sin secretos) queda en el registro de Inno.
    Log('install.ps1 -Fase Previa terminó con código ' + IntToStr(Rc) + '. Motivo: ' + ReadText(ExpandConstant('{tmp}') + '\motivo.txt'));
    // El registro del worker (SetupLogging) se copia a ProgramData\Kiosco\logs (carpeta bloqueada) si ya existe.
    if DirExists(ExpandConstant('{commonappdata}') + '\Kiosco\logs') then
      FileCopy(ExpandConstant('{log}'), ExpandConstant('{commonappdata}') + '\Kiosco\logs\instalador-' + ExpandConstant('{param:RUNID|manual}') + '.log', False);
    ExitProcess(Rc);
  end;
end;

// Red de seguridad: si el script terminó con error y progreso.json no dice ok ni error, se deja "error" (solo ASCII).
procedure EnsureFinalState(Rc: Integer);
var
  F, J, Estado: String;
begin
  F := StateDir + '\progreso.json';
  J := ReadText(F);
  Estado := '';
  if (J <> '') and (JsonGet(J, 'runId') = ExpandConstant('{param:RUNID|manual}')) then Estado := JsonGet(J, 'estado');
  if (Estado = 'ok') or (Estado = 'error') then Exit;
  if (Rc = 0) and (Estado = 'ok') then Exit;
  SaveStringToFile(F, '{"runId":"' + ExpandConstant('{param:RUNID|manual}') + '","estado":"error","paso":4,"total":4,"mensaje":"","detalle":"","porcentaje":0,' +
    '"error":{"codigo":"INTERRUPTED","quePaso":"","datosASalvo":"","queHacer":"","extra":""},"ts":"' + GetDateTimeString('yyyy-mm-dd"T"hh:nn:ss', '-', ':') + 'Z"}', False);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Rc: Integer;
begin
  if not IsWorker then Exit;
  if CurStep = ssPostInstall then
  begin
    // Pasos 2 a 4 desde la carpeta ya instalada (en Program Files solo escriben administradores).
    Rc := RunInstallScript(WorkerInstallDir + '\scripts\install.ps1', 'Instalar');
    Log('install.ps1 -Fase Instalar terminó con código ' + IntToStr(Rc));
    EnsureFinalState(Rc);
  end;
end;

procedure DeinitializeSetup;
begin
  // Deja el registro del instalador junto a los demás, para el informe de soporte (sin secretos: nunca se pasan por línea de comandos).
  if IsWorker then
    if DirExists(ExpandConstant('{commonappdata}') + '\Kiosco\logs') then
      FileCopy(ExpandConstant('{log}'), ExpandConstant('{commonappdata}') + '\Kiosco\logs\instalador-' + ExpandConstant('{param:RUNID|manual}') + '.log', False);
end;

// ---------------------------------------------------------------- desinstalar
var
  UnDeleteData, UnDeleteCopies: Boolean;

function InitializeUninstall: Boolean;
var
  F: TSetupForm;
  T: TNewStaticText;
  C1, C2: TNewCheckBox;
  Ok, Cancel: TNewButton;
  Lista: String;
begin
  Result := True;
  UnDeleteData := False;
  UnDeleteCopies := False;
  if UninstallSilent then Exit;
  F := CreateCustomForm(ScaleX(440), ScaleY(230), False, True);
  try
    F.Caption := 'Desinstalar Kiosco';
    T := TNewStaticText.Create(F);
    T.Parent := F;
    T.WordWrap := True;
    T.SetBounds(ScaleX(16), ScaleY(14), ScaleX(408), ScaleY(70));
    T.Caption := 'Vamos a sacar Kiosco de esta PC. Por defecto tus datos y tus copias de seguridad se conservan, así podés volver a instalar sin perder nada.';
    C1 := TNewCheckBox.Create(F);
    C1.Parent := F;
    C1.Caption := 'Borrar también los datos del kiosco';
    C1.SetBounds(ScaleX(16), ScaleY(96), ScaleX(408), ScaleY(20));
    C2 := TNewCheckBox.Create(F);
    C2.Parent := F;
    C2.Caption := 'Borrar también las copias de seguridad';
    C2.SetBounds(ScaleX(16), ScaleY(124), ScaleX(408), ScaleY(20));
    Ok := TNewButton.Create(F);
    Ok.Parent := F;
    Ok.Caption := 'Desinstalar';
    Ok.ModalResult := mrOk;
    Ok.Default := True;
    Ok.SetBounds(ScaleX(236), ScaleY(184), ScaleX(94), ScaleY(26));
    Cancel := TNewButton.Create(F);
    Cancel.Parent := F;
    Cancel.Caption := 'Cancelar';
    Cancel.ModalResult := mrCancel;
    Cancel.Cancel := True;
    Cancel.SetBounds(ScaleX(338), ScaleY(184), ScaleX(86), ScaleY(26));
    if F.ShowModal <> mrOk then
    begin
      Result := False;
      Exit;
    end;
    UnDeleteData := C1.Checked;
    UnDeleteCopies := C2.Checked;
  finally
    F.Free;
  end;
  if UnDeleteData or UnDeleteCopies then
  begin
    Lista := '';
    if UnDeleteData then Lista := Lista + #13#10 + '  - los datos del kiosco (productos, ventas, usuarios)';
    if UnDeleteCopies then Lista := Lista + #13#10 + '  - las copias de seguridad de C:\KioscoCopias';
    if MsgBox('Se va a borrar para siempre:' + Lista + #13#10#13#10 + 'Esto no se puede deshacer. ¿Seguro?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
      Result := False;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Rc: Integer;
  Args, Msg: String;
begin
  if CurUninstallStep = usUninstall then
  begin
    Args := '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}') + '\scripts\desinstalar.ps1" -InstallDir "' + ExpandConstant('{app}') + '"';
    if UnDeleteData then Args := Args + ' -BorrarDatos';
    if UnDeleteCopies then Args := Args + ' -BorrarCopias';
    UninstallProgressForm.StatusLabel.Caption := 'Deteniendo Kiosco…';
    Exec(ExpandConstant('{sys}') + '\WindowsPowerShell\v1.0\powershell.exe', Args, '', SW_HIDE, ewWaitUntilTerminated, Rc);
  end
  else if (CurUninstallStep = usDone) and (not UninstallSilent) then
  begin
    Msg := 'Kiosco se desinstaló.';
    if not UnDeleteData then Msg := Msg + #13#10#13#10 + 'Tus datos quedaron en C:\ProgramData\Kiosco.';
    if not UnDeleteCopies then Msg := Msg + #13#10 + 'Tus copias de seguridad quedaron en C:\KioscoCopias.';
    if (not UnDeleteData) or (not UnDeleteCopies) then Msg := Msg + #13#10#13#10 + 'Si volvés a instalar Kiosco, los va a usar.';
    MsgBox(Msg, mbInformation, MB_OK);
  end;
end;
