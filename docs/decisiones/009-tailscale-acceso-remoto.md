# ADR 009 — Acceso remoto con Tailscale: reglas del tailnet, `tailscale serve` en Windows y procedimientos

- **Estado:** propuesto (etapa 9, tarea 1; lo revisa `seguridad`).
- **Fecha:** 2026-12-17
- **Etapa:** 9 (Acceso remoto con Tailscale).
- **Origen:** plan etapa 9; `requisitos.md` sección 3 ("Acceso desde afuera"), NF-14, NF-15, NF-16, VEN-15, CAJ-09, PRV-06, PRV-07, USR-03; H-01 y PA-39 (resueltas en el ADR 003); `relevamiento.md` "Etapa 1: decisiones de acceso local/remoto" y "Etapa 2: cierre" (ajuste de stock y hora de corte, solo desde el local).
- **Relacionado:** **ADR 003** (dos puertas, cookies, CSRF, `Host`: este ADR **no lo reemplaza**, lo completa con la instalación real), **ADR 006** (PC Windows, servicio WinSW con `NT SERVICE\kiosco-api`, firewall `deploy/windows/firewall.ps1`, el usuario diario de Windows **no** es administrador y lo comparten los empleados). Contrato para backend y frontend: **`docs/api/acceso-remoto.md`**.

## Por qué un ADR nuevo y no una edición del 003

El ADR 003 decide **cómo distingue la API un pedido de afuera** (la puerta) y cómo se protege la sesión; está aceptado e implementado desde la etapa 1 y sigue valiendo tal cual. Lo de esta etapa es otra cosa: **cómo se configura Tailscale** (cuenta, política del tailnet, la PC con Windows, los celulares) y **qué se hace cuando algo pasa** (celular perdido, sin internet). Si se mezclaba todo en el 003, el documento que explica el diseño quedaba tapado por pasos de instalación. Es la misma separación que ya hay entre el ADR 001 (diseño) y el ADR 006 (instalación). En el 003 solo se corrigen los puntos que la verificación de esta etapa cerró (`Host` y `X-Forwarded-For` de `tailscale serve`) y la tabla por puerta, y su punto 12 pasa a apuntar acá.

## Contexto

- La API ya escucha en dos puertas (ADR 003): la **local** (`0.0.0.0:3000`, HTTP, solo IP dentro de `LOCAL_CIDRS`) y la **remota** (`127.0.0.1:3001`, solo loopback, prendida con `REMOTE_ENABLED=true`). Todo lo que entra por la remota es remoto. Hoy la remota está apagada.
- Cada ruta ya declara `access: 'any' | 'local'` y el servicio bloquea lo parcial (pago o devolución con efectivo de la caja, hora de corte, subir de rol o reactivar). La revisión de esta etapa contrastó las **90 rutas** contra los requisitos: **ninguna está mal restringida** (detalle en `docs/api/acceso-remoto.md` sección 4).
- La PC del kiosco es Windows; los empleados usan **la misma sesión de Windows** (usuario diario sin permisos de administrador; ADR 006 3.3). La contraseña del administrador de Windows no la sabe ningún empleado.
- La PC se apaga al cerrar el kiosco: sin PC prendida no hay acceso remoto (PA-36).

### Decisión del dueño (2026-11-18, `plan.md` 5)

| Tema | Decisión |
|---|---|
| Titular de la cuenta de Tailscale | **El dueño del kiosco** (no el desarrollador). |
| Dispositivos autorizados | **El celular del dueño y el celular del encargado**, más **la PC del kiosco**. Ningún otro. |

Queda **pendiente** con qué usuario de Tailscale entra el celular del encargado y qué plan de Tailscale se usa (**H-89 y H-90**, al final): la política de la sección 3 tiene las dos variantes.

## Decisión (resumen)

1. **Un tailnet solo para el kiosco**, a nombre del dueño, con verificación en dos pasos en su cuenta (Google, Microsoft o Apple), **aprobación manual** de dispositivos y de usuarios nuevos, MagicDNS y certificados HTTPS prendidos.
2. **Política del tailnet cerrada:** los celulares autorizados llegan **solo** a la PC (`tag:kiosco`) y **solo** al puerto `tcp:443`; la PC no puede iniciar conexiones a nadie; sin Tailscale SSH, sin Funnel, sin exit nodes, sin subnet routers y sin auto-aprobaciones. Se pega tal cual (sección 3).
3. **La PC** con la etiqueta `tag:kiosco` (sin vencimiento de clave), nombre neutro, **modo desatendido** con el **administrador de Windows** como dueño de la configuración (los empleados no pueden tocarla), `--accept-routes=false` y **`tailscale serve --bg --https=443 http://127.0.0.1:3001`**. Nunca `tailscale funnel`.
4. **Celulares** con vencimiento de clave de **180 días** (lo que trae Tailscale), aprobados a mano.
5. **Nada cambia en la lógica de la API.** Tres agregados chicos (sección 7 y contrato): rechazar todo pedido que llegue por **Funnel** (encabezado `Tailscale-Funnel-Request`), informar la puerta en `GET /api/health` (para la pantalla de login) y guardar el usuario de Tailscale también en los `ACCESS_DENIED` de la remota.
6. Procedimiento escrito para **celular perdido** (sección 9) y comportamiento **sin internet** (sección 10). No hace falta un botón nuevo de "cerrar todas las sesiones".

