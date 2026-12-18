# 01. Preparar la PC

Para: quien instala. Antes de instalar nada, dejá la PC lista. Son ajustes de Windows que el sistema necesita para arrancar solo y guardar bien las copias.

Necesitás: la cuenta de administrador de Windows y la PC conectada a internet.

## Requisitos de la PC

| Qué | Requisito | Cómo verlo |
|---|---|---|
| Sistema | Windows 10 u 11 de 64 bits, actualizado | Configuración > Sistema > Acerca de |
| Memoria | 8 GB | Mismo lugar, "RAM instalada" |
| Disco | Preferible SSD, con espacio libre (varios GB para las copias y las fotos) | Explorador de archivos, "Este equipo" |
| Red | WiFi o cable. La PC tiene que tener **IP fija** (guía 06) | `ipconfig` en PowerShell |
| Energía | Sin UPS por ahora. Se recomienda uno (guía 12) | — |

> [!NOTE]
> Los datos de la PC (edición de Windows, procesador, SSD, antivirus, si el usuario diario es administrador) se anotan en la [lista de datos del cliente](13-datos-del-cliente.md), punto 10.

## Con el instalador (camino principal)

El instalador hace esta guía solo. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `windows.timezone`: pone la zona horaria de Buenos Aires.
- `windows.region`: pone la región y el formato de Argentina.
- `windows.faststartup`: apaga el inicio rápido y la hibernación.
- `windows.sleep`: evita que la PC se suspenda cuando está enchufada.
- `windows.network`: marca la red del local como **Privada**.
- `windows.dailyuser`: crea el usuario del mostrador como **estándar**, o usa uno que ya exista.

**Lo que te pregunta:**

- Cuál es la conexión de red del local (si hay más de una) y la red que confirmás (subred).
- Si querés crear el usuario del mostrador (el nombre propuesto es `mostrador`), usar uno que ya exista o no crearlo.
- La clave del usuario del mostrador, dos veces. La elige el dueño en el momento. **No vence.**

**Lo que queda a mano:**

- Si el usuario que elegiste **ya existía** y es **administrador**, el instalador se detiene. Lo decide el dueño: no se lo saca de Administradores sin preguntar.
- Si el usuario ya existía, revisar a mano que su región sea "Español (Argentina)" (lista de control de la guía 08).
- Si Windows tiene un **reinicio pendiente**, el instalador lo avisa y te ofrece reiniciar. Después, volvés a correr el `.exe`.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve. Hace lo mismo, paso por paso.

### Paso 1: región e idioma

1. Configuración > Hora e idioma > Idioma y región.
2. En **País o región**, elegí **Argentina**. En el idioma de Windows, **Español (Argentina)**.
3. Esto hace que el Excel muestre `1.234,56` con coma decimal.

**Cómo verificar:** en PowerShell, `Get-Culture` tiene que mostrar `es-AR` en **Name**. (comprobar en la PC)

### Paso 2: zona horaria

1. Configuración > Hora e idioma > Fecha y hora.
2. Zona horaria: **(UTC-03:00) Buenos Aires**.

**Cómo verificar:** `Get-TimeZone` muestra `(UTC-03:00) Buenos Aires`. Si el reloj está mal, las copias y el "día de trabajo" salen mal. (comprobar en la PC)

### Paso 3: usuario del día a día: **estándar**, no administrador

1. Creá un usuario **estándar** para el mostrador (por ejemplo, `mostrador`). Configuración > Cuentas > Otros usuarios.
2. La contraseña de ese usuario la elige el dueño. **No vence**: es decisión del dueño. A mano, comprobá en la PC que la clave no tenga fecha de vencimiento **(a confirmar en la PC)**.
3. Ese usuario es el que usa **el personal** y el que tiene **Google Drive para escritorio** (guía 07).

**Por qué tiene que ser estándar:** los empleados usan **la misma sesión de Windows** para vender. Si esa cuenta fuera administradora, cualquiera del personal podría leer el archivo de configuración (con las claves de la base), la base entera y las copias en claro. Con el cifrado de las copias, esa protección no alcanza si la cuenta es administradora.

La cuenta de **administrador** queda solo para instalar, actualizar, restaurar y hacer la prueba mensual de las copias. Su contraseña no la sabe el personal.

> [!WARNING]
> Si hoy la PC se usa con una cuenta de administrador para el día a día, hablalo con el dueño **antes** de instalar: hay que crear el usuario estándar y pasar el trabajo a esa cuenta. Es el dato 10 de la [lista de datos del cliente](13-datos-del-cliente.md).

**Cómo verificar:** en Configuración > Cuentas > Otros usuarios, el usuario del mostrador figura como **Cuenta local** y con tipo **Estándar** (o "Usuario estándar"). (comprobar en la PC)

### Paso 4: inicio rápido de Windows, apagado

El **inicio rápido** hace que "Apagar" en realidad hiberne los servicios. Con eso, al prender la PC el servicio del sistema **no vuelve a arrancar** y las copias automáticas no se hacen bien.

Hay dos formas. Las dos quedan bien:

- **Con el script de instalación** (guía 06): `install-service.ps1 ... -DisableFastStartup`.
- **A mano**, en PowerShell como administrador:

  ```powershell
  powercfg /h off
  ```

  Esto apaga también la hibernación, que el kiosco no usa.

**Cómo verificar:** en Panel de control > Opciones de energía > "Elegir el comportamiento de los botones de inicio/apagado", la casilla **Activar inicio rápido** no aparece o está sin tildar. (comprobar en la PC)

> [!WARNING]
> Una **actualización de Windows** puede volver a activar el inicio rápido. Después de cada actualización grande de Windows, revisá este paso. El sistema hace un control cada 30 minutos de todos modos, pero conviene que quede bien.

### Paso 5: energía

Como la PC se apaga al cerrar el kiosco y se prende al abrir, lo que tiene que evitar es que se **suspenda** mientras está prendida.

1. Configuración > Sistema > Energía y batería.
2. Con la PC enchufada: **Pantalla** (apagar a los…) puede ser la que quieras, pero **Suspender** en **Nunca**.

(comprobar en la PC)

### Paso 6: red WiFi del local como "Privada"

El firewall del sistema solo deja entrar a las tablets desde una red marcada como **privada**.

1. Configuración > Red e Internet > WiFi > (la red del local) > Propiedades.
2. **Perfil de red**: **Privado**.

**Cómo verificar:** en PowerShell, `Get-NetConnectionProfile` muestra `NetworkCategory : Private` para la red del local. (comprobar en la PC)

### Paso 7: actualizar Windows

Antes de instalar, dejá Windows **actualizado** y sin reinicios pendientes. Es el punto de partida que pide el ADR.

## Listo cuando

- [ ] `Get-Culture` da `es-AR`.
- [ ] `Get-TimeZone` da `(UTC-03:00) Buenos Aires`.
- [ ] Existe el usuario del mostrador y es **estándar** (no administrador).
- [ ] El inicio rápido está apagado (`powercfg /h off` o la casilla).
- [ ] La PC no se suspende cuando está enchufada.
- [ ] La red del local figura como **Privada**.

Siguiente: [02. PostgreSQL 16](02-postgresql.md).
