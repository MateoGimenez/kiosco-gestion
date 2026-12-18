# ADR 009 — Acceso remoto con Tailscale: reglas del tailnet, `tailscale serve` en Windows y procedimientos

- **Estado:** aceptado para desarrollo (etapa 9). Revisado por `seguridad` el 2026-12-18 (hallazgos M1 a M3 y bajos, incorporados en este documento). **El acceso remoto queda apagado en el kiosco** hasta que el dueño elija el plan de Tailscale (H-90 c, sección 14).
- **Fecha:** 2026-12-17; actualizado el 2026-12-18 (decisiones del dueño H-89 y H-90, revisión de `seguridad`).
- **Etapa:** 9 (Acceso remoto con Tailscale).
- **Origen:** plan etapa 9; `requisitos.md` sección 3 ("Acceso desde afuera") y 7.13, NF-14, NF-15, NF-16, VEN-15, CAJ-09, PRV-06, PRV-07, USR-03; H-01 y PA-39 (resueltas en el ADR 003); `relevamiento.md` "Etapa 1: decisiones de acceso local/remoto", "Etapa 2: cierre" (ajuste de stock y hora de corte, solo desde el local) y "Etapa 9".
- **Relacionado:** **ADR 003** (dos puertas, cookies, CSRF, `Host`: este ADR **no lo reemplaza**, lo completa con la instalación real), **ADR 006** (PC Windows, servicio WinSW con `NT SERVICE\kiosco-api`, firewall `deploy/windows/firewall.ps1`, el usuario diario de Windows **no** es administrador y lo comparten los empleados). Contrato para backend y frontend: **`docs/api/acceso-remoto.md`**.

## Por qué un ADR nuevo y no una edición del 003

El ADR 003 decide **cómo distingue la API un pedido de afuera** (la puerta) y cómo se protege la sesión; está aceptado e implementado desde la etapa 1 y sigue valiendo. Lo de esta etapa es otra cosa: **cómo se configura Tailscale** (cuenta, política del tailnet, la PC con Windows, los celulares) y **qué se hace cuando algo pasa** (celular perdido, sin internet). Si se mezclaba todo en el 003, el documento que explica el diseño quedaba tapado por pasos de instalación. Es la misma separación que ya hay entre el ADR 001 (diseño) y el ADR 006 (instalación). En el 003 solo se corrigen los puntos que la verificación de esta etapa cerró (`Host` y `X-Forwarded-For` de `tailscale serve`) y la tabla por puerta, y su punto 12 pasa a apuntar acá.

## Contexto

- La API ya escucha en dos puertas (ADR 003): la **local** (`0.0.0.0:3000`, HTTP, solo IP dentro de `LOCAL_CIDRS`) y la **remota** (`127.0.0.1:3001`, solo loopback, prendida con `REMOTE_ENABLED=true`). Todo lo que entra por la remota es remoto. `REMOTE_ENABLED` vale `false` por defecto (`config.ts`).
- Cada ruta ya declara `access: 'any' | 'local'` y el servicio bloquea lo parcial (pago o devolución con efectivo de la caja, hora de corte, subir de rol o reactivar). La revisión de esta etapa contrastó las **90 rutas** contra los requisitos: **ninguna está mal restringida** (detalle en `docs/api/acceso-remoto.md` sección 4).
- La PC del kiosco es Windows; los empleados usan **la misma sesión de Windows** (usuario diario sin permisos de administrador; ADR 006 3.3). La contraseña del administrador de Windows no la sabe ningún empleado.
- La PC se apaga al cerrar el kiosco: sin PC prendida no hay acceso remoto (PA-36).

### Decisiones del dueño

| Fecha | Tema | Decisión |
|---|---|---|
| 2026-11-18 (`plan.md` 5) | Titular de la cuenta de Tailscale | **El dueño del kiosco** (no el desarrollador). |
| 2026-11-18 | Dispositivos autorizados | **El celular del dueño y el celular del encargado**, más **la PC del kiosco**. Ningún otro. |
| 2026-12-18 | **H-89** Usuario de Tailscale del encargado | **a) Su propia cuenta**, con verificación en dos pasos por **app autenticadora o passkey (no SMS)**, con rol **Miembro** en el tailnet (no Administrador). |
| 2026-12-18 | **H-90** Plan de Tailscale | **c) Postergar:** la etapa se termina y se prueba con tests automáticos, pero **en el kiosco el acceso remoto queda apagado** (`REMOTE_ENABLED=false`, el valor por defecto) hasta que el dueño elija el plan. Sección 14. |

**Nota de `seguridad` para cuando se elija el plan:** las fuentes consultadas se **contradicen** sobre si la **aprobación manual de dispositivos y de usuarios** (sección 2) está disponible en el plan gratuito. Hay que confirmarlo en la página de Tailscale **antes de elegir**: sin esa aprobación, cualquiera que consiga entrar con la cuenta del dueño o del encargado suma un equipo sin que nadie lo apruebe, y la política del tailnet queda como única barrera de red. (Además, según Tailscale, el plan gratuito es solo para uso no comercial: `requisitos.md` 7.13.)

## Decisión (resumen)

1. **Un tailnet solo para el kiosco**, a nombre del dueño, con verificación en dos pasos (app autenticadora o passkey, no SMS) en su cuenta y en la del encargado, **aprobación manual** de dispositivos y de usuarios nuevos, MagicDNS y certificados HTTPS. El encargado es **Miembro**; el único Administrador es el dueño.
2. **Política del tailnet cerrada:** los celulares del dueño y del encargado llegan **solo** a la PC (`tag:kiosco`) y **solo** al puerto `tcp:443`; la PC no puede iniciar conexiones a nadie; sin Tailscale SSH, sin Funnel, sin exit nodes, sin subnet routers y sin auto-aprobaciones. Se pega tal cual (sección 3). **Es la barrera de red principal:** el firewall de Windows **no** filtra lo que entra por Tailscale (sección 4, paso 6).
3. **La PC** con la etiqueta `tag:kiosco` (sin vencimiento de clave), nombre neutro, **modo desatendido** con el **administrador de Windows** como dueño de la configuración (los empleados no pueden tocarla), las opciones peligrosas apagadas y comprobadas con `tailscale debug prefs`, y **`tailscale serve --bg --https=443 http://127.0.0.1:3001`** validado al detalle por el script. Nunca `tailscale funnel`.
4. **Celulares** con vencimiento de clave de **180 días**, aprobados a mano; **nunca** se aprueba un equipo que no se reconoce.
5. **La lógica de permisos de la API no cambia.** Agregados chicos (secciones 6 y 7, contrato): la puerta **local** rechaza todo pedido con encabezados de proxy (cualquier encabezado que empiece con `X-Forwarded-`, `Forwarded` o `Tailscale-`), así un `tailscale serve` mal apuntado nunca se vuelve "local" (M1); la puerta remota rechaza los pedidos que lleguen por **Funnel**; `GET /api/health` informa la puerta; el usuario de Tailscale se guarda también en los `ACCESS_DENIED`; y un arreglo de auditoría en usuarios.
6. Procedimiento escrito para **celular perdido** (sección 9) y comportamiento **sin internet** (sección 10). No hace falta un botón nuevo de "cerrar todas las sesiones".
7. **Apagado hasta decidir el plan** (H-90 c): todo queda listo en el código, los scripts y los manuales; en la PC del kiosco **no se instala Tailscale** y `REMOTE_ENABLED` queda en `false`. Cómo se prende: sección 14.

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
  TS -- "HTTP por loopback<br/>+ X-Forwarded-* y Tailscale-User-*" --> R
  M -- "HTTP, IP en LOCAL_CIDRS<br/>sin encabezados de proxy" --> L
  R --> DB
  L --> DB
