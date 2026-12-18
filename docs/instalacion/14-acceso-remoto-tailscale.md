# 14. Acceso remoto con Tailscale (apagado por ahora)

Para: **quien instala** el sistema, con **permisos de administrador de Windows**. No es para el personal del kiosco: para el dueño y el encargado está la [guía 40 del manual](../manual/40-acceso-desde-afuera.md).

> [!WARNING]
> **Todavía no está activado.** El acceso desde afuera del local queda **apagado** hasta que el dueño elija el plan de Tailscale. Estos pasos son para **el día que se decida**.
>
> En la entrega del kiosco **no se instala Tailscale** y `REMOTE_ENABLED` queda en `false`. Instalarlo sin usarlo solo suma un programa conectado a internet sin ningún uso. Si el dueño todavía no decidió, no hagas nada de esta guía.

Las decisiones técnicas están en el [ADR 009](../decisiones/009-tailscale-acceso-remoto.md). Acá están los pasos. Los nombres de los menús de la consola de Tailscale salen del ADR y pueden cambiar: todo lo que no se verificó en una PC real está marcado como **(comprobar en la PC)**.

## Qué tiene que estar resuelto antes

Pedile al dueño lo siguiente. Los campos están en la [lista de datos del cliente](13-datos-del-cliente.md), puntos 19 a 24:

| Qué | Por qué |
|---|---|
| El **plan de Tailscale** que elige, y la confirmación de que tiene **aprobación manual de dispositivos y de usuarios**. | Sin esa aprobación, cualquiera que entre con una cuenta suma un equipo sin que nadie lo apruebe. Las fuentes se contradicen sobre el plan gratuito: hay que confirmarlo en la página de Tailscale antes de elegir. |
| La **cuenta del dueño** (Google, Microsoft o Apple), con verificación en dos pasos por **app autenticadora o passkey**. **No** por SMS. | El dueño es el titular: quien controla esa cuenta controla el acceso. |
| La **cuenta del encargado**, con verificación en dos pasos por app o passkey. | El encargado entra con **su propia** cuenta, con rol **Miembro**. |
| Que el **dueño esté presente** el día de la activación. | Es él quien escribe su contraseña y su segundo paso en la PC. |
| Si el cliente tiene **acceso a la configuración del router**. | Para apagar UPnP (paso 8). |
| Los **dos celulares** (modelo y sistema). | Para instalar la app en cada uno. |

> [!NOTE]
> Las contraseñas y los códigos de recuperación **no se escriben en ningún archivo ni en el repositorio**. Los códigos de recuperación de Tailscale los guarda el dueño fuera de la PC.

## Orden de la activación

1. Crear el tailnet con la cuenta del dueño.
2. Configurarlo (aprobación, vencimiento de claves, MagicDNS y HTTPS).
3. Pegar la política de acceso.
4. Invitar al encargado como Miembro.
5. Dar de alta la PC del kiosco, con su etiqueta, como administrador de Windows.
6. Escribir el `.env` (primero) y después correr el script `tailscale-setup.ps1`. El script se niega si el `.env` no está listo.
7. Revisar el firewall de Windows (no filtra lo que entra por Tailscale).
8. Apagar UPnP en el router, si se tiene acceso.
9. Aprobar los celulares del dueño y del encargado.
10. Hacer la verificación de la PC.

## Paso 1: crear el tailnet (dueño, en su cuenta)

Lo hace el **dueño**, desde su cuenta. Quien instala acompaña, pero no usa la cuenta del dueño.

1. Entrar a Tailscale con la cuenta del dueño, con su verificación en dos pasos. (comprobar en la PC)
2. Crear el tailnet **nuevo, solo para el kiosco**. Si el dueño ya usa Tailscale para otra cosa, hay que hablarlo antes: la política de abajo corta todo lo que no sea el kiosco.
3. Configurar, en la consola del tailnet:

| Opción (menú de la consola) | Valor |
|---|---|
| Aprobación de dispositivos (*Settings → Device management → Device approval*) | **Prendida** |
| Aprobación de usuarios (*Settings → User management*) | **Prendida** |
| Vencimiento de claves | **180 días** para los celulares. La PC va **sin** vencimiento (paso 5). |
| MagicDNS y HTTPS (*DNS → Enable HTTPS*) | **Prendidos** |
| Tailnet Lock | **No** se usa (riesgo aceptado, ADR 009 sección 2). |

(comprobar en la PC)

> [!IMPORTANT]
> Si el plan **no** tiene aprobación manual de dispositivos y de usuarios, **no se sigue**. Hay que hablarlo con el dueño y con quien revisa la seguridad antes.

## Paso 2: pegar la política de acceso

La política es la que está en la **sección 3 del ADR 009**. Es un bloque de texto (`tagOwners`, `grants`, `ssh`, `nodeAttrs`, `tests`).

