// Análisis estático de deploy/windows/tailscale-setup.ps1 (no hay PowerShell en CI: la prueba real es la del ADR 009, sección 12).
// Comprueba que el script aplica y valida exactamente lo que pide el contrato y que no hace nada de más.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const path = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../deploy/windows/tailscale-setup.ps1',
);
const script = readFileSync(path, 'utf8');
/** Sin comentarios de bloque ni de línea: lo que de verdad se ejecuta. */
const code = script.replace(/<#[\s\S]*?#>/, '').replace(/^\s*#.*$/gm, '');

describe('tailscale-setup.ps1', () => {
  it('sigue el estilo de los otros scripts: StrictMode, errores que cortan y chequeo de administrador', () => {
    expect(code).toMatch(/\$ErrorActionPreference = 'Stop'/);
    expect(code).toMatch(/Set-StrictMode -Version Latest/);
    expect(code).toMatch(/Hay que correr este script como Administrador\./);
    expect(code).toMatch(/WindowsBuiltInRole\]::Administrator/);
  });

  it('aplica tailscale set con todas las banderas pedidas', () => {
    for (const flag of [
      '--unattended=true',
      '--accept-routes=false',
      '--ssh=false',
      '--advertise-exit-node=false',
      '--advertise-routes=',
      '--advertise-connector=false',
      '--relay-server-port=',
      '--report-posture=false',
      '--auto-update=true',
      '--remote-config=false',
      '--exit-node=',
      '--shields-up=false',
      '--webclient=false',
    ]) {
      expect(code, flag).toContain(`'${flag}'`);
    }
  });

  it('no aplica --accept-dns=false (solo si la prueba del ADR 009, sección 12, lo aprueba)', () => {
    expect(code).not.toContain('accept-dns');
    expect(script).toMatch(/accept-dns=false/); // queda el comentario que explica por qué
  });

  it('usa solo el tailscale.exe de Program Files y exige la firma de Tailscale Inc.', () => {
    expect(code).toMatch(/\$\{env:ProgramFiles\}/);
    expect(code).not.toMatch(/Get-Command/);
    expect(code).toContain('Get-AuthenticodeSignature');
    expect(code).toMatch(/Status -ne 'Valid'/);
    expect(code).toContain('*Tailscale Inc.*');
  });

  it('falla cerrado: se niega con algo publicado distinto y apaga serve si la validación falla', () => {
    expect(code).toMatch(/tailscale serve reset/);
    expect(code).toContain('serve --https=443 off');
    expect(code).toMatch(/& \$script:Tailscale serve reset/);
    expect(code).toMatch(/\$serveTouched/);
    expect(code).toMatch(/\$serveTouched = -not \$beforeEmpty/);
    expect(code).toMatch(/\$ok = \$true\r?\n\} finally \{/);
    expect(code).toMatch(/if \(-not \$ok -and \$serveTouched\)/);
    expect(code).toMatch(
      /serve --https=443 off[\s\S]*\$LASTEXITCODE -ne 0[\s\S]*No se pudo apagar serve/,
    );
    expect(code).not.toMatch(/\} catch \{\s*if \(\$serveTouched\)/);
  });

  it('se niega (no solo avisa) si falta el .env, REMOTE_ENABLED no es true o REMOTE_HOST no coincide', () => {
    expect(code).not.toMatch(/Write-Warning/);
    expect(code).toMatch(/if \(-not \(Test-Path -LiteralPath \$envPath\)\) \{\s*throw/);
    expect(code).toMatch(/REMOTE_ENABLED'\] -ne 'true'\) \{\s*throw/);
    expect(code).toMatch(/\$configuredHost -ne \$dnsName\) \{\s*throw/);
  });

  it('valida lo estricto: AutoUpdate, RemoteConfig, PostureChecking y AppConnector con -ne', () => {
    for (const field of ['RemoteConfig', 'PostureChecking', 'Advertise', 'Apply', 'Check']) {
      expect(code, field).toMatch(new RegExp(`'${field}'\\) -ne \\$(true|false)`));
    }
    expect(code).not.toContain("'CorpDNS'");
  });

  it('configura serve solo en el 443 hacia el loopback, y nunca usa funnel ni tcp', () => {
    expect(code).toMatch(/'serve', '--bg', '--yes', '--https=443', \$proxy/);
    expect(code).toContain('$proxy = "http://127.0.0.1:$port"');
    expect(code).not.toMatch(/'funnel'/);
    expect(code).not.toMatch(/'--(tcp|tls-terminated-tcp|set-path)[='"]/);
    expect(code).not.toMatch(/localhost|0\.0\.0\.0/);
  });

  it('valida lo que quedó (serve status --json y debug prefs) y falla si no coincide', () => {
    expect(code).toMatch(/'serve', 'status', '--json'/);
    expect(code).toMatch(/'debug', 'prefs'/);
    for (const field of [
      'RunSSH',
      'RouteAll',
      'ForceDaemon',
      'AdvertiseRoutes',
      'ExitNodeID',
      'RunWebClient',
      'RelayServerPort',
      'ShieldsUp',
      'AllowFunnel',
      'TerminateTLS',
      'TCPForward',
    ]) {
      expect(code, field).toContain(`'${field}'`);
    }
    expect(code).toMatch(/throw 'La configuración de Tailscale NO quedó como corresponde/);
  });

  it('del .env solo lee REMOTE_* y nunca imprime líneas del archivo', () => {
    expect(code).toMatch(/REMOTE_\(\?:ENABLED\|HOST\|PORT\|BIND\)/);
    // Get-Content solo aparece en la función que filtra por REMOTE_*.
    expect(code.match(/Get-Content/g)).toHaveLength(1);
    expect(code).not.toMatch(/Write-Host\s+\$line|Write-Host\s+\(Get-Content|Select-String/);
    for (const secret of ['JWT_SECRET', 'DATABASE_URL', 'PASSWORD', 'BACKUP_']) {
      expect(code).not.toContain(secret);
    }
  });

  it('no toca el firewall ni el servicio', () => {
    expect(code).not.toMatch(/NetFirewall|netsh|Restart-Service|Stop-Service|sc\.exe/);
  });

  it('está guardado con BOM y fin de línea CRLF como los demás .ps1', () => {
    const raw = readFileSync(path);
    expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    // El .gitattributes fuerza CRLF al clonar; en el árbol de trabajo debe haber CRLF (o ningún LF suelto).
    expect(raw.toString('utf8')).not.toMatch(/[^\r]\n/);
  });
});