```

- El celular habla HTTPS con `tailscaled` en la PC; `tailscale serve` termina el TLS con el certificado de `*.ts.net` y reenvía por loopback a `127.0.0.1:3001`. El tramo sin cifrar **no sale de la PC**.
- La puerta local no se toca: el mostrador y las tablets siguen igual y **no dependen de Tailscale** (NF-17).

### Qué agrega `tailscale serve` a cada pedido (verificado en el código de Tailscale)

Fuente: `ipn/ipnlocal/serve.go` del repositorio oficial `tailscale/tailscale`, rama `main`, leído el 2026-12-17 (funciones `addProxyForwardedHeaders` y `addTailscaleIdentityHeaders`), y la guía de Serve (https://tailscale.com/kb/1312/serve). **A confirmar en la prueba real** con la versión que se instale (sección 12).

| Encabezado | Qué pone `tailscale serve` | Qué hace la API |
|---|---|---|
| `Host` | **El que mandó el cliente** (`r.Out.Host = r.In.Host`). Con un navegador es `<maquina>.<tailnet>.ts.net`; **un cliente que no es navegador puede mandar otro** (Serve elige el sitio por el nombre del TLS, no por el `Host`). | Puerta remota: tiene que ser `REMOTE_HOST`; si no, `403 HOST_NOT_ALLOWED` (ADR 003 punto 5). No sirve como única defensa en la puerta local (sección 6). |
| `X-Forwarded-For` | Lo **reemplaza** por la IP de Tailscale del celular (`100.x.y.z` o `fd7a:115c:a1e0:…`). | Remota: solo **auditoría** (último valor; ADR 003 punto 8). **Local: rechazo** (sección 6). |
| `X-Forwarded-Proto`, `X-Forwarded-Host` | **Siempre** los pone (`https` y el `Host` original). | Remota: se ignoran. **Local: rechazo** (sección 6). |
| `Tailscale-User-Login`, `Tailscale-User-Name`, `Tailscale-User-Profile-Pic` | **Borra** cualquier copia que mande el cliente (también variantes con `_`) y los completa con el usuario de Tailscale del celular. **No los pone** si el origen tiene etiqueta (los celulares no llevan). Si el nombre tiene acentos, va codificado (RFC 2047). | Remota: solo `Tailscale-User-Login`, solo **auditoría** (`details.tailscaleUser`). **Local: rechazo** (cualquier `Tailscale-*`). |
| `Tailscale-Funnel-Request: ?1` | Solo si el pedido entró por **Funnel** (desde internet). | Remota: `403 NETWORK_NOT_ALLOWED` (sección 7). |
| `Tailscale-App-Capabilities` | Solo si se usa `--accept-app-caps` (no se usa). | Remota: se ignora. |

**Regla (sigue la del ADR 003):** `trust proxy` apagado siempre. Un encabezado puede servir para **anotar** (auditoría) o para **rechazar**, **nunca para dar permisos**. Lo que decide si un pedido es remoto es la puerta.

## 2. La cuenta de Tailscale (tailnet)

| Punto | Decisión | Por qué |
|---|---|---|
| Titular | El dueño, con **su** cuenta de Google, Microsoft o Apple, **con verificación en dos pasos por app autenticadora o passkey (no SMS)**. | Decisión del dueño. Quien controla esa cuenta controla el tailnet. Un SMS se puede desviar (cambio de chip). |
| Encargado (H-89 a) | **Su propia cuenta**, con verificación en dos pasos por app autenticadora o passkey (no SMS), invitada al tailnet con rol **Miembro**. | Decisión del dueño (2026-12-18). Un Miembro no entra a la consola de administración: no puede aprobar equipos ni cambiar la política. |
| Tailnet | **Uno nuevo, solo para el kiosco.** Si el dueño ya usa Tailscale para otra cosa, se habla antes (la política de abajo corta todo lo que no sea el kiosco). | Una política simple y sin excepciones. |
| Administradores | Solo el dueño. El desarrollador **no** tiene usuario: el día de la activación el dueño entra a la consola y el desarrollador lo guía. Si hiciera falta, se lo invita como administrador y se lo borra **ese mismo día** (ADR 003 punto 12). | Menos personas con poder sobre el acceso. |
| Aprobación de dispositivos | **Prendida** (consola: *Settings → Device management → Device approval*). **Confirmar que el plan elegido la tenga** (nota de `seguridad`, arriba). | Un equipo nuevo, aunque sea de un usuario válido, no entra hasta que el dueño lo aprueba. |
| Aprobación de usuarios | **Prendida** (*Settings → User management*). Ídem: confirmar en el plan. | Nadie se suma al tailnet sin que el dueño lo acepte. |
| Vencimiento de claves | **180 días** para los celulares (lo que trae Tailscale; se puede bajar de 1 a 180). La PC, con etiqueta, **sin** vencimiento. | Si un celular quedó olvidado, se cae solo. La PC no puede quedar afuera sola (cortaría el acceso remoto sin aviso). Fuentes: https://tailscale.com/kb/1028/key-expiry y https://tailscale.com/blog/tagged-key-expiry. |
| MagicDNS y HTTPS | **Prendidos** (*DNS → Enable HTTPS*). | `tailscale serve` necesita el certificado de `*.ts.net`. |
| Nombre de la PC | **Neutro** (por ejemplo `srv-01`); el nombre del tailnet, el que asigna Tailscale (`tailXXXX.ts.net`). **Nunca** el nombre del negocio. | Los nombres de los certificados HTTPS quedan en registros **públicos** (Certificate Transparency). |
| UPnP del router | El manual recomienda **apagar UPnP en el router** si se tiene acceso a su configuración. Opcional en la política: `disable-upnp` para `tag:kiosco` (sección 3). | Tailscale puede abrir un puerto UDP en el router por UPnP, NAT-PMP o PCP para conectarse directo (hallazgo bajo B2 de `seguridad`). No expone el sistema, pero NF-14 pide no abrir puertos. |
| Tailnet Lock | **No** se usa (**riesgo aceptado**, revisión de `seguridad`). | Agrega firma de cada equipo con claves que hay que guardar; con dos celulares y aprobación manual no compensa. |

## 3. Política del tailnet (lista para pegar)

Se reemplaza **todo** el contenido por defecto del archivo de política (consola: *Access controls*). El contenido por defecto permite todo entre todos (`*`), incluye reglas de Tailscale SSH y, según la cuenta, el atributo `funnel` para todos los miembros: **nada de eso tiene que quedar**. Los correos son de ejemplo; al activar se cambian por los reales (H-89 a: cada uno con su cuenta).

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

  // SIN "funnel" (nadie puede publicar nada en internet).
  "nodeAttrs": [
    // Opcional (hallazgo bajo B2): que la PC no abra puertos en el router por UPnP/NAT-PMP/PCP.
    // A confirmar en la prueba que Tailscale acepte el atributo y que el celular siga llegando.
    // {"target": ["tag:kiosco"], "attr": ["disable-upnp"]},
  ],

  // Sin "autoApprovers": ninguna ruta ni exit node se aprueba sola.

  // Pruebas: Tailscale no deja guardar la política si alguna falla.
  "tests": [
    {
      "src":    "dueno@example.com",
      "accept": ["tag:kiosco:443"],
      "deny":   ["tag:kiosco:80", "tag:kiosco:445", "tag:kiosco:3000", "tag:kiosco:3001", "tag:kiosco:3389",
                 "tag:kiosco:5252", "tag:kiosco:5432", "tag:kiosco:5985"],
    },
    {
      "src":    "encargado@example.com",
      "accept": ["tag:kiosco:443"],
      "deny":   ["tag:kiosco:80", "tag:kiosco:445", "tag:kiosco:3000", "tag:kiosco:3001", "tag:kiosco:3389",
                 "tag:kiosco:5252", "tag:kiosco:5432", "tag:kiosco:5985"],
    },
    {
      // La PC no llega a los celulares.
      "src":  "tag:kiosco",
      "deny": ["dueno@example.com:443", "encargado@example.com:443"],
    },
  ],
}
```

