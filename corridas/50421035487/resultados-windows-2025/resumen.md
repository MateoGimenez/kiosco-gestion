## Instalador en Microsoft Windows Server 2025 Datacenter (grupo A)

Pasaron **0**, fallaron **1**, no se pudieron probar **5**. Duración total: 18.5 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| 1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno) | fallo | 18.4 | 3 | Fallaron: El asistente real llegó a la página final (No llego a la pagina final del asistente en 14 minutos. progreso.json: estado corriendo, paso 4, error -); Menos de 5 minutos hasta que /api/health responde y el asistente de primer uso está disponible (minutos=); instalacion.json: fase LISTA (fase=INCOMPLETA); GET /api/health responde ok (puerto 0); GET /api/setup/status: needsSetup true; Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (sc.exe qc) (estado=Stopped cuenta=NT SERVICE\kiosco-api); Eligió otro puerto para la API (no 3700) (api=0) / Notas: Clics del camino normal: 3 (dobl… |
| 3. Primer uso por la API y datos de ejemplo | no se pudo probar | 0 |  | la instalación del escenario 1 no terminó |
| 4. Actualización con datos cargados y vuelta atrás | no se pudo probar | 0 |  | la instalación del escenario 1 no terminó |
| 5. Servicio detenido: Reparar y pantallas del lanzador | no se pudo probar | 0 |  | la instalación del escenario 1 no terminó |
| 6. Desinstalar conservando los datos y volver a instalar | no se pudo probar | 0 |  | la instalación del escenario 1 no terminó |
| 7. Informe para soporte sin secretos | no se pudo probar | 0 |  | la instalación del escenario 1 no terminó |

### Verificaciones por escenario

**1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno)** - fallo

- OK: Opciones avanzadas se cierra con Cancelar antes de seguir
- NOTA: Clics del camino normal: 3 (doble clic en el .exe + Instalar + pregunta de Windows [no aparece en el runner, se cuenta igual] + Listo). Opciones avanzadas: 2 clics aparte.
- FALLA: El asistente real llegó a la página final (No llego a la pagina final del asistente en 14 minutos. progreso.json: estado corriendo, paso 4, error -)
- OK: Clics <= 5
- FALLA: Menos de 5 minutos hasta que /api/health responde y el asistente de primer uso está disponible (minutos=)
- FALLA: instalacion.json: fase LISTA (fase=INCOMPLETA)
- FALLA: GET /api/health responde ok (puerto 0)
- FALLA: GET /api/setup/status: needsSetup true
- OK: Servicio kiosco-db corriendo con NT SERVICE\kiosco-db (sc.exe qc)
- FALLA: Servicio kiosco-api corriendo con NT SERVICE\kiosco-api (sc.exe qc) (estado=Stopped cuenta=NT SERVICE\kiosco-api)
- FALLA: Eligió otro puerto para la API (no 3700) (api=0)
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

**3. Primer uso por la API y datos de ejemplo** - no se pudo probar


**4. Actualización con datos cargados y vuelta atrás** - no se pudo probar


**5. Servicio detenido: Reparar y pantallas del lanzador** - no se pudo probar


**6. Desinstalar conservando los datos y volver a instalar** - no se pudo probar


**7. Informe para soporte sin secretos** - no se pudo probar

