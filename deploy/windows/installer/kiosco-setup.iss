; Instalador del kiosco: envoltorio fino de Inno Setup (ADR 009 secciones 4, 5.1 y 9). SIN lógica de instalación.
;
; Qué hace:
;   1. Pide permisos de administrador (PrivilegesRequired=admin) y corre como 64 bits.
;   2. Extrae el payload (el motor en PowerShell, los scripts de deploy\windows, artifacts.json, payload-hashes.json,
;      app-tree-hashes.json y build-info.json) a {tmp}\payload, la carpeta temporal DEL ADMINISTRADOR.
;   3. Antes de lanzar nada, comprueba el SHA-256 de Start-KioscoSetup.ps1 y de payload-hashes.json contra los valores que
;      quedaron COMPILADOS en este .exe (así la lista de hashes de M4 no se puede cambiar en {tmp} sin que el .exe lo note).
;   4. Lanza  powershell.exe -NoProfile -ExecutionPolicy Bypass -File <payload>\Start-KioscoSetup.ps1 -SourceDir <carpeta del .exe>
;      y espera. -NoProfile evita el perfil del administrador; -ExecutionPolicy Bypass vale solo para ese proceso.
;      El motor hace el resto: entorno seguro, copia verificada a C:\kiosco\installer\run\ (M4) y los pasos.
;   5. Si el motor termina con un código distinto de 0, el .exe termina con error (no dice "listo").
;
; Sin desinstalador (P-13) y sin firma de código (P-1). Inno Setup 6.4 o más nuevo (corrige la DLL plantada).
; Contrato completo con el motor: deploy\windows\installer\PACKAGING.md.
;
; Se compila con Build-Installer.ps1, que pasa estas definiciones (/D...):
;   AppVersion, PayloadDir, OutputDir, OutputBaseName, StartScriptSha256, PayloadHashesSha256, Flavor (delivery o test)

#ifndef AppVersion
  #error Falta /DAppVersion=<versión>
#endif
#ifndef PayloadDir
  #error Falta /DPayloadDir=<carpeta del payload>
#endif
#ifndef OutputDir
  #error Falta /DOutputDir=<carpeta de salida>
#endif
#ifndef OutputBaseName
  #error Falta /DOutputBaseName=<nombre del .exe sin extensión>
#endif
#ifndef StartScriptSha256
  #error Falta /DStartScriptSha256=<SHA-256 de Start-KioscoSetup.ps1>
#endif
#ifndef PayloadHashesSha256
  #error Falta /DPayloadHashesSha256=<SHA-256 de payload-hashes.json>
#endif
#ifndef Flavor
  #define Flavor "delivery"
#endif