## 1. Cómo viaja un pedido de afuera

```mermaid
flowchart LR
  subgraph AF["Afuera"]
    C["Celular del dueño o del encargado<br/>app de Tailscale"]
  end
  subgraph PC["PC del kiosco (Windows)"]
    TS["tailscaled<br/>tailscale serve :443<br/>certificado *.ts.net"]
    R["API puerta remota<br/>127.0.0.1:3001"]
    L["API puerta local<br/>0.0.0.0:3000"]
    DB[("PostgreSQL<br/>solo localhost")]
  end
  subgraph LO["Local"]
    M["Mostrador y tablets<br/>WiFi del local"]
  end
  C -- "HTTPS por el túnel de Tailscale<br/>(solo tcp:443, política del tailnet)" --> TS
  TS -- "HTTP por loopback<br/>+ X-Forwarded-For y Tailscale-User-*" --> R
  M -- "HTTP, IP en LOCAL_CIDRS" --> L
  R --> DB
  L --> DB
```

- El celular habla HTTPS con `tailscaled` en la PC; `tailscale serve` termina el TLS con el certificado de `*.ts.net` y reenvía por loopback a `127.0.0.1:3001`. El tramo sin cifrar **no sale de la PC**.
- La puerta local no se toca: el mostrador y las tablets siguen igual y **no dependen de Tailscale** (NF-17).

### Qué agrega `tailscale serve` a cada pedido (verificado en el código de Tailscale)

Fuente: `ipn/ipnlocal/serve.go` del repositorio oficial `tailscale/tailscale`, rama `main`, leído el 2026-12-17 (funciones `addProxyForwardedHeaders` y `addTailscaleIdentityHeaders`), y la guía de Serve (https://tailscale.com/kb/1312/serve). **A confirmar en la prueba real** con la versión que se instale (sección 12).

| Encabezado | Qué pone `tailscale serve` | Qué hace la API |
|---|---|---|
| `Host` | **El mismo que mandó el navegador** (`r.Out.Host = r.In.Host`): `<maquina>.<tailnet>.ts.net`. | Tiene que ser igual a `REMOTE_HOST`; si no, `403 HOST_NOT_ALLOWED` (ADR 003 punto 5). **Cierra el pendiente del ADR 003:** no hace falta ajustar nada. |
| `X-Forwarded-For` | Lo **reemplaza** (no lo agrega) por la IP de Tailscale del celular (`100.x.y.z` o `fd7a:115c:a1e0:…`). | Solo **auditoría**: se toma el último valor (ADR 003 punto 8). Nunca decide nada. |
| `X-Forwarded-Proto`, `X-Forwarded-Host` | `https` y el `Host` original. | **Se ignoran** (la puerta ya dice que es HTTPS). |
| `Tailscale-User-Login`, `Tailscale-User-Name`, `Tailscale-User-Profile-Pic` | **Borra** cualquier copia que mande el cliente (también variantes con `_`) y los completa con el usuario de Tailscale del celular. **No los pone** si el celular tuviera una etiqueta (los celulares no llevan etiqueta). Si el nombre tiene acentos, va codificado (RFC 2047). | Solo `Tailscale-User-Login`, solo para **auditoría** (`details.tailscaleUser`). Nunca decide nada. |
| `Tailscale-Funnel-Request: ?1` | Solo si el pedido entró por **Funnel** (desde internet). | **Nuevo:** si aparece, `403 NETWORK_NOT_ALLOWED` (sección 7). |
| `Tailscale-App-Capabilities` | Solo si se usa `--accept-app-caps` (no se usa). | Se ignora. |

**Regla (sigue la del ADR 003):** `trust proxy` apagado siempre. Un encabezado puede servir para **anotar** (auditoría) o para **rechazar**, **nunca para dar permisos**. Lo que decide si un pedido es remoto es la puerta.

## 2. La cuenta de Tailscale (tailnet)

| Punto | Decisión | Por qué |
|---|---|---|
| Titular | El dueño, con **su** cuenta de Google, Microsoft o Apple, **con verificación en dos pasos**. | Decisión del dueño. Quien controla esa cuenta controla el tailnet. |
| Tailnet | **Uno nuevo, solo para el kiosco.** Si el dueño ya usa Tailscale para otra cosa, se habla antes (la política de abajo corta todo lo que no sea el kiosco). | Una política simple y sin excepciones. |
| Administradores | Solo el dueño. El desarrollador **no** tiene usuario: el día de la instalación el dueño entra a la consola y el desarrollador lo guía. Si hiciera falta, se lo invita como administrador y se lo borra **ese mismo día** (ADR 003 punto 12). | Menos personas con poder sobre el acceso. |
| Aprobación de dispositivos | **Prendida** (consola: *Settings → Device management → Device approval*). | Un dispositivo nuevo, aunque sea de un usuario válido, no entra hasta que el dueño lo aprueba. |
| Aprobación de usuarios | **Prendida** (*Settings → User management*). | Nadie se suma al tailnet sin que el dueño lo acepte. |
| Vencimiento de claves | **180 días** para los celulares (lo que trae Tailscale de fábrica; se puede bajar de 1 a 180). La PC, con etiqueta, **sin** vencimiento. | Cada 180 días el celular pide volver a entrar a Tailscale: si un celular quedó olvidado, se cae solo. La PC no puede quedar afuera sola (cortaría el acceso remoto sin aviso). Fuentes: https://tailscale.com/kb/1028/key-expiry y https://tailscale.com/blog/tagged-key-expiry. |
| MagicDNS y HTTPS | **Prendidos** (*DNS → Enable HTTPS*). | `tailscale serve` necesita el certificado de `*.ts.net`. |
| Nombre de la PC | **Neutro** (por ejemplo `srv-01`); el nombre del tailnet, el que asigna Tailscale (`tailXXXX.ts.net`). **Nunca** el nombre del negocio. | Los nombres de los certificados HTTPS quedan en registros **públicos** (Certificate Transparency). |
| Tailnet Lock | **No** se usa. | Agrega firma de cada dispositivo con claves que hay que guardar; con dos celulares y aprobación manual no compensa. |

## 3. Política del tailnet (lista para pegar)

Se reemplaza **todo** el contenido por defecto del archivo de política (consola: *Access controls*). El contenido por defecto permite todo entre todos (`*`), incluye reglas de Tailscale SSH y, según la cuenta, el atributo `funnel` para todos los miembros: **nada de eso tiene que quedar**.

Variante **H-89 a)** (cada uno con su usuario de Tailscale; los correos son de ejemplo, se cambian por los reales al instalar):

