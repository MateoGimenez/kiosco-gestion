## Instalador en Microsoft Windows Server 2022 Datacenter (grupo B)

Pasaron **3**, fallaron **0**, no se pudieron probar **0**. Duración total: 8.5 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| B1. Usuario de Windows con espacios y acentos | paso | 2.8 |  | 13 verificaciones correctas / Notas: Usuario de Windows de prueba: "José Pérez Ñandú" (administrador, contraseña al azar); Rutas del usuario: TEMP=C:\Users\JOSPRE~1\AppData\Local\Temp (nombre largo C:\Users\José Pérez Ñandú\AppData\Local\Temp) ESCRITORIO=C:\Users\José Pérez Ñandú\Desktop. El nombre corto 8.3 es normal en Windows. / 1 capturas |
| B2. Carpeta okupada (FOLDER_NOT_SAFE) | paso | 2.7 |  | 18 verificaciones correctas / Notas: Creación por el usuario estándar: creada=True ; Creación de C:\KioscoCopias por el usuario estándar: creada=True  |
| B3. Instalación interrumpida y vuelta a ejecutar | paso | 1.7 |  | 9 verificaciones correctas / Notas: Se corta la instalación en paso 2 (32%): Preparando la base de datos (paso 2 de 4); Después de cortar: instalacion.json fase=COPIANDO, progreso estado=corriendo; El lanzador abrio pero cerro tan rapido (la API ya respondia) que no se alcanzo a capturar su ventana.; Segunda ejecución por la interfaz: 4 clics, texto de bienvenida: Bienvenido a Kiosco / La instalación anterior quedó a medias. Tus datos están a salvo. Tocá Continuar para terminarla. Windows te va a pedir permiso: tocá Sí. / Continuar / Cancelar / Kiosco / System Menu Bar / System / Minimize / Ma… |

### Verificaciones por escenario

**B1. Usuario de Windows con espacios y acentos** - paso

- NOTA: Usuario de Windows de prueba: "José Pérez Ñandú" (administrador, contraseña al azar)
- NOTA: Rutas del usuario: TEMP=C:\Users\JOSPRE~1\AppData\Local\Temp (nombre largo C:\Users\José Pérez Ñandú\AppData\Local\Temp) ESCRITORIO=C:\Users\José Pérez Ñandú\Desktop. El nombre corto 8.3 es normal en Windows.
- OK: %TEMP% (nombre largo) tiene espacios y acentos
- OK: %LOCALAPPDATA% (nombre largo) tiene espacios y acentos
- OK: El escritorio del usuario tiene espacios y acentos
- OK: La instalación como ese usuario termina con código 0
- OK: progreso.json dice ok (runId acentos)
- OK: GET /api/health ok
- OK: instalacion.json: fase LISTA
- OK: setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo con NT SERVICE\kiosco-db
- OK: Servicio kiosco-api corriendo con NT SERVICE\kiosco-api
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

**B3. Instalación interrumpida y vuelta a ejecutar** - paso

- OK: La instalación llegó al paso 2 (según progreso.json)
- NOTA: Se corta la instalación en paso 2 (32%): Preparando la base de datos (paso 2 de 4)
- NOTA: Después de cortar: instalacion.json fase=COPIANDO, progreso estado=corriendo
- OK: Quedó marcada como incompleta (no LISTA)
- NOTA: El lanzador abrio pero cerro tan rapido (la API ya respondia) que no se alcanzo a capturar su ventana.
- NOTA: Segunda ejecución por la interfaz: 4 clics, texto de bienvenida: Bienvenido a Kiosco / La instalación anterior quedó a medias. Tus datos están a salvo. Tocá Continuar para terminarla. Windows te va a pedir permiso: tocá Sí. / Continuar / Cancelar / Kiosco / System Menu Bar / System / Minimize / Maximize / Close
- OK: La segunda ejecución por la interfaz llegó al final sin pedir nada más que Continuar
- OK: GET /api/health ok
- OK: instalacion.json: fase LISTA
- OK: progreso.json dice ok
- OK: setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo
- OK: Servicio kiosco-api corriendo
