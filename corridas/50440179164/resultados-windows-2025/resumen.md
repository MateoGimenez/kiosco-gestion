## Instalador en Microsoft Windows Server 2025 Datacenter (grupo A)

Pasaron **2**, fallaron **3**, no se pudieron probar **1**. Duración total: 20.2 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| 1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno) | paso | 2.1 | 4 | 26 verificaciones correctas / Notas: Clics del camino normal: 4 (doble clic en el .exe + Instalar + pregunta de Windows [no aparece en el runner, se cuenta igual] + Listo). Opciones avanzadas: 2 clics aparte.; Edge en modo aplicación abrió: True / 8 capturas |
| 3. Primer uso por la API y datos de ejemplo | paso | 0.3 |  | 15 verificaciones correctas / Notas: No se pudo instalar playwright-core: solo hay la captura inicial del asistente. / 2 capturas |
| 4. Actualización con datos cargados y vuelta atrás | fallo | 5.4 |  | Fallaron: instalacion.json tiene la versión nueva y fase LISTA (version=0.1.1 esperada=0.1.1               ); Quedó la copia previa a actualizar (actualizacion\kiosco.dump); Con la migración que falla: resultado UPDATE_ROLLED_BACK (estado=corriendo codigo= código de salida 0); Después de la vuelta atrás, instalacion.json tiene la versión anterior y fase LISTA (version=0.1.1 fase=LISTA) / Notas: Versión instalada 0.1.0; nueva 0.1.1               ; rota 0.1.2                |
| 5. Servicio detenido: Reparar y pantallas del lanzador | fallo | 0.2 |  | Fallaron: Descriptor de seguridad de la tarea \Kiosco\Reparar (sddl=); La tarea Reparar corre como SYSTEM sin disparadores (usuario=SYSTEM); Descriptor de seguridad de la tarea \Kiosco\Informe (sddl=); La tarea Informe corre como SYSTEM sin disparadores (usuario=SYSTEM) / Notas: Texto del lanzador a los 65 s: Kiosco no está respondiendo / Tus datos están guardados. Tocá Reparar: tarda uno o dos minutos. / Reparar / Reintentar / Guardar informe para soporte / Kiosco / System Menu Bar / System / Minimize / Maximize / Close / 10 capturas |
| 6. Desinstalar conservando los datos y volver a instalar | fallo | 0 |  | Fallaron: Reinstalar en silencio termina bien (código 0, progreso ok) (código 14 estado ?); Después de reinstalar, health ok; El dueño sigue entrando con su contraseña (estado 0); needsSetup sigue en false (no pide el asistente) / Notas: Se reinstala con KioscoSetup.exe (versión que había: 0.1.1) / 1 capturas |
| 7. Informe para soporte sin secretos | no se pudo probar | 0.1 |  | No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo). / Notas: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario. |

### Verificaciones por escenario

**1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno)** - paso

- OK: Opciones avanzadas se cierra con Cancelar antes de seguir
- NOTA: Clics del camino normal: 4 (doble clic en el .exe + Instalar + pregunta de Windows [no aparece en el runner, se cuenta igual] + Listo). Opciones avanzadas: 2 clics aparte.
- OK: El asistente real llegó a la página final
- OK: Páginas de progreso vistas: pasos 1 a 4
- OK: Se abrió el lanzador al tocar Listo con "Abrir Kiosco" (casilla: desconocido)
- NOTA: Edge en modo aplicación abrió: True
- OK: Clics <= 5
- OK: Menos de 5 minutos hasta que /api/health responde y el asistente de primer uso está disponible
- OK: instalacion.json: fase LISTA
- OK: GET /api/health responde ok
- OK: GET /api/setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo con NT SERVICE\kiosco-db (sc.exe qc)
- OK: Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (sc.exe qc)
- OK: Eligió otro puerto para la API (no 3700)
- OK: Eligió otro puerto para la base (no 5491)
- OK: El proceso que ocupaba 3700 y 5491 sigue vivo (no se le tocó nada)
- OK: El PostgreSQL ajeno (postgresql-x64-17) sigue corriendo
- OK: El PostgreSQL ajeno conserva su marcador en el puerto 5432
- OK: El PostgreSQL ajeno sigue en su puerto y el de Kiosco es otro
- OK: No se agregó nada al PATH (máquina ni usuario)
- OK: ACL de config: sin herencia y Usuarios no leen
- OK: ACL de secretos: sin herencia y Usuarios no leen
- OK: ACL de db: sin herencia y Usuarios no leen
- OK: ACL de config\kiosco.env: Usuarios no leen
- OK: ACL de ProgramData\Kiosco: Usuarios solo atraviesan (no listan)
- OK: Usuario estándar de Windows: NO puede leer secretos, config, db ni listar ProgramData\Kiosco
- OK: Usuario estándar de Windows: SÍ puede leer estado\instalacion.json
- OK: Usuario estándar de Windows: no puede escribir en Program Files\Kiosco

**3. Primer uso por la API y datos de ejemplo** - paso