```jsonc
{
  // Política del tailnet del kiosco (ADR 009). Todo lo que no está acá, está prohibido.

  // Solo un administrador del tailnet puede ponerle la etiqueta a la PC.
  "tagOwners": {
    "tag:kiosco": ["autogroup:admin"],
  },

  "grants": [
    {
      // Celulares del dueño y del encargado -> solo el HTTPS de `tailscale serve` en la PC.
      "src": ["dueno@example.com", "encargado@example.com"],
      "dst": ["tag:kiosco"],
      "ip":  ["tcp:443"],
    },
    // No hay ninguna regla con "src": ["tag:kiosco"]: la PC no puede iniciar conexiones a nadie.
    // No hay "autogroup:internet": nadie usa un exit node.
  ],

  // Sin Tailscale SSH.
  "ssh": [],

  // Sin atributos de nodo: en particular, SIN "funnel" (nadie puede publicar nada en internet).
  "nodeAttrs": [],

  // Sin "autoApprovers": ninguna ruta ni exit node se aprueba sola.

  // Pruebas: Tailscale no deja guardar la política si alguna falla.
  "tests": [
    {
      "src":    "dueno@example.com",
      "accept": ["tag:kiosco:443"],
      "deny":   ["tag:kiosco:80", "tag:kiosco:3000", "tag:kiosco:3001", "tag:kiosco:5432", "tag:kiosco:5252"],
    },
    {
      "src":    "encargado@example.com",
      "accept": ["tag:kiosco:443"],
      "deny":   ["tag:kiosco:80", "tag:kiosco:3000", "tag:kiosco:3001", "tag:kiosco:5432", "tag:kiosco:5252"],
    },
    {
      // La PC no llega a los celulares.
      "src":  "tag:kiosco",
      "deny": ["dueno@example.com:443", "encargado@example.com:443"],
    },
  ],
}
```

Variante **H-89 b)** (los dos celulares con el usuario del dueño): igual, pero `"src": ["dueno@example.com"]`, sin la segunda prueba y con `"deny": ["dueno@example.com:443"]` en la tercera.