1. En la consola, abrir **Access controls** (el editor de la política). (comprobar en la PC)
2. Reemplazar **todo** el contenido que viene por defecto. El que trae Tailscale permite todo entre todos y puede traer reglas de SSH o de Funnel: **nada de eso tiene que quedar**.
3. Copiar el bloque de la sección 3 del ADR, **sin** las líneas de explicación de fuera del bloque.
4. Reemplazar los correos de ejemplo (`dueno@example.com`, `encargado@example.com`) por las cuentas **reales** del dueño y del encargado. Cada uno con su cuenta.
5. Guardar. Tailscale **no deja guardar** la política si alguna de sus pruebas (`tests`) falla. Eso es a propósito.

Qué tiene que quedar sí o sí:

- Solo los dos usuarios reales llegan a la PC (`tag:kiosco`) y **solo al puerto 443**.
- No hay ninguna regla con la PC como origen: la PC no inicia conexiones a nadie.
- No hay `ssh` (la lista vacía), no hay `funnel`, no hay `autoApprovers` y no hay "autogroup:internet" (exit node).
- La etiqueta `tag:kiosco` la puede poner solo el administrador del tailnet.

> [!NOTE]
> Si el editor no acepta el usuario como destino en la **tercera** prueba (la de "la PC no llega a los celulares"), se borra esa prueba. La regla sigue valiendo porque no hay ningún permiso con la PC como origen. Anotalo. (comprobar en la PC)

## Paso 3: invitar al encargado como Miembro

1. En la consola, **Users**, invitar al correo del encargado. (comprobar en la PC)
2. Elegir el rol **Miembro**. **Nunca** Administrador: el único administrador es el dueño.
3. Que el encargado acepte la invitación y entre **con su propia cuenta**, con su verificación en dos pasos. Vos no le pedís la contraseña.

Con la cuenta de Miembro, el encargado no puede aprobar equipos ni editar la política. Eso se comprueba en la prueba de la guía (sección de verificación, ADR 009 sección 12).

## Paso 4: dar de alta la PC del kiosco (administrador de Windows)

Todo esto se hace con la **sesión del administrador de Windows**, nunca con el usuario del día a día (ese no es administrador y lo usan los empleados).

1. Instalar Tailscale desde la **página oficial**. Antes de correrlo, verificar la firma: clic derecho sobre el instalador, *Propiedades → Firmas digitales*, y que diga Tailscale. (comprobar en la PC)
2. Entrar a Tailscale con la cuenta del **dueño**. El dueño escribe su contraseña y su segundo paso, nadie más. (comprobar en la PC)
3. En la consola del tailnet, **aprobar** la PC. (comprobar en la PC)
4. Ponerle el **nombre neutro**, por ejemplo `srv-01`. **Nunca** el nombre del negocio: los nombres de los certificados quedan en registros públicos.
5. Agregarle la etiqueta **`tag:kiosco`** (*Machines → … → Edit ACL tags*). (comprobar en la PC)
6. Revisar que diga **"Expiry disabled"**. Si no, *Disable key expiry*. La PC no puede quedar afuera sola.
7. **Cerrar la sesión de la cuenta del dueño en el navegador de la PC**, y en cualquier ventana que haya quedado abierta. La PC la comparten los empleados.

> [!TIP]
> **Alternativa sin abrir la cuenta del dueño en la PC:** el dueño genera desde su celular una **clave de un solo uso**, ya etiquetada con `tag:kiosco` y de vencimiento corto, y con esa clave se da de alta la PC. (comprobar en la PC)

## Paso 5: prender el modo seguro y el acceso (`.env` y después script)

Hay un script que hace todo lo de la PC: `deploy\windows\tailscale-setup.ps1`. Se corre **como el mismo administrador de Windows que instaló Tailscale**.

> [!IMPORTANT]
> **El `.env` va antes que el script.** El script no arranca si el `.env` no existe, si `REMOTE_ENABLED` no es `true` o si `REMOTE_HOST` no es igual al nombre de Tailscale de la PC. Se niega y no cambia nada.

### 5.1. Poner los valores en el `.env` (primero)

En `C:\kiosco\app\.env`, solo estas cuatro variables (las demás no se tocan acá):

```ini
REMOTE_ENABLED=true
REMOTE_HOST=srv-01.tailXXXX.ts.net
REMOTE_BIND=127.0.0.1
REMOTE_PORT=3001
```

- `REMOTE_HOST` es el nombre que muestra Tailscale para la PC (el `DNSName`): en **minúsculas**, **sin** `https://` y **sin** el punto del final. Las `X` son las del tailnet: no se copia el ejemplo. Se ve con `tailscale status --json`, en la línea `DNSName`. (comprobar en la PC)
- `REMOTE_BIND` tiene que ser `127.0.0.1`. Si no, el script se niega.