Explicación, regla por regla:
- **`grants` con `tcp:443` a `tag:kiosco`:** lo único permitido. `tailscale serve` atiende en el 443 de la IP de Tailscale de la PC. Todo lo demás lo descarta Tailscale **antes** de entregarlo a Windows. **Esta es la barrera de red real:** Windows deja pasar todo lo que entra por Tailscale (sección 4, paso 6), así que sin esta regla quedarían a la vista de los equipos del tailnet servicios de Windows como compartir archivos (445), Escritorio remoto (3389) y administración remota (5985). Fuente de la sintaxis: https://tailscale.com/kb/1538/grants-syntax (los grants niegan todo por defecto y `ip` acepta `tcp:443`).
- **Usuarios en `src` y no `autogroup:member`:** si mañana se suma otro usuario al tailnet, no gana acceso por estar adentro.
- **La regla es por usuario, no por equipo** (hallazgo bajo B5): **cualquier** equipo aprobado de esa persona llega a la PC. Por eso la aprobación de dispositivos está prendida y el manual dice: **"no apruebes otros equipos"** (ni una notebook, ni una tablet) y **"nunca apruebes un equipo que no reconozcas"**.
- **La PC no inicia conexiones:** no hay regla con la PC como origen. Tailscale aplica las reglas **en el equipo de destino**, así que un celular descarta cualquier conexión que la PC intente abrirle; las respuestas a los pedidos del celular sí vuelven.
- **Sin `ssh`:** Tailscale SSH queda apagado para todo el tailnet. En la PC, además, `--ssh=false` (sección 4); según la documentación el servidor de Tailscale SSH ni siquiera corre en Windows (https://tailscale.com/kb/1193/tailscale-ssh; **a confirmar** con `tailscale debug prefs`).
- **Sin `funnel` en `nodeAttrs`:** ese atributo es el que habilita Funnel (https://tailscale.com/docs/reference/node-attributes-vs-app-capabilities); sin él, `tailscale funnel` se niega a arrancar.
- **Sin `autoApprovers`:** si alguien anuncia la PC como *subnet router* o *exit node*, queda esperando una aprobación que el dueño no va a dar.
- **`tests`:** si en el futuro alguien edita la política y abre de más, Tailscale rechaza el cambio. Incluyen los puertos de Windows 445, 3389 y 5985 (revisión de `seguridad`, M2). Formato según https://tailscale.com/kb/1337/policy-syntax. **A confirmar en el editor:** que acepte un usuario como destino en la tercera prueba; si no lo acepta, se borra esa prueba (la regla igual vale porque no hay ningún grant con la PC como origen).

## 4. La PC del kiosco (Windows)

> **Hoy no se hace** (H-90 c): son los pasos del día en que el dueño decida el plan. Orden completo de la activación: sección 14.

**Todo esto lo hace el administrador de Windows**, nunca el usuario diario. Orden:

1. Con la sesión del **administrador de Windows**: instalar Tailscale desde la página oficial (instalador firmado por Tailscale Inc.; se verifica la firma en *Propiedades → Firmas digitales*).
2. Entrar a Tailscale con la cuenta del dueño (el dueño escribe su contraseña y el segundo paso; nadie más la ve).
3. En la consola: **aprobar** la PC, ponerle el **nombre neutro**, agregarle la etiqueta **`tag:kiosco`** (*Machines → … → Edit ACL tags*) y comprobar que diga **"Expiry disabled"**; si no, *Disable key expiry*. **Después de etiquetarla, cerrar la sesión de la cuenta del dueño en el navegador de la PC** (y en cualquier ventana que haya quedado abierta): la PC la comparten los empleados (hallazgo bajo B6). *Alternativa equivalente:* dar de alta la PC con una **clave de un solo uso, ya etiquetada con `tag:kiosco` y de vencimiento corto**, generada por el dueño desde su celular; así la cuenta del dueño nunca se abre en la PC.
4. En una consola de PowerShell **del mismo administrador** (lo hace el script del paso 7, en ese orden; se muestra para entender qué hace):

   ```powershell
   tailscale set --unattended=true --accept-routes=false --ssh=false --advertise-exit-node=false --advertise-routes= --exit-node= --advertise-connector=false --relay-server-port= --report-posture=false --shields-up=false --webclient=false --auto-update=true --remote-config=false
   tailscale serve --bg --yes --https=443 http://127.0.0.1:3001
   tailscale serve status
   tailscale debug prefs
   ```

   | Opción | Por qué |
   |---|---|
   | `--unattended=true` | Tailscale sigue andando con la PC recién prendida, sin que nadie inicie sesión, y **solo el usuario de Windows que lo prendió** (el administrador) puede cambiar la configuración: el usuario diario ve "en uso por otro usuario". Fuente: https://tailscale.com/kb/1088/run-unattended. |
   | `--accept-routes=false` | En Windows viene **prendido** (`ipn/prefs.go`, `DefaultRouteAll`). Apagado, aunque alguien anunciara la red del WiFi por Tailscale, la PC nunca mandaría por el túnel el tráfico de las tablets. |
   | `--ssh=false`, `--advertise-exit-node=false`, `--advertise-routes=`, `--exit-node=`, `--webclient=false` | Lo prohibido por el ADR 003 punto 12, también del lado de la PC. |
   | `--advertise-connector=false`, `--relay-server-port=`, `--report-posture=false` | Que la PC no ofrezca hacer de conector de aplicaciones ni de relevo para otros equipos, y que no informe datos del equipo a la consola (hallazgo bajo B4). |
   | `--shields-up=false` | Con "shields up" la PC no acepta conexiones entrantes y `tailscale serve` no recibiría nada. |
   | `--auto-update=true` | Tailscale es lo único de la PC que da a internet: **requisito** que se actualice solo. Si una actualización lo rompiera, se cae el acceso remoto, **no la venta**. |
   | `--remote-config=false` | **Requisito.** Bandera oculta de `tailscale set` (confirmada en el código de Tailscale): la configuración de la PC no se puede cambiar desde la consola de Tailscale, solo desde la PC por el administrador. |
   | `--accept-dns=false` (**solo si se aprueba**) | **No se aplica por defecto.** La PC no necesita resolver nombres `*.ts.net`. Solo se agrega si la prueba de la máquina virtual (sección 12) confirma que `serve` igual consigue el certificado. Si no, no se aplica. |
   | `serve --bg --https=443 http://127.0.0.1:3001` | HTTPS en el 443 con el certificado de `*.ts.net`, reenviando a la **puerta remota** (nunca a la 3000). `--bg` deja la configuración guardada: sobrevive a reinicios de la PC y de Tailscale hasta que se apague con `tailscale serve --https=443 off` o `tailscale serve reset`. `--yes` evita la pregunta interactiva. Fuentes: https://tailscale.com/kb/1242/tailscale-serve y `cmd/tailscale/cli/serve_v2.go` (rama `main`, 2026-12-17). |

   **`tailscale debug prefs` tiene que mostrar:** `RunSSH: false`, `RouteAll: false`, `ForceDaemon: true` (modo desatendido), sin `AdvertiseRoutes`, sin `ExitNodeID`, `RunWebClient: false`, sin servidor de relevo, `ShieldsUp: false` y el control remoto de la configuración (`remote-config`) apagado.
5. En `C:\kiosco\app\.env`: `REMOTE_ENABLED=true`, `REMOTE_HOST=<maquina>.<tailnet>.ts.net` (en minúsculas, sin `https://` ni punto final; es el `DNSName` de `tailscale status --json` sin el punto), `REMOTE_BIND=127.0.0.1`, `REMOTE_PORT=3001`. **Va antes del paso 7**: el script se niega si el `.env` no está listo. Reiniciar el servicio `kiosco-api` después del script.
6. **Firewall de Windows: no es una barrera para Tailscale** (revisión de `seguridad`, M2). Al instalarse, Tailscale crea la regla **`Tailscale-In`**, que permite **toda** entrada a su IP (`100.x`). La regla del 3000 por subred (`firewall.ps1`, ADR 006 5) sigue sirviendo **para el WiFi**, pero no frena nada que llegue por Tailscale. **Las barreras reales para lo que llega por Tailscale son tres:** (1) la **política del tailnet** (solo `tcp:443`, sección 3); (2) lo que **escucha solo en `localhost`** (la puerta remota 3001 y PostgreSQL 5432 no son alcanzables desde otra IP); (3) la **API**: la puerta local rechaza las IP `100.x` (`403 NETWORK_NOT_ALLOWED`, `LOCAL_CIDRS` no puede incluir la red de Tailscale) y los pedidos con encabezados de proxy (sección 6). **Opcional, a probar en la máquina virtual:** una regla de **bloqueo** de entrada para `100.64.0.0/10` y `fd7a:115c:a1e0::/48`, comprobando que `tailscale serve` en el 443 siga andando (sección 12). Si funciona, se agrega a `firewall.ps1` como capa extra.
7. **Script (B4 del contrato):** los pasos 4 y 5 se juntan en `deploy/windows/tailscale-setup.ps1`, repetible como `firewall.ps1`. **Orden y requisitos, en este orden:**
   - **(a) Binario:** usa solo `C:\Program Files\Tailscale\tailscale.exe`. Se niega si la firma no es válida de "Tailscale Inc.".
   - **(b) `.env` primero:** exige que `C:\kiosco\app\.env` exista con `REMOTE_ENABLED=true` y con `REMOTE_HOST` igual al nombre de Tailscale de la PC. Si no, se niega. Por eso el paso 5 (el `.env`) va **antes** de correr el script.
   - **(c) Estado previo:** si ya hay algo publicado con `tailscale serve` distinto de lo esperado, se niega. **No lo borra**: lo revisa y lo corrige a mano el administrador con `tailscale serve reset`, y después vuelve a correr el script.
   - **(d) Aplica** `tailscale set` (incluido `--auto-update=true` y `--remote-config=false`; `--accept-dns=false` solo si la prueba de la VM lo aprueba) y `tailscale serve --bg --yes --https=443 http://127.0.0.1:<REMOTE_PORT>`.
   - **(e) Valida y, si algo no es exactamente lo esperado, apaga lo publicado** (`tailscale serve` del 443 fuera) **y sale con error**: no deja nada a medias. Controla:
      - `tailscale serve status --json`: **solo** el puerto 443 con HTTPS, **solo** la ruta `/` con `proxy http://127.0.0.1:<REMOTE_PORT>`, **ninguna otra ruta**, **ningún** reenvío TCP (`--tcp`, `--tls-terminated-tcp`) y `AllowFunnel` **vacío**;
      - `tailscale debug prefs`: los valores de la lista del paso 4 (incluido `remote-config` apagado);
      - el `DNSName` de `tailscale status --json` (sin el punto final, en minúsculas) igual a `REMOTE_HOST`, y `REMOTE_ENABLED=true`.
   Del `.env` **solo lee** las variables `REMOTE_*` y **no muestra nada más** (ni otras variables ni secretos). Se corre como el **mismo** administrador que prendió el modo desatendido.

**Si se cambia el nombre de la PC en la consola**, cambia el nombre `*.ts.net`: hay que actualizar `REMOTE_HOST` y reiniciar el servicio; si no, desde afuera se ve `HOST_NOT_ALLOWED` (el mostrador no se entera).

**Nunca `tailscale funnel`.** Funnel publica el puerto en internet para cualquiera. Tres barreras: la política no da el atributo `funnel`; el script se niega si ve `AllowFunnel`; y la API rechaza los pedidos marcados como Funnel (sección 7).

## 5. Los celulares

- Instalar la app oficial de Tailscale (App Store o Google Play) y entrar **cada uno con su cuenta** (H-89 a): el dueño con la suya y el encargado con la suya, las dos con verificación en dos pasos por app autenticadora o passkey. Esperar la **aprobación del dueño** en la consola.
- El dueño **nunca aprueba un equipo que no reconoce**, y **no aprueba otros equipos** de las mismas personas (la regla es por usuario: sección 3).
- **No** se les pone etiqueta (perderían la identidad y la auditoría no sabría de quién es el celular).
- Vencimiento de clave: 180 días (sección 2). Cuando vence, la app pide volver a entrar; el manual lo explica.
- Se guarda un acceso directo a `https://<maquina>.<tailnet>.ts.net`. **Dentro del local**, el manual indica usar la dirección del local (`http://<IP de la PC>:3000`): por la dirección `*.ts.net` el sistema lo trata como remoto aunque esté en el mostrador (esperado, ADR 003 punto 9).
- Con Tailscale prendido en el celular, la red del WiFi del local se sigue usando directo (no hay subnet router).

## 6. Cookie, HTTPS y cabeceras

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

### `tailscale serve` apuntado por error a la puerta local (hallazgo M1 de `seguridad`)

Si alguien configurara `tailscale serve` contra la puerta **local** (3000), el pedido llegaría desde `127.0.0.1` (dentro de `LOCAL_CIDRS`) y se clasificaría **local**, con permisos de vender y manejar la caja. El control de `Host` **no alcanza**: con un navegador el `Host` sería `REMOTE_HOST` (que no puede estar en `LOCAL_ALLOWED_HOSTS`) y daría `403 HOST_NOT_ALLOWED`, pero `tailscale serve` elige el sitio por el nombre del TLS y **reenvía el `Host` que manda el cliente**: un programa que no sea navegador puede conectarse a `<maquina>.ts.net` y mandar `Host: localhost`.

**Decisión (B6 del contrato):** en la **puerta local**, todo pedido que traiga **cualquier** encabezado cuyo nombre empiece con `X-Forwarded-` (por ejemplo `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Forwarded-For`, y cualquier otro con ese prefijo), o `Forwarded`, o **cualquier** encabezado que empiece con `Tailscale-` (sin importar mayúsculas, y aceptando `_` en lugar de `-`), se rechaza con **`403 NETWORK_NOT_ALLOWED`**, auditado `ACCESS_DENIED` con `reason: 'PROXY_HEADERS'` (como máximo 1 por minuto, el mismo límite de siempre), **antes** que cualquier otro control. Funciona porque `tailscale serve` **siempre** agrega `X-Forwarded-Host` y `X-Forwarded-Proto` (verificado en el código, sección 1), y el navegador del mostrador, las tablets y el proxy de Vite en desarrollo **no** los mandan.

- **Pros:** un error de configuración de `serve` ya no puede dar permisos de adentro a alguien de afuera; es un rechazo (no da permisos), coherente con la regla de la sección 1.
- **Contras:** si algún día se pusiera un proxy legítimo delante de la puerta local, habría que revisar esta regla (hoy no existe ni está previsto).
- Junto con la validación estricta del script (sección 4, paso 7), la frase "un error de configuración no puede convertir un pedido de afuera en uno local" **vale solo con B6 implementado**.

## 7. Login remoto, empleados y auditoría

- **Empleado desde afuera:** al entrar, `403 LOCAL_ONLY` **solo si la contraseña es correcta** (si no, el `401 INVALID_CREDENTIALS` de siempre); no suma intento fallido y se audita `LOGIN_FAILED` con motivo `REMOTE_ROLE_NOT_ALLOWED`. Con una sesión remota ya abierta de alguien que **pasa a ser empleado**, el próximo pedido da `401 UNAUTHENTICATED` y se borra la cookie (la sesión se valida contra la base en cada pedido). Ya implementado y con tests.
- **Límite de intentos desde afuera:** el mismo del ADR 003 punto 7, contado **por usuario y por puerta** (5 fallos en 15 min → 15 min bloqueado **solo en la remota**; el dueño sigue entrando en el mostrador) y un tope de 120 intentos por minuto para toda la puerta remota. En la remota **no** hay tope por IP (todos llegan desde `127.0.0.1`). No se agrega uno por IP de Tailscale: solo dos celulares aprobados llegan a esa puerta. Valores sin cambios (`.env`).
- **Riesgo residual (hallazgo bajo B3):** un programa que corra en la sesión compartida de Windows puede hablarle directo a `127.0.0.1:3001` (con el `Host` y el `Origin` correctos) y **bloquear por intentos** al dueño o al encargado **en la puerta remota** durante 15 minutos. No gana permisos (esa puerta tiene menos que la local) y en el mostrador siguen entrando. **Cómo se reconoce:** un `LOGIN_FAILED` de la puerta remota con IP `127.0.0.1` y **sin** usuario de Tailscale vino de la propia PC, no de un celular (lo explica el manual del visor de auditoría). Aceptado.
- **Auditoría:**
  - `channel = REMOTE` en todo lo que entra por la puerta remota.
  - `ipAddress` = la IP de **Tailscale** del celular (último valor de `X-Forwarded-For`, que `tailscale serve` reemplaza), por ejemplo `100.101.102.103`. Es la misma que muestra la consola de Tailscale en *Machines*. La IP pública del celular no llega a la API. Si no hay `X-Forwarded-For` (programa de la propia PC), queda `127.0.0.1`.
  - `details.tailscaleUser` = `Tailscale-User-Login` en `LOGIN`, `LOGIN_FAILED`, `LOGIN_LOCKED` (ya implementado) y, **nuevo**, en `ACCESS_DENIED` de la remota.
  - **Estos dos datos son informativos, no prueba de quién hizo algo.** Un programa que corra en la propia PC del kiosco llama directo a `127.0.0.1:3001` y puede mandar encabezados inventados: una IP `100.x` o un usuario de Tailscale que no existe. Por eso ni la IP ni el usuario alcanzan por sí solos para culpar a alguien. **Lo que sí es seguro:** una fila con IP `127.0.0.1` y **sin** usuario de Tailscale vino de la propia PC (no de un celular).
  - **Arreglo (hallazgo bajo B1, tarea de `backend`, B7 del contrato):** en `users.service.ts`, el `ACCESS_DENIED` de "subir de rol o reactivar desde afuera" se escribe hoy **dentro** de la transacción que tiene la fila del usuario bloqueada (`FOR UPDATE`) y tarda unos 5 s por esa espera. Se mueve **fuera** de la transacción, como ya hace `settings.service.ts`, con un test que compruebe que la fila de auditoría existe.
- **Funnel:** en la puerta remota, si el pedido trae `Tailscale-Funnel-Request`, se rechaza con `403 NETWORK_NOT_ALLOWED` antes que cualquier otra cosa y se audita `ACCESS_DENIED` con motivo `FUNNEL` (como máximo 1 por minuto). Es un rechazo: no da permisos a nadie y protege si Funnel se prendiera por error.

## 8. Qué ve la pantalla desde afuera

Contrato completo en `docs/api/acceso-remoto.md` sección 6. Resumen:
- La pantalla sabe que está afuera por **`access: 'REMOTE'`** en la sesión (`POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password`; ya existe) y, antes de entrar, por el campo nuevo **`access`** de `GET /api/health`.
- **Oculta** "Vender" (menú e inicio). **Deja a la vista pero apagado, con la nota "Solo desde el local"**: abrir y cerrar caja, ingresos y salidas, anular ventas, pagar o recibir devoluciones con efectivo de la caja, crear usuarios, resetear contraseñas, subir de rol o reactivar, ajustar stock y la hora de corte. Ver cajas, ventas, reportes, precios, compras, configuración, aumentos, importación y notas de cierre: **igual que adentro**.
- **Aviso fijo** arriba: "Estás entrando desde afuera del local. Desde acá no se puede vender, manejar la caja, ajustar stock, crear usuarios ni resetear contraseñas." En el login: "Acceso desde afuera del local: solo dueño y encargado."
- La pantalla oculta por comodidad; **el servidor bloquea igual**.
- Con `REMOTE_ENABLED=false` (hoy, en el kiosco), nada de esto se ve: todos entran por la puerta local.

## 9. Celular perdido o robado

**Los pasos 1 y 2 se hacen juntos y lo antes posible** (revisión de `seguridad`, M3): sacar el celular del tailnet sin cerrar la cuenta que tenía abierta deja a quien lo tiene con una llave para volver a pedir entrar.

1. **Sacarlo del tailnet (desde cualquier navegador):** el dueño entra a la consola de Tailscale (no hace falta estar en el tailnet) → *Machines* → el celular → **Remove**. Desde ese momento ese celular no llega más a la PC, aunque tenga una sesión abierta en el navegador.
2. **Cerrar la sesión de la cuenta que ese celular tenía abierta, al mismo tiempo que el paso 1:**
   - **La cuenta del dueño** (Google, Microsoft o Apple; la del tailnet): si ese celular —cualquiera, no solo el del dueño— la tenía abierta, cambiar la contraseña y **cerrar todas las sesiones** de esa cuenta desde otro dispositivo. Con esa cuenta alguien podría entrar a la consola, aprobar equipos propios o cambiar la política.
   - **La cuenta del encargado** (H-89 a): el encargado cierra las sesiones de su cuenta y cambia la contraseña. Con ella, quien tenga el celular puede **volver a pedir entrar** al tailnet: queda esperando aprobación, y el dueño **nunca aprueba un equipo que no reconoce**. Si hay dudas, el dueño puede además suspender o quitar al usuario del encargado en la consola hasta que tenga celular nuevo.
3. **Revisar la consola de Tailscale:** *Machines* (que no haya equipos nuevos o esperando aprobación que no se reconozcan), *Users* (que no haya usuarios nuevos) y el **registro de cambios de configuración** (*Logs*; que nadie haya tocado la política, las etiquetas ni la configuración).
4. **Cortar las sesiones del sistema:**
   - **Celular del encargado:** el dueño, **en el local**, le **resetea la contraseña** (USR-03; corta todas sus sesiones y lo obliga a elegir una nueva, H-21). Si el dueño está afuera y quiere cortarlo ya: lo **desactiva** desde afuera (también corta todas sus sesiones) y, en el local, lo reactiva y le resetea la contraseña (reactivar es solo local, H-20).
   - **Celular del dueño:** el dueño entra en la PC del mostrador (o en otro dispositivo autorizado) y usa **"Cambiar mi contraseña"**: corta todas sus otras sesiones. Si no la recuerda: `owner:reset` en la PC (manual 05).
5. **WiFi del local:** si el celular tenía guardada la clave del WiFi del personal, **cambiarla** (la misma regla que cuando se va un empleado, ADR 003 punto 4): con esa clave alguien cerca del local llega a la pantalla de login de la puerta local.
6. **Revisar la auditoría del sistema** (solo el dueño): filtro "puerta remota" y la IP de Tailscale de ese celular, para ver qué se hizo y si hubo intentos rechazados (`ACCESS_DENIED`).
7. **Celular nuevo:** se instala Tailscale, el dueño lo aprueba en la consola (reconociéndolo) y, si cambió el correo de la cuenta, se actualiza la política.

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
| La política del tailnet queda abierta (`*`) por error | **El firewall de Windows no** (regla `Tailscale-In`). Frenan: las `tests` de la política (no deja guardarla si abre 445, 3389, 5985, 3000…); la API: una IP `100.x` en la puerta local da `403 NETWORK_NOT_ALLOWED`; la 3001 y PostgreSQL solo escuchan en `localhost`; y lo que entra por el 443 sigue siendo remoto. **Quedarían expuestos** los servicios de Windows que estén prendidos (445, 3389, 5985): por eso las `tests` y la regla opcional de bloqueo de la sección 4, paso 6. |
| `tailscale serve` apuntado a la puerta local | **B6:** la puerta local rechaza los encabezados de proxy (`403 NETWORK_NOT_ALLOWED`); el script se niega a dejar una configuración distinta de "solo `/` → `127.0.0.1:3001`" (sección 6). |
| Alguien prende Funnel | La política no lo permite; el script se niega; la API rechaza `Tailscale-Funnel-Request`; y de todos modos hace falta usuario y contraseña. |
| Un empleado toca Tailscale en la PC | No puede: el modo desatendido es del administrador de Windows. Probado en la sección 12. |
| Un programa en la sesión compartida de Windows llama a `127.0.0.1:3001` | Esa puerta tiene **menos** permisos que la local; como mucho bloquea por 15 min el login remoto de alguien (riesgo residual aceptado, sección 7). |
| Celular robado con sesión abierta | Sacarlo del tailnet y cerrar la cuenta abierta (juntos); sesión de 4 h; reset o desactivación cortan todo (sección 9). |
| Alguien consigue la cuenta del encargado | Es Miembro: no aprueba equipos ni toca la política; un equipo nuevo queda esperando la aprobación del dueño. |
| Alguien adivina contraseñas desde afuera | Solo llegan dos celulares aprobados; 5 intentos por usuario y bloqueo solo en la puerta remota. |

## 12. Verificación en la PC real (o máquina virtual Windows)

Se suma a la lista del ADR 006 sección 10. La hace el Orquestador con `qa` y la revisa `seguridad`. **Se hace el día de la activación** (o antes, según la respuesta del dueño a la pregunta de `plan.md` "Pendiente antes de la entrega"); hasta entonces la cubren los tests automáticos (`acceso-remoto.md` 7).

| Qué | Cómo | Esperado |
|---|---|---|
| `Host` y encabezados reales | Con los logs en modo debug, entrar desde el celular | `Host` = `REMOTE_HOST`; `X-Forwarded-For` = IP `100.x` del celular; `X-Forwarded-Host` y `X-Forwarded-Proto` presentes; `Tailscale-User-Login` presente; en la auditoría del login, esa IP y `tailscaleUser`. |
| Persistencia | Reiniciar la PC **sin iniciar sesión** en Windows | Desde el celular con datos móviles, la pantalla de login carga por `https://…ts.net`. `tailscale serve status` igual que antes. |
| Modo desatendido | Con el **usuario diario**: abrir Tailscale y correr `tailscale down`, `tailscale logout`, `tailscale set --exit-node=<otro equipo>`, `tailscale funnel 443` y `tailscale serve reset` | **Todos fallan** ("en uso por otro usuario" o acceso denegado); el acceso remoto sigue andando. |
| Preferencias | `tailscale debug prefs` (como administrador) | La lista de la sección 4 paso 4: `RunSSH: false`, `RouteAll: false`, `ForceDaemon: true`, sin `AdvertiseRoutes`, sin `ExitNodeID`, `RunWebClient: false`, sin relevo, `ShieldsUp: false`, control remoto de la configuración (`remote-config`) apagado. `--auto-update=true` aplicado. |
| Regla `Tailscale-In` (M2) | `Get-NetFirewallRule -DisplayName 'Tailscale-In' \| Get-NetFirewallAddressFilter` y `… \| Get-NetFirewallPortFilter` | Existe y permite toda entrada por la interfaz de Tailscale: confirma que el firewall no es barrera para Tailscale. |
| Regla de bloqueo opcional (M2) | Crear una regla de **bloqueo** de entrada para `100.64.0.0/10` y `fd7a:115c:a1e0::/48`; probar desde el celular | Si `https://…ts.net` sigue andando, la regla se suma a `firewall.ps1`; si lo corta, se borra y queda anotado. |
| Puertos | Desde el celular: `http://<IP 100.x de la PC>:3000`, `:3001`, `:5432`, `:445`, `:3389`, `:5985` y `http://…ts.net` (puerto 80) | Ninguno responde (bloqueados por la política). |
| `serve` mal apuntado (M1) | **Solo en la máquina virtual:** `tailscale serve --bg --https=443 http://127.0.0.1:3000`; desde el celular, abrir la página y, con un programa (`curl` en una notebook del tailnet de prueba), pedir con `Host: localhost`; después `tailscale serve reset` y volver a correr el script | Todo da `403 NETWORK_NOT_ALLOWED` (B6) y queda `ACCESS_DENIED` con `reason: 'PROXY_HEADERS'`. Con esa configuración, `tailscale-setup.ps1` se niega a seguir. |
| Script estricto | Correr `tailscale-setup.ps1` con: (1) sin `.env`, o con `REMOTE_ENABLED` distinto de `true`; (2) con `REMOTE_HOST` distinto del nombre de Tailscale de la PC; (3) con `tailscale.exe` fuera de `C:\Program Files\Tailscale` o con firma que no sea de Tailscale Inc.; (4) con algo ya publicado con `tailscale serve` (una ruta extra con `--set-path`, un `--tcp`, el destino `127.0.0.1:3000`) | Se niega en cada caso con un mensaje claro, **sin cambiar nada** (en (4) no borra lo publicado: hay que correr `tailscale serve reset` a mano). Si la validación final falla después de aplicar, apaga lo publicado y sale con error. No muestra otras variables del `.env`. Se comprueba también que `--auto-update=true` y `--remote-config=false` queden aplicados. |
| Sin Funnel | `tailscale funnel status`; intentar `tailscale funnel 3001` | Nada publicado; el segundo comando se niega (falta el atributo `funnel`). |
| Política | Guardar la política con las pruebas | Se guarda; cambiar `tcp:443` por `*` hace fallar las pruebas y no deja guardar. |
| Celular sin aprobar | Entrar con un tercer celular | Queda "esperando aprobación" y no llega a la PC. |
| Encargado es Miembro | Con la cuenta del encargado, abrir la consola de Tailscale | No puede aprobar equipos ni editar la política. |
| UPnP (opcional) | Mirar la lista de puertos abiertos por UPnP en el router, con y sin `disable-upnp` | Anotar el resultado; con `disable-upnp`, el celular sigue llegando (quizás por relevo). |
| Empleado desde afuera | Usuario empleado con su contraseña | "Tu usuario solo puede entrar desde el local". |
| Restricciones | Como encargado desde afuera: abrir caja, vender, ajustar stock | Rechazado con el aviso; un reporte y cambiar un precio funcionan. |
| Subidas | Desde afuera: foto de factura de unos 9 MB y una importación | Funcionan (`tailscale serve` no corta cuerpos grandes). |
| Sin internet | Desconectar el router de internet | El mostrador vende; desde afuera no carga; al volver internet, desde afuera vuelve a cargar sin tocar nada. |
| Celular perdido | Seguir la sección 9 con un celular de prueba | Al sacarlo del tailnet deja de cargar al instante; si se vuelve a entrar a Tailscale con esa cuenta, queda esperando aprobación; después del reset, su sesión local (si tenía) da `401`. |

## 13. Datos que hay que pedirle al cliente (para el Orquestador, el día de la activación)

| # | Dato | Para qué |
|---|---|---|
| 1 | El **plan de Tailscale** que elige el dueño (sigue de H-90 c), quién paga, y la confirmación de que el plan tiene **aprobación manual de dispositivos y de usuarios** (nota de `seguridad`, Contexto). | Secciones 2 y 14. |
| 2 | Cuenta (Google, Microsoft o Apple) del **dueño** para ser titular, con verificación en dos pasos por **app autenticadora o passkey**, y si ya usa Tailscale para otra cosa. | Sección 2. |
| 3 | Cuenta del **encargado** (H-89 a), con verificación en dos pasos por app autenticadora o passkey. | Política, sección 3. |
| 4 | Modelo y sistema de los dos celulares (iOS o Android, versión). | Instalar la app. |
| 5 | Si se tiene acceso a la configuración del router (para apagar UPnP). | Sección 2. |
| 6 | Que el dueño esté presente el día de la activación. | Entra él con su cuenta (sección 4, paso 2). |

## 14. Acceso remoto apagado hasta que el dueño elija el plan (H-90 c)

### Qué queda listo al terminar la etapa 9

- **Código:** los agregados del contrato (B1 a B7 en backend, F1 a F7 en frontend), con sus tests automáticos (la puerta remota se prueba sin Tailscale, `acceso-remoto.md` 7.1). La puerta local con B6 protege desde ya, aunque Tailscale no esté instalado.
- **Script:** `deploy/windows/tailscale-setup.ps1` (sin correr en el kiosco).
- **Documentos:** este ADR, el contrato, la guía de instalación de Tailscale y el manual de uso desde afuera (tarea de `documentacion`), con un aviso al principio: "El acceso desde afuera está apagado hasta que el dueño lo active".
- **En la PC del kiosco, el día de la entrega:** **no se instala Tailscale** y `REMOTE_ENABLED=false` (el valor por defecto). La puerta remota no escucha. Instalar Tailscale sin usarlo solo sumaría un programa conectado a internet.

### Qué queda pendiente

- La **prueba con Tailscale real** ("Cómo probarlo" de la etapa 9 en el plan y la sección 12 de este ADR). Con qué cuenta y plan se hace, y si se hace antes de la entrega, es una **pregunta abierta para el dueño** en `plan.md` ("Pendiente antes de la entrega"). **No se asume** que se hace con el plan gratuito.

### Cómo se prende el día que el dueño decida (en orden)

1. El dueño elige el plan y **confirma que tenga aprobación manual de dispositivos y de usuarios** (si no la tiene, se habla con `seguridad` antes de seguir).
2. El dueño crea el tailnet con su cuenta (verificación en dos pasos por app autenticadora o passkey) y configura la sección 2: aprobación de dispositivos y de usuarios, vencimiento de 180 días, MagicDNS y HTTPS.
3. Pegar la **política** de la sección 3 con los correos reales y guardarla (las `tests` tienen que pasar).
4. Invitar al **encargado** como **Miembro**; el encargado entra con su cuenta (verificación en dos pasos).
5. En la PC, como **administrador de Windows**: instalar Tailscale y entrar con la cuenta del dueño (o con una clave de un solo uso etiquetada), aprobar la PC, nombre neutro, `tag:kiosco`, sin vencimiento, y **cerrar la sesión de la cuenta del dueño en el navegador de la PC** (sección 4, pasos 1 a 3).
6. Poner `REMOTE_ENABLED=true` y `REMOTE_HOST` en el `.env` y correr **`deploy/windows/tailscale-setup.ps1`** como el mismo administrador (hace `tailscale set`, `tailscale serve` y todas las validaciones; sección 4, pasos 4, 5 y 7). Reiniciar el servicio `kiosco-api`.
7. Instalar la app en los **dos celulares**, entrar cada uno con su cuenta y **aprobarlos** en la consola.
8. Hacer la **verificación de la sección 12** completa. Si algo falla, se apaga (abajo) y se arregla antes de dejarlo prendido.

### Cómo se apaga (si hiciera falta)

`REMOTE_ENABLED=false` en el `.env` y reiniciar el servicio (la puerta remota deja de escuchar); como administrador, `tailscale serve reset`; y, si es definitivo, quitar los celulares y la PC en la consola y desinstalar Tailscale. La venta no se entera en ningún caso.

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Tailscale **Funnel** | Publica el sistema en internet para cualquiera (ADR 003 punto 12). |
| Abrir un puerto en el router o Cloudflare Tunnel | NF-14 pide no abrir puertos; Cloudflare Tunnel también expone a internet y agrega otra cuenta. PA-01 eligió Tailscale. |
| La PC como *subnet router* (llegar a la puerta local por la red del WiFi) | La API vería IP del WiFi o de la PC y trataría a un celular de afuera como **local** (rompe H-01). |
| Que `tailscale serve` apunte a la puerta local | Mismo problema; lo frenan B6 y la validación del script (sección 6). |
| Confiar solo en el control de `Host` contra un `serve` mal apuntado | No alcanza con clientes que no son navegadores (M1, sección 6). |
| Confiar en el firewall de Windows para lo que entra por Tailscale | Tailscale crea `Tailscale-In`, que permite toda la entrada (M2). |
| La PC sin etiqueta (como dispositivo del dueño) | Su clave vencería a los 180 días y el acceso remoto se cortaría sin aviso; y la política tendría que hablar de "todos los equipos del dueño". |
| Etiquetar también los celulares | Se pierde `Tailscale-User-Login` (la auditoría no sabría de quién es cada celular). |
| Exigir `Tailscale-User-Login` en todo pedido remoto | Solo le faltaría a un programa de la propia PC que llame directo al 3001, y por esa puerta tiene **menos** permisos que por la local. No agrega protección y depende de un detalle de Tailscale. |
| Tope de intentos por IP de Tailscale en la puerta remota | Solo dos celulares llegan; el límite por usuario y por puerta alcanza. Se puede agregar después si `seguridad` lo pide (cambio chico). |
| Botón "cerrar todas las sesiones" | Sección 9: no agrega protección. |
| Tailnet Lock | Sección 2 (riesgo aceptado). |
| Instalar Tailscale en el kiosco aunque quede apagado | Un programa más conectado a internet sin ningún uso (sección 14). |

## Consecuencias

**A favor**
- Lo que llega por Tailscale tiene tres barreras independientes: la **política del tailnet** (solo dos personas, solo el 443), lo que **escucha solo en `localhost`** (puerta remota y PostgreSQL) y la **API** (puerta remota con sus bloqueos; puerta local que rechaza IP de Tailscale y encabezados de proxy). El firewall de Windows sigue protegiendo el WiFi, no Tailscale.
- La venta no depende de Tailscale ni de internet; un problema de Tailscale solo corta el acceso remoto.
- Los empleados no pueden cambiar la configuración de Tailscale en la PC compartida.
- La lógica de permisos de la API no cambia: agregados chicos y un script que valida la configuración.
- Mientras el dueño no elija el plan, no hay nada de Tailscale en el kiosco: cero superficie nueva.

**En contra / cuidados**
- Hasta que el dueño elija el plan, **no hay acceso remoto** y la prueba con Tailscale real queda pendiente.
- Las cuentas del dueño y del encargado (Google, Microsoft o Apple) pasan a ser llaves del acceso remoto: verificación en dos pasos por app o passkey obligatoria.
- La regla es por persona, no por equipo: depende de que el dueño no apruebe equipos que no reconoce.
- Un paso más al activar y al cambiar de celular (aprobar en la consola).
- Varias cosas solo se pueden confirmar con Tailscale real (sección 12).
- Riesgo residual aceptado: un programa en la sesión compartida puede bloquear por 15 min el login remoto de alguien (sección 7).

## Preguntas abiertas

- **H-89 y H-90:** resueltas por el dueño el 2026-12-18 (Contexto; `requisitos.md` 7.13).
- **Elección del plan de Tailscale** (sigue de H-90 c): la decide el dueño cuando quiera activar el acceso remoto; antes, confirmar la aprobación manual de dispositivos y de usuarios en ese plan.
- **Prueba con Tailscale real:** con qué cuenta y plan, y si se hace antes de la entrega: pregunta para el dueño en `plan.md` ("Pendiente antes de la entrega").

## Fuentes

`tailscale.com` no se pudo abrir directamente desde la sesión de trabajo: lo de la documentación sale de los resúmenes del buscador de esas páginas, y lo del código, del repositorio oficial `github.com/tailscale/tailscale` (rama `main`, leído el 2026-12-17). La regla `Tailscale-In` y los hallazgos M1 a M3 y bajos vienen de la revisión de `seguridad` del 2026-12-18. Todo lo marcado "a confirmar" se cierra en la sección 12.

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
