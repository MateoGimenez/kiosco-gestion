## Instalador en Microsoft Windows Server 2022 Datacenter (grupo B)

Pasaron **0**, fallaron **3**, no se pudieron probar **0**. Duración total: 17 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| B1. Usuario de Windows con espacios y acentos | fallo | 2.3 |  | Fallaron: %TEMP% tiene espacios y acentos (C:\Users\JOSPRE~1\AppData\Local\Temp); progreso.json dice ok (runId acentos) (estado=corriendo error=-); GET /api/health ok (puerto 0); instalacion.json: fase LISTA; setup/status: needsSetup true; Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (estado= cuenta=) / Notas: Usuario de Windows de prueba: "José Pérez Ñandú" (administrador, contraseña al azar); Rutas del usuario: TEMP=C:\Users\JOSPRE~1\AppData\Local\Temp ESCRITORIO=C:\Users\José Pérez Ñandú\Desktop / 1 capturas |
| B2. Carpeta okupada (FOLDER_NOT_SAFE) | fallo | 7.3 |  | Fallaron: Carpeta creada por un usuario estándar: el instalador termina con el código de FOLDER_NOT_SAFE (11) (código 0 timeout=False); Carpeta creada por un usuario estándar: no se escribió nada en la carpeta okupada (antes [] después [actualizacion,backup-tmp,config,db,demo,estado,logs,restaurar,secretos,uploads]); Carpeta creada por un usuario estándar: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco; Carpeta creada por un usuario estándar: no se registró ningún servicio; Carpeta con escritura para Usuarios: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco; Carpeta con … |
| B3. Instalación interrumpida y vuelta a ejecutar | fallo | 7.2 |  | Fallaron: La instalación llegó al paso 2 (según progreso.json) |

### Verificaciones por escenario

**B1. Usuario de Windows con espacios y acentos** - fallo

- NOTA: Usuario de Windows de prueba: "José Pérez Ñandú" (administrador, contraseña al azar)
- NOTA: Rutas del usuario: TEMP=C:\Users\JOSPRE~1\AppData\Local\Temp ESCRITORIO=C:\Users\José Pérez Ñandú\Desktop
- FALLA: %TEMP% tiene espacios y acentos (C:\Users\JOSPRE~1\AppData\Local\Temp)
- OK: %LOCALAPPDATA% tiene espacios y acentos
- OK: El escritorio del usuario tiene espacios y acentos
- OK: La instalación como ese usuario termina con código 0
- FALLA: progreso.json dice ok (runId acentos) (estado=corriendo error=-)
- FALLA: GET /api/health ok (puerto 0)
- FALLA: instalacion.json: fase LISTA
- FALLA: setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo con NT SERVICE\kiosco-db
- FALLA: Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (estado= cuenta=)
- OK: Kiosco.exe --captura=abriendo como ese usuario genera la imagen
- OK: El informe de usuario se arma en su escritorio (con acentos)
- OK: El informe de usuario no contiene secretos

**B2. Carpeta okupada (FOLDER_NOT_SAFE)** - fallo

- NOTA: Creación por el usuario estándar: 
- FALLA: Carpeta creada por un usuario estándar: el instalador termina con el código de FOLDER_NOT_SAFE (11) (código 0 timeout=False)
- FALLA: Carpeta creada por un usuario estándar: no se escribió nada en la carpeta okupada (antes [] después [actualizacion,backup-tmp,config,db,demo,estado,logs,restaurar,secretos,uploads])
- FALLA: Carpeta creada por un usuario estándar: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- FALLA: Carpeta creada por un usuario estándar: no se registró ningún servicio
- OK: Carpeta con escritura para Usuarios: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: Carpeta con escritura para Usuarios: no se escribió nada en la carpeta okupada
- FALLA: Carpeta con escritura para Usuarios: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- FALLA: Carpeta con escritura para Usuarios: no se registró ningún servicio
- OK: Carpeta con un enlace (junction) adentro: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: Carpeta con un enlace (junction) adentro: no se escribió nada en la carpeta okupada
- FALLA: Carpeta con un enlace (junction) adentro: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- FALLA: Carpeta con un enlace (junction) adentro: no se registró ningún servicio
- NOTA: Creación de C:\KioscoCopias por el usuario estándar: 
- OK: C:\KioscoCopias creada por un usuario estándar: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: C:\KioscoCopias creada por un usuario estándar: no se escribió nada en la carpeta okupada
- FALLA: C:\KioscoCopias creada por un usuario estándar: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- FALLA: C:\KioscoCopias creada por un usuario estándar: no se registró ningún servicio

**B3. Instalación interrumpida y vuelta a ejecutar** - fallo

- FALLA: La instalación llegó al paso 2 (según progreso.json)