Explicación, regla por regla:
- **`grants` con `tcp:443` a `tag:kiosco`:** lo único permitido. `tailscale serve` atiende en el 443 de la IP de Tailscale de la PC. El 3000 (puerta local), el 3001 (remota, de todos modos solo loopback), el 5432 (PostgreSQL) y el 5252 (interfaz web de Tailscale, apagada) quedan bloqueados **antes** de llegar a Windows. Fuente de la sintaxis: https://tailscale.com/kb/1538/grants-syntax (los grants niegan todo por defecto y `ip` acepta `tcp:443`).
- **Usuarios en `src` y no `autogroup:member`:** si mañana se suma otro usuario al tailnet, no gana acceso por estar adentro.
- **La PC no inicia conexiones:** no hay regla con la PC como origen. Tailscale aplica las reglas **en el equipo de destino**, así que un celular descarta cualquier conexión que la PC intente abrirle; las respuestas a los pedidos del celular sí vuelven.
- **Sin `ssh`:** Tailscale SSH queda apagado para todo el tailnet. En la PC, además, se apaga con `--ssh=false` (sección 4); según la documentación, el servidor de Tailscale SSH ni siquiera corre en Windows (https://tailscale.com/kb/1193/tailscale-ssh; **a confirmar** en la prueba real con `tailscale debug prefs`).
- **Sin `nodeAttrs`:** el atributo `funnel` es el que habilita Funnel (https://tailscale.com/docs/reference/node-attributes-vs-app-capabilities); sin él, `tailscale funnel` se niega a arrancar.
- **Sin `autoApprovers`:** si alguien anuncia la PC como *subnet router* o *exit node*, queda esperando una aprobación que el dueño no va a dar.
- **`tests`:** si en el futuro alguien edita la política y abre de más, Tailscale rechaza el cambio. Formato según https://tailscale.com/kb/1337/policy-syntax. **A confirmar en el editor:** que acepte un usuario como destino en la tercera prueba; si no lo acepta, se borra esa prueba (la regla igual vale porque no hay ningún grant con la PC como origen).

## 4. La PC del kiosco (Windows)

**Todo esto lo hace el administrador de Windows**, nunca el usuario diario. Orden:

1. Con la sesión del **administrador de Windows**: instalar Tailscale desde la página oficial (instalador firmado por Tailscale Inc.; se verifica la firma en *Propiedades → Firmas digitales*).
2. Entrar a Tailscale con la cuenta del dueño (el dueño escribe su contraseña y el segundo paso; nadie más la ve).
3. En la consola: **aprobar** la PC, ponerle el **nombre neutro**, agregarle la etiqueta **`tag:kiosco`** (*Machines → … → Edit ACL tags*) y comprobar que diga **"Expiry disabled"**; si no, *Disable key expiry*.
4. En una consola de PowerShell **del mismo administrador** (los valores que no se nombran quedan como vienen):

   ```powershell
   tailscale set --unattended=true --accept-routes=false --ssh=false --advertise-exit-node=false --advertise-routes= --exit-node= --shields-up=false --webclient=false --auto-update=true
   tailscale serve --bg --yes --https=443 http://127.0.0.1:3001
   tailscale serve status
   ```

   | Opción | Por qué |
   |---|---|
   | `--unattended=true` | Tailscale sigue andando con la PC recién prendida, sin que nadie inicie sesión, y **solo el usuario de Windows que lo prendió** (el administrador) puede cambiar la configuración: el usuario diario ve "en uso por otro usuario". Fuente: https://tailscale.com/kb/1088/run-unattended. |
   | `--accept-routes=false` | En Windows viene **prendido** (`ipn/prefs.go`, `DefaultRouteAll`). Apagado, aunque alguien anunciara la red del WiFi por Tailscale, la PC nunca mandaría por el túnel el tráfico de las tablets. |
   | `--ssh=false`, `--advertise-exit-node=false`, `--advertise-routes=`, `--exit-node=`, `--webclient=false` | Lo prohibido por el ADR 003 punto 12, también del lado de la PC. |
   | `--shields-up=false` | Con "shields up" la PC no acepta conexiones entrantes y `tailscale serve` no recibiría nada. |
   | `--auto-update=true` | Tailscale es lo único de la PC que da a internet: conviene que se actualice solo. Si una actualización lo rompiera, se cae el acceso remoto, **no la venta**. |
   | `serve --bg --https=443 http://127.0.0.1:3001` | HTTPS en el 443 con el certificado de `*.ts.net`, reenviando a la **puerta remota** (nunca a la 3000). `--bg` deja la configuración guardada: sobrevive a reinicios de la PC y de Tailscale hasta que se apague con `tailscale serve --https=443 off` o `tailscale serve reset`. `--yes` evita la pregunta interactiva. Fuentes: https://tailscale.com/kb/1242/tailscale-serve y `cmd/tailscale/cli/serve_v2.go` (rama `main`, 2026-12-17). |

   `tailscale serve status` tiene que mostrar `https://<maquina>.<tailnet>.ts.net` **(tailnet only)** con `proxy http://127.0.0.1:3001`. Si dice "Funnel on" o muestra otro destino, se corre `tailscale serve reset` y se repite.
5. En `C:\kiosco\app\.env`: `REMOTE_ENABLED=true`, `REMOTE_HOST=<maquina>.<tailnet>.ts.net` (en minúsculas, sin `https://` ni punto final; es el `DNSName` de `tailscale status --json` sin el punto), `REMOTE_BIND=127.0.0.1`, `REMOTE_PORT=3001`. Reiniciar el servicio `kiosco-api`.
6. **Firewall de Windows:** **no se agrega ninguna regla.** La única regla de entrada sigue siendo la del 3000 desde la subred del WiFi (`firewall.ps1`, ADR 006 5); la IP de Tailscale (`100.x`) queda afuera de esa regla. `tailscale serve` atiende dentro de `tailscaled`. **A confirmar en la prueba real** que el celular llega sin reglas nuevas.
7. **Script (tarea de `backend`):** los pasos 4 y 5 se juntan en `deploy/windows/tailscale-setup.ps1`, repetible como `firewall.ps1`: corre `tailscale set` y `tailscale serve` como arriba, se niega si `tailscale funnel status` muestra algo publicado, compara el `DNSName` de `tailscale status --json` con `REMOTE_HOST` del `.env` y avisa si no coinciden, y muestra `tailscale serve status`. Se corre como el **mismo** administrador que prendió el modo desatendido.

**Si se cambia el nombre de la PC en la consola**, cambia el nombre `*.ts.net`: hay que actualizar `REMOTE_HOST` y reiniciar el servicio; si no, desde afuera se ve `HOST_NOT_ALLOWED` (el mostrador no se entera).

**Nunca `tailscale funnel`.** Funnel publica el puerto en internet para cualquiera. Tres barreras: la política no da el atributo `funnel`; el script se niega si ve algo publicado; y la API rechaza los pedidos marcados como Funnel (sección 7).

## 5. Los celulares

- Instalar la app oficial de Tailscale (App Store o Google Play), entrar con el usuario que corresponda (H-89) y esperar la **aprobación del dueño** en la consola.
- **No** se les pone etiqueta (perderían la identidad y la auditoría no sabría de quién es el celular).
- Vencimiento de clave: 180 días (sección 2). Cuando vence, la app pide volver a entrar; el manual lo explica.
- Se guarda un acceso directo a `https://<maquina>.<tailnet>.ts.net`. **Dentro del local**, el manual indica usar la dirección del local (`http://<IP de la PC>:3000`): por la dirección `*.ts.net` el sistema lo trata como remoto aunque esté en el mostrador (esperado, ADR 003 punto 9).
- Con Tailscale prendido en el celular, la red del WiFi del local se sigue usando directo (no hay subnet router).

## 6. Cookie, HTTPS y cabeceras en la puerta remota

Sin cambios respecto del ADR 003 punto 4 (ya implementado y con tests):

| | Puerta remota |
|---|---|
| Nombre de la cookie | `__Host-kiosco_sid` (no configurable) |
| `HttpOnly` / `Secure` / `SameSite` / `Path` / `Domain` | Sí / **Sí** / `Strict` / `/` / sin `Domain` (lo exige `__Host-`; la cookie solo vale para `REMOTE_HOST`) |
| Duración | `REMOTE_SESSION_HOURS` = **4 h** fijas desde el login (no se estira); JWT con `ch: 'remote'` y fila en `sessions` de la puerta `REMOTE` |
| HSTS | **Solo en la remota** (helmet, `max-age` de un año); la local no lo manda porque es HTTP |
| CSP | `default-src 'self'`, sin fuentes externas; en la remota queda `upgrade-insecure-requests` |
| `Origin` en pedidos que cambian datos | Exactamente `https://` + `REMOTE_HOST` |

- `SameSite=Strict` no molesta al abrir el sistema desde un enlace de WhatsApp: la primera carga de la página va sin cookie, pero las llamadas a `/api` que hace la pantalla son del mismo sitio y sí la llevan.
- Si alguien configurara mal `tailscale serve` y lo apuntara a la puerta **local** (3000), el `Host` sería `REMOTE_HOST`, que por configuración **no puede** estar en `LOCAL_ALLOWED_HOSTS` (ADR 003 punto 3): todo da `403 HOST_NOT_ALLOWED`. Un error de configuración no puede convertir un pedido de afuera en uno "local". Tiene test (contrato, sección 7).

## 7. Login remoto, empleados y auditoría

- **Empleado desde afuera:** al entrar, `403 LOCAL_ONLY` **solo si la contraseña es correcta** (si no, el `401 INVALID_CREDENTIALS` de siempre); no suma intento fallido y se audita `LOGIN_FAILED` con motivo `REMOTE_ROLE_NOT_ALLOWED`. Con una sesión remota ya abierta de alguien que **pasa a ser empleado**, el próximo pedido da `401 UNAUTHENTICATED` y se borra la cookie (la sesión se valida contra la base en cada pedido). Ya implementado y con tests.
- **Límite de intentos desde afuera:** el mismo del ADR 003 punto 7, contado **por usuario y por puerta** (5 fallos en 15 min → 15 min bloqueado **solo en la remota**; el dueño sigue entrando en el mostrador) y un tope de 120 intentos por minuto para toda la puerta remota. En la remota **no** hay tope por IP (todos llegan desde `127.0.0.1`). No se agrega uno por IP de Tailscale: solo dos celulares aprobados llegan a esa puerta. Valores sin cambios (`.env`).
- **Auditoría:**
  - `channel = REMOTE` en todo lo que entra por la puerta remota.
  - `ipAddress` = la IP de **Tailscale** del celular (último valor de `X-Forwarded-For`, que `tailscale serve` reemplaza), por ejemplo `100.101.102.103`. Es la misma que muestra la consola de Tailscale en *Machines*: sirve para saber **qué celular** fue. La IP pública del celular no llega a la API (la ve la consola de Tailscale).
  - `details.tailscaleUser` = `Tailscale-User-Login` en `LOGIN`, `LOGIN_FAILED`, `LOGIN_LOCKED` (ya implementado) y, **nuevo**, en `ACCESS_DENIED` de la remota (ayuda a ver si alguien intentó vender o abrir la caja desde un celular perdido).
- **Funnel (nuevo):** en la puerta remota, si el pedido trae `Tailscale-Funnel-Request`, se rechaza con `403 NETWORK_NOT_ALLOWED` antes que cualquier otra cosa y se audita `ACCESS_DENIED` con motivo `FUNNEL` (como máximo 1 por minuto). Es un rechazo: no da permisos a nadie y protege si Funnel se prendiera por error.

## 8. Qué ve la pantalla desde afuera

Contrato completo en `docs/api/acceso-remoto.md` sección 6. Resumen:
- La pantalla sabe que está afuera por **`access: 'REMOTE'`** en la sesión (`POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password`; ya existe) y, antes de entrar, por el campo nuevo **`access`** de `GET /api/health`.
- **Oculta** "Vender" (menú e inicio). **Deja a la vista pero apagado, con la nota "Solo desde el local"**: abrir y cerrar caja, ingresos y salidas, anular ventas, pagar o recibir devoluciones con efectivo de la caja, crear usuarios, resetear contraseñas, subir de rol o reactivar, ajustar stock y la hora de corte. Ver cajas, ventas, reportes, precios, compras, configuración, aumentos, importación y notas de cierre: **igual que adentro**.
- **Aviso fijo** arriba: "Estás entrando desde afuera del local. Desde acá no se puede vender, manejar la caja, ajustar stock, crear usuarios ni resetear contraseñas." En el login: "Acceso desde afuera: solo dueño y encargado".
- La pantalla oculta por comodidad; **el servidor bloquea igual**.

## 9. Celular perdido o robado

**Primero el acceso de red, después las sesiones.**

1. **Sacarlo del tailnet (lo antes posible, desde cualquier navegador):** el dueño entra a la consola de Tailscale (no hace falta estar en el tailnet) → *Machines* → el celular → **Remove**. Desde ese momento ese celular no llega más a la PC, aunque tenga una sesión abierta en el navegador.
2. **Si el perdido es el del dueño** y tenía abierta su cuenta de Google/Microsoft/Apple (la del tailnet): cambiar esa contraseña y cerrar las sesiones de esa cuenta desde otro dispositivo. Con esa cuenta alguien podría entrar a la consola y aprobar dispositivos propios.
3. **Cortar las sesiones del sistema:**
   - **Celular del encargado:** el dueño, **en el local**, le **resetea la contraseña** (USR-03; corta todas sus sesiones y lo obliga a elegir una nueva, H-21). Si el dueño está afuera y quiere cortarlo ya: lo **desactiva** desde afuera (también corta todas sus sesiones) y, en el local, lo reactiva y le resetea la contraseña (reactivar es solo local, H-20).
   - **Celular del dueño:** el dueño entra en la PC del mostrador (o en otro dispositivo autorizado) y usa **"Cambiar mi contraseña"**: corta todas sus otras sesiones. Si no la recuerda: `owner:reset` en la PC (manual 05).
4. **WiFi del local:** si el celular tenía guardada la clave del WiFi del personal, **cambiarla** (es la misma regla que cuando se va un empleado, ADR 003 punto 4): con esa clave alguien cerca del local llega a la pantalla de login de la puerta local.
5. **Revisar la auditoría** (solo el dueño): filtro "puerta remota" y la IP de Tailscale de ese celular, para ver qué se hizo y si hubo intentos rechazados (`ACCESS_DENIED`).
6. **Celular nuevo:** se instala Tailscale, el dueño lo aprueba en la consola y, si cambió el usuario, se actualiza la política.

**¿Hace falta un botón "cerrar todas las sesiones"?** **No.** Sacar el celular del tailnet lo deja sin camino a la puerta remota al instante; resetear, desactivar o cambiar la contraseña ya cortan todas las sesiones de la base; y una sesión remota dura como mucho 4 h. Un botón más no agrega protección y suma pantalla, código y tests.

## 10. Sin internet en el local

- **La venta sigue por la puerta local** (NF-17): el mostrador usa `localhost` y las tablets la IP de la PC; nada de eso pasa por Tailscale ni por internet. La puerta remota sigue escuchando en loopback, pero nadie le llega.
- Desde afuera, el navegador del celular no encuentra la PC (error de conexión del navegador; la pantalla del sistema no llega a cargar). Es el comportamiento esperado de NF-14.
- Cuando vuelve internet, Tailscale se reconecta solo y `tailscale serve` sigue configurado (`--bg`). No hay que hacer nada en la PC.
- Si la PC arranca sin internet, la API arranca igual (la puerta remota no depende de Tailscale; solo escucha en loopback).
- El certificado de `*.ts.net` lo renueva Tailscale solo; necesita internet. Con cortes cortos no pasa nada (los certificados duran meses). **A confirmar** en la prueba real que se renueva sin intervención.

## 11. Capas de defensa (si una falla, qué frena)

| Si falla… | Qué sigue frenando |
|---|---|
| La política del tailnet queda abierta (`*`) por error | Firewall de Windows: el 3000 solo desde la subred del WiFi. La API: una IP `100.x` en la puerta local da `403 NETWORK_NOT_ALLOWED` (`LOCAL_CIDRS` no puede incluir la red de Tailscale). PostgreSQL solo en `localhost`. Y lo que entra por el 443 sigue siendo remoto. |
| `tailscale serve` apuntado a la puerta local | `403 HOST_NOT_ALLOWED` (sección 6). |
| Alguien prende Funnel | La política no lo permite; el script se niega; la API rechaza `Tailscale-Funnel-Request`; y de todos modos hace falta usuario y contraseña. |
| Un empleado toca Tailscale en la PC | No puede: el modo desatendido es del administrador de Windows. Como mucho lo desconecta (se corta el acceso remoto, no la venta). |
| Celular robado con sesión abierta | Sacarlo del tailnet; sesión de 4 h; reset o desactivación cortan todo (sección 9). |
| Alguien adivina contraseñas desde afuera | Solo llegan dos celulares aprobados; 5 intentos por usuario y bloqueo solo en la puerta remota. |

## 12. Verificación en la PC real (o máquina virtual Windows)

Se suma a la lista del ADR 006 sección 10. La hace el Orquestador con `qa` y la revisa `seguridad`.

| Qué | Cómo | Esperado |
|---|---|---|
| `Host` y encabezados reales | Con el servicio en modo debug de logs, entrar desde el celular | `Host` = `REMOTE_HOST`; `X-Forwarded-For` = IP `100.x` del celular; `Tailscale-User-Login` presente; en la auditoría del login, esa IP y `tailscaleUser`. |
| Persistencia | Reiniciar la PC **sin iniciar sesión** en Windows | Desde el celular con datos móviles, la pantalla de login carga por `https://…ts.net`. `tailscale serve status` igual que antes. |
| Modo desatendido | Con el usuario diario: abrir Tailscale y correr `tailscale serve reset` | No puede ("en uso por otro usuario" o acceso denegado). |
| Puertos | Desde el celular: `http://<IP 100.x de la PC>:3000`, `:3001`, `:5432`, `http://…ts.net` (puerto 80) | Ninguno responde (bloqueados por la política). |
| Sin Funnel | `tailscale funnel status`; intentar `tailscale funnel 3001` | Nada publicado; el segundo comando se niega (falta el atributo `funnel`). |
| Sin SSH | `tailscale debug prefs` | `RunSSH: false`. |
| Política | Guardar la política con las pruebas | Se guarda; cambiar `tcp:443` por `*` hace fallar las pruebas y no deja guardar. |
| Celular sin aprobar | Entrar con un tercer celular | Queda "esperando aprobación" y no llega a la PC. |
| Empleado desde afuera | Usuario empleado con su contraseña | "Tu usuario solo puede entrar desde el local". |
| Restricciones | Como encargado desde afuera: abrir caja, vender, ajustar stock | Rechazado con el aviso; un reporte y cambiar un precio funcionan. |
| Subidas | Desde afuera: foto de factura de unos 9 MB y una importación | Funcionan (`tailscale serve` no corta cuerpos grandes). |
| Sin internet | Desconectar el router de internet | El mostrador vende; desde afuera no carga; al volver internet, desde afuera vuelve a cargar sin tocar nada. |
| Celular perdido | Seguir la sección 9 con un celular de prueba | Al sacarlo del tailnet deja de cargar al instante; después del reset, su sesión local (si tenía) da `401`. |

## 13. Datos que hay que pedirle al cliente (para el Orquestador)

| # | Dato | Para qué |
|---|---|---|
| 1 | Cuenta (Google, Microsoft o Apple) con la que el dueño va a ser titular del tailnet, **con verificación en dos pasos**, y si ya usa Tailscale para otra cosa. | Sección 2. |
| 2 | Respuesta a **H-89** y, si es a), la cuenta del encargado (también con dos pasos). | Política, sección 3. |
| 3 | Respuesta a **H-90** (plan) y, si es pago, quién paga y con qué tarjeta. | Sección 2. |
| 4 | Modelo y sistema de los dos celulares (iOS o Android, versión). | Instalar la app. |
| 5 | Que el dueño esté presente el día de la instalación de Tailscale. | Entra él con su cuenta (sección 4, paso 2). |

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Tailscale **Funnel** | Publica el sistema en internet para cualquiera (ADR 003 punto 12). |
| Abrir un puerto en el router o Cloudflare Tunnel | NF-14 pide no abrir puertos; Cloudflare Tunnel también expone a internet y agrega otra cuenta. PA-01 eligió Tailscale. |
| La PC como *subnet router* (llegar a la puerta local por la red del WiFi) | La API vería IP del WiFi o de la PC y trataría a un celular de afuera como **local** (rompe H-01). |
| Que `tailscale serve` apunte a la puerta local | Mismo problema; además lo frena el control de `Host`. |
| La PC sin etiqueta (como dispositivo del dueño) | Su clave vencería a los 180 días y el acceso remoto se cortaría sin aviso; y la política tendría que hablar de "todos los equipos del dueño". |
| Etiquetar también los celulares | Se pierde `Tailscale-User-Login` (la auditoría no sabría de quién es cada celular). |
| Exigir `Tailscale-User-Login` en todo pedido remoto | Solo le faltaría a un programa de la propia PC que llame directo al 3001, y por esa puerta tiene **menos** permisos que por la local. No agrega protección y depende de un detalle de Tailscale. |
| Tope de intentos por IP de Tailscale en la puerta remota | Solo dos celulares llegan; el límite por usuario y por puerta alcanza. Se puede agregar después si `seguridad` lo pide (cambio chico). |
| Botón "cerrar todas las sesiones" | Sección 9: no agrega protección. |
| Tailnet Lock | Sección 2. |

## Consecuencias

**A favor**
- El acceso remoto queda limitado por tres lados independientes: la política del tailnet (solo dos celulares, solo el 443), el firewall de Windows y la API (puerta remota con sus bloqueos).
- La venta no depende de Tailscale ni de internet; un problema de Tailscale solo corta el acceso remoto.
- Los empleados no pueden cambiar la configuración de Tailscale en la PC compartida.
- La lógica de la API no cambia: solo tres agregados chicos y un script.

**En contra / cuidados**
- La cuenta del dueño (Google, Microsoft o Apple) pasa a ser la llave del acceso remoto: verificación en dos pasos obligatoria.
- Un paso más al instalar y al cambiar de celular (aprobar en la consola).
- Varias cosas solo se pueden confirmar con Tailscale real (sección 12).
- Costo del plan de Tailscale (H-90).

## Preguntas abiertas (para el dueño)

> Detalle con opciones en `requisitos.md` 7.13. No cambian tablas ni la lógica de la API.

- **H-89:** con qué usuario de Tailscale entra el celular del encargado. Recomendación: **a)** su propio usuario.
- **H-90:** qué plan de Tailscale. Recomendación: **a)** el plan pago más chico; el gratis es solo para uso no comercial según Tailscale.

