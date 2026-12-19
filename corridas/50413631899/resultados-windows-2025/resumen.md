## Instalador en Microsoft Windows Server 2025 Datacenter (grupo A)

Pasaron **0**, fallaron **1**, no se pudieron probar **5**. Duración total: 0.9 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| 1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno) | fallo | 0.8 | 1 | Fallaron: El asistente real llegó a la página final (No se encontro el boton "Instalar" en la bienvenida. Texto de la ventana: No pudimos terminar / Esto fue lo que pasó. / Guardar informe para soporte / Encontramos una carpeta de Kiosco que no creó este instalador. Por seguridad no seguimos. No se cambió nada. Llamá a soporte. / Cerrar / Kiosco / System Menu Bar / System / Minimize / Maximize / Close); Menos de 5 minutos hasta que /api/health responde y el asistente de primer uso está disponible (minutos=); instalacion.json: fase LISTA (fase=?); GET /api/health responde ok (puerto 0); GET /ap… |
| 3. Primer uso por la API y datos de ejemplo | no se pudo probar | 0 |  | No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo). / Notas: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario. |
| 4. Actualización con datos cargados y vuelta atrás | no se pudo probar | 0 |  | No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo). / Notas: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario. |
| 5. Servicio detenido: Reparar y pantallas del lanzador | no se pudo probar | 0 |  | No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo). / Notas: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario. |
| 6. Desinstalar conservando los datos y volver a instalar | no se pudo probar | 0 |  | No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo). / Notas: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario. |
| 7. Informe para soporte sin secretos | no se pudo probar | 0 |  | No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo). / Notas: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario. |

### Verificaciones por escenario

**1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno)** - fallo

- NOTA: No se pudo abrir "Opciones avanzadas" desde la bienvenida (UI Automation no ve el vinculo y los clics estimados no lo abrieron).
- NOTA: Clics del camino normal: 1 (doble clic en el .exe + Instalar + pregunta de Windows [no aparece en el runner, se cuenta igual] + Listo). Opciones avanzadas: 0 clics aparte.
- FALLA: El asistente real llegó a la página final (No se encontro el boton "Instalar" en la bienvenida. Texto de la ventana: No pudimos terminar / Esto fue lo que pasó. / Guardar informe para soporte / Encontramos una carpeta de Kiosco que no creó este instalador. Por seguridad no seguimos. No se cambió nada. Llamá a soporte. / Cerrar / Kiosco / System Menu Bar / System / Minimize / Maximize / Close)
- OK: Clics <= 5
- FALLA: Menos de 5 minutos hasta que /api/health responde y el asistente de primer uso está disponible (minutos=)
- FALLA: instalacion.json: fase LISTA (fase=?)
- FALLA: GET /api/health responde ok (puerto 0)
- FALLA: GET /api/setup/status: needsSetup true
- FALLA: Servicio kiosco-db corriendo con NT SERVICE\kiosco-db (sc.exe qc) (estado= cuenta=)
- FALLA: Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (sc.exe qc) (estado= cuenta=)
- FALLA: Eligió otro puerto para la API (no 3700) (api=0)
- FALLA: Eligió otro puerto para la base (no 5491) (base=0)
- OK: El proceso que ocupaba 3700 y 5491 sigue vivo (no se le tocó nada)
- OK: El PostgreSQL ajeno (postgresql-x64-17) sigue corriendo
- OK: El PostgreSQL ajeno conserva su marcador en el puerto 5432
- OK: El PostgreSQL ajeno sigue en su puerto y el de Kiosco es otro
- OK: No se agregó nada al PATH (máquina ni usuario)
- FALLA: ACL de config: sin herencia y Usuarios no leen (lee=False sinHerencia=False )
- FALLA: ACL de secretos: sin herencia y Usuarios no leen (lee=False sinHerencia=False )
- FALLA: ACL de db: sin herencia y Usuarios no leen (lee=False sinHerencia=False )
- OK: ACL de config\kiosco.env: Usuarios no leen
- FALLA: ACL de ProgramData\Kiosco: Usuarios solo atraviesan (no listan)
- NOTA: No se pudo probar con un usuario estándar de Windows: Cannot validate argument on parameter 'Description'. The character length of the 54 argument is too long. Shorten the character length of the argument so it is fewer than or equal to "48" characters, and then try the command again.

**3. Primer uso por la API y datos de ejemplo** - no se pudo probar

- NOTA: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.
- ERROR: No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).

**4. Actualización con datos cargados y vuelta atrás** - no se pudo probar

- NOTA: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.
- ERROR: No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).

**5. Servicio detenido: Reparar y pantallas del lanzador** - no se pudo probar

- NOTA: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.
- ERROR: No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).

**6. Desinstalar conservando los datos y volver a instalar** - no se pudo probar

- NOTA: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.
- ERROR: No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).

**7. Informe para soporte sin secretos** - no se pudo probar

- NOTA: No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.
- ERROR: No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).
