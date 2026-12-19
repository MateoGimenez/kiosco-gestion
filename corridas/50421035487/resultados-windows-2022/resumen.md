## Instalador en Microsoft Windows Server 2022 Datacenter (grupo B)

Pasaron **1**, fallaron **2**, no se pudieron probar **0**. Duración total: 23.1 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| B1. Usuario de Windows con espacios y acentos | fallo | 3.7 |  | Fallaron: progreso.json dice ok (runId acentos) (estado=corriendo error=-); GET /api/health ok (puerto 0); instalacion.json: fase LISTA; setup/status: needsSetup true; Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (estado=Stopped cuenta=NT SERVICE\kiosco-api) / Notas: Usuario de Windows de prueba: "José Pérez Ñandú" (administrador, contraseña al azar); Rutas del usuario: TEMP=C:\Users\JOSPRE~1\AppData\Local\Temp (nombre largo C:\Users\José Pérez Ñandú\AppData\Local\Temp) ESCRITORIO=C:\Users\José Pérez Ñandú\Desktop. El nombre corto 8.3 es normal en Windows. / 1 capturas |
| B2. Carpeta okupada (FOLDER_NOT_SAFE) | paso | 2.5 |  | 18 verificaciones correctas / Notas: Creación por el usuario estándar: creada=True ; Creación de C:\KioscoCopias por el usuario estándar: creada=True  |
| B3. Instalación interrumpida y vuelta a ejecutar | fallo | 15.9 |  | Fallaron: La segunda ejecución (silenciosa) termina con código 0 (código 5); GET /api/health ok (puerto 0); instalacion.json: fase LISTA (fase=COPIANDO); progreso.json dice ok (estado=corriendo error=-); setup/status: needsSetup true; Servicio kiosco-api corriendo (estado=Stopped) / Notas: Se corta la instalación en paso 2 (32%): Preparando la base de datos (paso 2 de 4); Después de cortar: instalacion.json fase=COPIANDO, progreso estado=corriendo; No se pudo completar con la interfaz (No llego a la pagina final del asistente en 14 minutos. progreso.json: estado corriendo, paso 4, error -): se… |

### Verificaciones por escenario

**B1. Usuario de Windows con espacios y acentos** - fallo

- NOTA: Usuario de Windows de prueba: "José Pérez Ñandú" (administrador, contraseña al azar)
- NOTA: Rutas del usuario: TEMP=C:\Users\JOSPRE~1\AppData\Local\Temp (nombre largo C:\Users\José Pérez Ñandú\AppData\Local\Temp) ESCRITORIO=C:\Users\José Pérez Ñandú\Desktop. El nombre corto 8.3 es normal en Windows.
- OK: %TEMP% (nombre largo) tiene espacios y acentos
- OK: %LOCALAPPDATA% (nombre largo) tiene espacios y acentos
- OK: El escritorio del usuario tiene espacios y acentos
- OK: La instalación como ese usuario termina con código 0
- FALLA: progreso.json dice ok (runId acentos) (estado=corriendo error=-)
- FALLA: GET /api/health ok (puerto 0)
- FALLA: instalacion.json: fase LISTA
- FALLA: setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo con NT SERVICE\kiosco-db
- FALLA: Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (estado=Stopped cuenta=NT SERVICE\kiosco-api)
- OK: Kiosco.exe --captura=abriendo como ese usuario genera la imagen
- OK: El informe de usuario se arma en su escritorio (con acentos)
- OK: El informe de usuario no contiene secretos

**B2. Carpeta okupada (FOLDER_NOT_SAFE)** - paso

- NOTA: Creación por el usuario estándar: creada=True 
- OK: Carpeta creada por un usuario estándar: la carpeta quedó con el usuario estándar como dueño
- OK: Carpeta creada por un usuario estándar: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: Carpeta creada por un usuario estándar: no se escribió nada en la carpeta okupada
- OK: Carpeta creada por un usuario estándar: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- OK: Carpeta creada por un usuario estándar: no se registró ningún servicio
- OK: Carpeta con escritura para Usuarios: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: Carpeta con escritura para Usuarios: no se escribió nada en la carpeta okupada
- OK: Carpeta con escritura para Usuarios: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- OK: Carpeta con escritura para Usuarios: no se registró ningún servicio
- OK: Carpeta con un enlace (junction) adentro: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: Carpeta con un enlace (junction) adentro: no se escribió nada en la carpeta okupada
- OK: Carpeta con un enlace (junction) adentro: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- OK: Carpeta con un enlace (junction) adentro: no se registró ningún servicio
- NOTA: Creación de C:\KioscoCopias por el usuario estándar: creada=True 
- OK: C:\KioscoCopias creada por un usuario estándar: la carpeta quedó con el usuario estándar como dueño
- OK: C:\KioscoCopias creada por un usuario estándar: el instalador termina con el código de FOLDER_NOT_SAFE (11)
- OK: C:\KioscoCopias creada por un usuario estándar: no se escribió nada en la carpeta okupada
- OK: C:\KioscoCopias creada por un usuario estándar: no se creó secretos\ ni kiosco.env ni Program Files\Kiosco
- OK: C:\KioscoCopias creada por un usuario estándar: no se registró ningún servicio

**B3. Instalación interrumpida y vuelta a ejecutar** - fallo

- OK: La instalación llegó al paso 2 (según progreso.json)
- NOTA: Se corta la instalación en paso 2 (32%): Preparando la base de datos (paso 2 de 4)
- NOTA: Después de cortar: instalacion.json fase=COPIANDO, progreso estado=corriendo
- OK: Quedó marcada como incompleta (no LISTA)
- NOTA: No se pudo completar con la interfaz (No llego a la pagina final del asistente en 14 minutos. progreso.json: estado corriendo, paso 4, error -): se vuelve a ejecutar en silencio.
- FALLA: La segunda ejecución (silenciosa) termina con código 0 (código 5)
- FALLA: GET /api/health ok (puerto 0)
- FALLA: instalacion.json: fase LISTA (fase=COPIANDO)
- FALLA: progreso.json dice ok (estado=corriendo error=-)
- FALLA: setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo
- FALLA: Servicio kiosco-api corriendo (estado=Stopped)