## Fuentes

`tailscale.com` no se pudo abrir directamente desde la sesión de trabajo: lo de la documentación sale de los resúmenes del buscador de esas páginas, y lo del código, del repositorio oficial `github.com/tailscale/tailscale` (rama `main`, leído el 2026-12-17). Todo lo marcado "a confirmar" se cierra en la sección 12.

- Serve y encabezados de identidad: https://tailscale.com/kb/1312/serve
- Comando `tailscale serve`: https://tailscale.com/kb/1242/tailscale-serve
- Código de Serve (encabezados, `Host`): `ipn/ipnlocal/serve.go`; banderas del comando: `cmd/tailscale/cli/serve_v2.go`; `tailscale set`: `cmd/tailscale/cli/set.go`; `--accept-routes` en Windows: `ipn/prefs.go`
- Grants: https://tailscale.com/kb/1538/grants-syntax
- Archivo de política y `tests`: https://tailscale.com/kb/1337/policy-syntax
- Atributo `funnel`: https://tailscale.com/docs/reference/node-attributes-vs-app-capabilities
- Vencimiento de claves: https://tailscale.com/kb/1028/key-expiry y https://tailscale.com/blog/tagged-key-expiry
- Modo desatendido en Windows: https://tailscale.com/kb/1088/run-unattended
- Tailscale SSH: https://tailscale.com/kb/1193/tailscale-ssh
- Planes y precios: https://tailscale.com/pricing y https://tailscale.com/blog/pricing-v4