- NOTA: No se pudo instalar playwright-core: solo hay la captura inicial del asistente.
- OK: setup/status antes: needsSetup true y fromThisPc true
- OK: Primer uso: backup-key, complete (201) y queda la sesión de dueño
- OK: setup/status después: needsSetup false
- OK: El dueño puede volver a entrar con usuario y contraseña (login 200)
- OK: Completar el asistente por segunda vez responde 404
- OK: demo/start devuelve una URL
- OK: La URL del ejemplo responde /api/health
- OK: El puerto del ejemplo es distinto al de la API real
- OK: El ejemplo dice isDemo true
- OK: El login de ejemplo (usuario de ejemplo) entra
- OK: Se creó un producto en el ejemplo
- OK: El producto del ejemplo SÍ está en el ejemplo
- OK: El producto del ejemplo NO aparece en la base real
- OK: La venta del ejemplo no suma ventas en la base real
- OK: El ejemplo no reconoce la sesión real (otra cookie y otro host)

**4. Actualización con datos cargados y vuelta atrás** - fallo

- NOTA: Versión instalada 0.1.0; nueva 0.1.1               ; rota 0.1.2               
- OK: Actualización a la versión nueva: el instalador termina con código 0
- OK: progreso.json dice ok
- FALLA: instalacion.json tiene la versión nueva y fase LISTA (version=0.1.1 esperada=0.1.1               )
- OK: GET /api/health ok después de actualizar
- OK: La actualización no abrió ventanas ni preguntó nada (modo silencioso)
- OK: El dueño sigue entrando con su contraseña
- OK: needsSetup sigue en false (no pide el asistente)
- OK: El producto cargado sigue estando
- OK: La cantidad de ventas es la misma
- OK: Mismos puertos (API y base)
- OK: Mismos secretos (secretos.json idéntico)
- FALLA: Quedó la copia previa a actualizar (actualizacion\kiosco.dump)
- FALLA: Con la migración que falla: resultado UPDATE_ROLLED_BACK (estado=corriendo codigo= código de salida 0)
- FALLA: Después de la vuelta atrás, instalacion.json tiene la versión anterior y fase LISTA (version=0.1.1 fase=LISTA)
- OK: La versión anterior abre (health ok)
- OK: El dueño sigue entrando con su contraseña
- OK: needsSetup sigue en false (no pide el asistente)
- OK: El producto cargado sigue estando
- OK: La cantidad de ventas es la misma
- OK: Mismos puertos (API y base)
- OK: Mismos secretos (secretos.json idéntico)
- OK: No quedó la base kiosco_fallida

**5. Servicio detenido: Reparar y pantallas del lanzador** - fallo

- OK: Con kiosco-api detenido, /api/health no responde
- OK: schtasks /run /tn \Kiosco\Reparar se acepta
- OK: reparacion.json termina con estado ok
- OK: Después de Reparar, health ok
- FALLA: Descriptor de seguridad de la tarea \Kiosco\Reparar (sddl=)
- FALLA: La tarea Reparar corre como SYSTEM sin disparadores (usuario=SYSTEM)
- FALLA: Descriptor de seguridad de la tarea \Kiosco\Informe (sddl=)
- FALLA: La tarea Informe corre como SYSTEM sin disparadores (usuario=SYSTEM)
- OK: Usuario estándar: schtasks /change falla (no puede modificar la tarea)
- OK: Usuario estándar: schtasks /run funciona (puede ejecutarla)
- OK: La reparación pedida por el usuario estándar termina ok
- OK: Kiosco.exe --captura= generó las 9 pantallas
- NOTA: Texto del lanzador a los 65 s: Kiosco no está respondiendo / Tus datos están guardados. Tocá Reparar: tarda uno o dos minutos. / Reparar / Reintentar / Guardar informe para soporte / Kiosco / System Menu Bar / System / Minimize / Maximize / Close
- OK: A los 65 s el lanzador muestra la pantalla de problema (Reparar / Reintentar / informe)

**6. Desinstalar conservando los datos y volver a instalar** - fallo

- OK: La pregunta de desinstalación tiene las dos casillas
- OK: Las dos casillas están sin marcar
- OK: Al cancelar no se desinstaló nada (servicios y health siguen)
- OK: unins000.exe /VERYSILENT termina
- OK: Se fueron los servicios kiosco-api y kiosco-db
- OK: Se fueron las tareas programadas \Kiosco\*
- OK: Se fue la regla de firewall
- OK: Se fue Program Files\Kiosco
- OK: Se fueron los accesos directos
- OK: Quedó ProgramData\Kiosco con los datos y los secretos
- OK: Quedó C:\KioscoCopias
- OK: El PostgreSQL ajeno no se tocó al desinstalar
- NOTA: Se reinstala con KioscoSetup.exe (versión que había: 0.1.1)
- FALLA: Reinstalar en silencio termina bien (código 0, progreso ok) (código 14 estado ?)
- FALLA: Después de reinstalar, health ok
- FALLA: El dueño sigue entrando con su contraseña (estado 0)
- FALLA: needsSetup sigue en false (no pide el asistente)
- OK: Mismos puertos (API y base)
- OK: Mismos secretos (secretos.json idéntico)

**7. Informe para soporte sin secretos** - no se pudo probar

- NOTA: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.
- ERROR: No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).