[Setup]
; AppId fijo: identifica este instalador (no se registra en "Programas y características": no hay desinstalador).
AppId={{6C1F0B52-8D3A-4E77-A5C9-2B94F7D10E36}
AppName=Instalador del kiosco
AppVersion={#AppVersion}
AppVerName=Instalador del kiosco {#AppVersion}
VersionInfoDescription=Instalador del sistema de gestión del kiosco
CreateAppDir=no
Uninstallable=no
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no
LanguageDetectionMethod=none
; Sin registro automático de Inno en %TEMP%: el motor lleva su propio registro (ADR 009 5.4). Para la prueba de CI se usa /LOG=.
SetupLogging=no

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Messages]
es.WelcomeLabel2=Este asistente va a abrir una ventana de consola y te va a guiar, paso a paso, para instalar el sistema del kiosco en esta PC.%n%nAntes de seguir, comprobá que el SHA-256 de este archivo es el mismo que te mandaron por otro canal (ver la guía "Antes de correr el instalador").%n%nPodés cortar y volver a correrlo: sigue desde donde quedó.

[Files]
; El payload completo va a la carpeta temporal del administrador. Nada se copia a C:\kiosco desde acá: eso lo hace el motor,
; después de cerrar los permisos de la carpeta y de verificar cada archivo (ADR 009 5.1.1).
Source: "{#PayloadDir}\*"; DestDir: "{tmp}\payload"; Flags: recursesubdirs createallsubdirs ignoreversion deleteafterinstall

[Code]
const
  // Valores calculados en CI al armar el payload; quedan dentro del .exe (cubiertos por el SHA-256 publicado del .exe).
  ExpectedStartSha256 = '{#StartScriptSha256}';
  ExpectedPayloadHashesSha256 = '{#PayloadHashesSha256}';
  BuildFlavor = '{#Flavor}';

function PayloadRoot: String;
begin
  Result := ExpandConstant('{tmp}\payload');
end;

// Un valor que va entre comillas en la línea de comandos no puede llevar comillas ni terminar en barra invertida.
function IsSafeArgument(const Value: String): Boolean;
begin
  Result := (Pos('"', Value) = 0) and ((Value = '') or (Value[Length(Value)] <> '\'));
end;

procedure FailInstall(const Message: String);
begin
  Log(Message);
  // Con /VERYSILENT no se ve el mensaje, pero la excepción hace que Setup termine con un código distinto de 0.
  RaiseException(Message);
end;

procedure CheckPayloadFile(const FileName, ExpectedSha256, Description: String);
var
  Actual: String;
begin
  if not FileExists(FileName) then
    FailInstall('Falta ' + Description + ' en el paquete del instalador.');
  Actual := GetSHA256OfFile(FileName);
  if CompareText(Actual, ExpectedSha256) <> 0 then
    FailInstall(Description + ' no es el esperado. No se instala.');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
  PowerShell, Params, AnswerFile: String;
begin
  if CurStep <> ssPostInstall then
    Exit;

  // Los dos archivos de los que depende todo lo demás: el punto de entrada y la lista de hashes del payload.
  CheckPayloadFile(PayloadRoot + '\Start-KioscoSetup.ps1', ExpectedStartSha256, 'Start-KioscoSetup.ps1');
  CheckPayloadFile(PayloadRoot + '\payload-hashes.json', ExpectedPayloadHashesSha256, 'payload-hashes.json');

  PowerShell := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  // {src}\. evita que una unidad raíz (E:\) termine en barra invertida antes de la comilla de cierre.
  Params := '-NoProfile -ExecutionPolicy Bypass -File "' + PayloadRoot + '\Start-KioscoSetup.ps1"' +
    ' -SourceDir "' + ExpandConstant('{src}') + '\."' +
    ' -PayloadHashesSha256 ' + ExpectedPayloadHashesSha256;

  // Archivo de respuestas de PRUEBA (ADR 009 12.2): el .exe lo REENVÍA siempre que se lo pasen (/AnswerFile=ruta) y el motor
  // de entrega lo RECHAZA (código 20). Así el workflow de release comprueba el punto B5. Este .exe no decide nada por su cuenta.
  AnswerFile := ExpandConstant('{param:AnswerFile|}');
  if AnswerFile <> '' then
  begin
    if not IsSafeArgument(AnswerFile) then
      FailInstall('El valor de /AnswerFile no es válido.');
    Params := Params + ' -AnswerFile "' + AnswerFile + '"';
  end;

  Log('Lanzando el motor (flavor ' + BuildFlavor + ').');
  // Carpeta de trabajo: System32 (nunca la carpeta del .exe: ahí podría haber archivos plantados).
  if not Exec(PowerShell, Params, ExpandConstant('{sys}'), SW_SHOW, ewWaitUntilTerminated, ResultCode) then
    FailInstall('No se pudo abrir Windows PowerShell: ' + SysErrorMessage(ResultCode));

  // Esta línea la busca el workflow de release en el registro de la prueba B5 (/LOG=...).
  Log('Codigo de salida del motor: ' + IntToStr(ResultCode));
  if ResultCode <> 0 then
    FailInstall('El asistente terminó con el código ' + IntToStr(ResultCode) + '. Revisá el registro en C:\kiosco\installer\logs.');
end;