### 5.2. Correr el script

Abrí PowerShell **como administrador** (guía 06, paso 2), parado en `C:\kiosco\app`, y con el `.env` ya escrito (paso 5.1):

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\tailscale-setup.ps1
```

Lo que hace el script, **en este orden**:

1. **Revisa antes de tocar nada.** Si algo no está bien, se niega y no cambia nada:
   - Usa **solo** `C:\Program Files\Tailscale\tailscale.exe`, y solo si su firma es válida y de **Tailscale Inc.**
   - Exige el `.env` con `REMOTE_ENABLED=true` y con `REMOTE_HOST` igual al nombre de Tailscale de la PC.
   - Si ya hay algo publicado con `tailscale serve` distinto de lo esperado, se niega. **No lo borra**: hay que revisarlo y correr `tailscale serve reset` a mano (paso 9), y después volver a correr el script.
2. **Aplica la configuración de la PC**, con todo lo prohibido apagado: sin SSH, sin salida por otro equipo (exit node), sin rutas anunciadas, sin interfaz web, sin informe de la PC a la consola. Prende el **modo desatendido**, así Tailscale sigue andando aunque nadie inicie sesión, y solo el administrador puede cambiarlo.
   - `--auto-update=true`: Tailscale se actualiza solo, porque es lo único de la PC conectado a internet.
   - `--remote-config=false`: **requisito**. La configuración de la PC no se puede cambiar desde la consola de Tailscale.
   - `--accept-dns=false` **no** se aplica. Solo se agrega si la prueba de la máquina virtual (ADR 009, sección 12) lo aprueba.
3. **Publica** la puerta **remota** de la API en el puerto 443 con HTTPS: `tailscale serve --bg --https=443 http://127.0.0.1:3001`. Nunca la puerta local (3000), nunca `funnel`.
4. **Valida** lo que quedó. Si la validación final falla, **apaga lo publicado** y sale con error: no deja nada a medias. Lo que controla:
   - Que el 443 sea el **único** puerto publicado, con la ruta `/` y nada más.
   - Que no haya reenvío de TCP ni Funnel.
   - Que las preferencias de Tailscale estén como tienen que estar.
   - Que el nombre de la PC sea igual a `REMOTE_HOST`, y que `REMOTE_ENABLED` sea `true`.
5. Del `.env` solo lee las variables `REMOTE_*`. No muestra nada más.

Después, reiniciar el servicio para que la API tome el `.env`:

```powershell
Restart-Service kiosco-api
```

> [!WARNING]
> El script no toca el firewall de Windows, a propósito. Si cambia el nombre de la PC en la consola de Tailscale, cambia el `REMOTE_HOST`: hay que actualizarlo en el `.env` y reiniciar el servicio. Si no, desde afuera se ve `HOST_NOT_ALLOWED`. (comprobar en la PC)

### 5.3. Qué tiene que dar la PC

Como administrador, después del script:

```powershell
tailscale serve status
tailscale debug prefs
```

En `tailscale serve status` tiene que aparecer **solo** el 443 con HTTPS, y la ruta `/` apuntando a `http://127.0.0.1:3001`.

En `tailscale debug prefs` tienen que estar estos valores:

| Preferencia | Valor |
|---|---|
| `RunSSH` | `false` |
| `RouteAll` | `false` |
| `ForceDaemon` | `true` (modo desatendido) |
| `AdvertiseRoutes` | vacío |
| `ExitNodeID` | vacío |
| `RunWebClient` | `false` |
| `ShieldsUp` | `false` |

Y `remote-config` en `false`: la configuración de la PC no se cambia desde la consola de Tailscale. (comprobar en la PC)

Y con el **usuario del día a día** (no administrador), estos comandos tienen que **fallar** (la PC está en modo desatendido): `tailscale down`, `tailscale logout`, `tailscale funnel 443`, `tailscale serve reset`. El acceso remoto tiene que seguir andando después. (comprobar en la PC)

## Paso 6: nunca `tailscale funnel`

> [!CAUTION]
> **Nunca** correr `tailscale funnel`, ni siquiera para probar. Funnel publica el sistema en internet para cualquiera. Hay tres barreras: la política no da el permiso `funnel`; el script se niega si ve Funnel; y la API rechaza los pedidos que vienen por Funnel.
>
> Para comprobar que no hay nada publicado: `tailscale funnel status`. Tiene que decir que no hay nada publicado. (comprobar en la PC)

## Paso 7: firewall de Windows

Al instalarse, Tailscale crea una regla llamada **`Tailscale-In`**, que deja entrar **todo** lo que llega por su IP (`100.x`). Eso significa:

- La regla del puerto 3000 de `firewall.ps1` (guía 06) **sigue sirviendo para el WiFi del local**, pero **no frena nada** de lo que llega por Tailscale.
- Lo que sí frena lo que llega por Tailscale es: la **política** (paso 2), que lo que escucha solo en `localhost` no se alcanza desde otra IP, y la API.

Para verlo (opcional):

```powershell
Get-NetFirewallRule -DisplayName 'Tailscale-In' | Get-NetFirewallAddressFilter
```

**No** agregar una regla de bloqueo de `100.64.0.0/10` sin probarla antes en la máquina virtual con el celular: si corta el acceso, se pierde el remoto. (comprobar en la PC)

## Paso 8: apagar UPnP en el router

Tailscale puede abrir un puerto en el router por UPnP para conectarse directo. No expone el sistema, pero el kiosco no tiene que abrir puertos (NF-14). Por eso conviene apagarlo.

1. Entrar a la configuración del router (la dirección y el usuario de administrador que dio el cliente, guía 13).
2. Buscar **UPnP** (suele estar en *Avanzado* o *Red*) y apagarlo. (comprobar en la PC, depende del modelo de router)
3. Si no se tiene acceso al router, anotarlo en la lista de datos del cliente y seguir. No pasa nada grave: el sistema no queda expuesto.

> [!NOTE]
> Con UPnP apagado, el celular puede seguir llegando (quizás por relevo de Tailscale). Hay que comprobarlo. (comprobar en la PC)

## Paso 9: cómo apagar todo de nuevo

Sirve si hay un problema, o si el dueño decide dejar de usarlo.

1. **Apagar la puerta remota de la API:** en el `.env`, `REMOTE_ENABLED=false`, y `Restart-Service kiosco-api`. La puerta remota deja de escuchar.
2. **Quitar la publicación** (como administrador): `tailscale serve reset`.
3. **Si es definitivo:** en la consola, quitar la PC y los celulares (*Machines → … → Remove*), y desinstalar Tailscale de la PC.

La venta **no se entera** en ningún caso: el mostrador y las tablets usan la puerta local.

## Paso 10: aprobar los celulares

Cuando los celulares del dueño y del encargado instalen la app (manual, guía 40), cada uno entra con **su** cuenta. Llegan a la consola como "esperando aprobación".

- Aprobar **solo** los dos celulares que el dueño reconoce.
- **No** aprobar otros equipos de esas personas (notebook, tablet). La regla es **por persona, no por equipo**: cualquier equipo aprobado de esa persona llega a la PC.
- **Nunca** aprobar un equipo que no se reconoce.
- No se le pone etiqueta a los celulares: perderían la identidad y la auditoría no sabría de quién es cada uno.

(comprobar en la PC)

## Paso 11: verificación

La verificación completa está en la sección 12 del ADR 009. Como mínimo, antes de dejarlo prendido:

- Desde el celular del dueño, con datos móviles (sin el WiFi del local), abrir `https://srv-01.tailXXXX.ts.net`: carga la pantalla de entrada.
- Entrar, ver un reporte, cambiar un precio (funciona) e intentar abrir la caja (rechazado, con el aviso).
- Reiniciar la PC **sin iniciar sesión**: desde afuera, la pantalla vuelve a cargar sola.
- Puertos: desde el celular, `:3000`, `:3001`, `:5432`, `:445`, `:3389` y `:5985` **no** responden.
- Desconectar internet del local: el mostrador sigue vendiendo; desde afuera no carga; al volver internet, desde afuera vuelve a cargar sin tocar nada.

Si algo falla, se apaga (paso 9) y se arregla antes de dejarlo prendido. (comprobar en la PC)

## Listo cuando

- [ ] El dueño eligió el plan y se confirmó la aprobación manual de dispositivos y de usuarios.
- [ ] El tailnet tiene la aprobación prendida, 180 días para los celulares, MagicDNS y HTTPS.
- [ ] La política se guardó con sus pruebas, con las cuentas reales.
- [ ] El encargado está invitado como **Miembro** y entró con su cuenta.
- [ ] La PC tiene el nombre neutro, la etiqueta `tag:kiosco` y dice "Expiry disabled".
- [ ] La sesión del dueño quedó cerrada en el navegador de la PC.
- [ ] `tailscale-setup.ps1` salió sin error, y `tailscale funnel status` no muestra nada publicado.
- [ ] `tailscale debug prefs` da los valores del paso 5.3.
- [ ] `UPnP` está apagado en el router, o quedó anotado que no se tiene acceso.
- [ ] Los dos celulares están aprobados (y no hay otros equipos aprobados).
- [ ] Se hizo la verificación del paso 11.

Siguiente: volver al [resumen de la instalación](README.md) o a la [guía 13, datos del cliente](13-datos-del-cliente.md).
