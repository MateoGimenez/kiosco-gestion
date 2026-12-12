# 12. UPS y corte de luz

Para: quien instala, el dueño y el encargado.

## Recomendación de UPS

El sistema **no necesita** un UPS para funcionar, pero es muy recomendable (NF-18). El UPS (fuente de alimentación ininterrumpida) protege:

- La **PC** y el **disco**: un corte brusco puede dañar el disco o los archivos del sistema.
- Las **copias**: un corte a mitad de una copia puede dejarla incompleta (el sistema la descarta, pero se pierde esa copia).
- El **router** y el WiFi del local: sin ellos, las tablets no entran aunque la PC esté bien.

Al elegir uno:

- Un UPS de **línea interactiva** es suficiente para una PC de escritorio de oficina.
- La **autonomía** (cuántos minutos aguanta) la define el técnico según el consumo de la PC y del router. La lista de datos del cliente está en la [guía 13](13-datos-del-cliente.md), punto 14. **PENDIENTE:** el modelo y la autonomía del UPS, a definir con el cliente (comprobar en la PC).
- Si el UPS trae un programa para apagar la PC cuando se acaba la batería, se configura para que apague con margen. **(a consultar con el técnico)**.

> [!NOTE]
> Con o sin UPS, el sistema está pensado para **recuperarse solo** después de un corte (NF-18). El UPS reduce el riesgo, pero no es lo único que importa: ver la sección siguiente.

## Qué pasa cuando se corta la luz

El sistema está diseñado para que, después de un corte:

- **La base se recupera sola.** PostgreSQL usa su propio registro de cambios. Lo que ya estaba confirmado queda; lo que no, no existe.
- **El servicio arranca solo** cuando la PC vuelve a prender (después de la base). No hace falta iniciar sesión.
- **Una venta a mitad de cobro** queda **completa o no existe**. Nunca queda a medias.
- **Una copia a mitad de camino** no deja archivos a medias en `bases\`. El archivo parcial se borra al arrancar.
- **Una caja abierta de un día anterior** dispara un aviso al arrancar (lo ve quien entra; se puede seguir vendiendo).

## Qué hacer después de un corte

1. **Esperá** a que la PC termine de arrancar (unos 2 minutos). No la apagues de nuevo.
2. **Entrá** al sistema desde la PC o la tablet.
3. **Revisá la última venta** en **Ventas** antes de cobrar de nuevo algo que estaba en proceso. Si la venta ya está, **no la vuelvas a cargar**.
4. **Si aparece el aviso de caja de un día anterior**, seguí la [guía 23 del manual](../manual/23-caja-de-un-dia-anterior.md).
5. **Mirá el estado de las copias** (menú **Sistema**, opción **Copias**, o los avisos de arriba de la pantalla). Si la banda es roja y dice que la última copia falló o que las copias están frenadas, avisá al desarrollador: mientras tanto no se está guardando ninguna copia. Si el aviso es amarillo (la copia es vieja), se puede hacer una a mano (ver abajo).
6. **Si el sistema no responde:** en la PC, `Get-Service kiosco-api` tiene que estar en **Running**. Si no lo está, `Start-Service kiosco-api`. Si no arranca, mirá `C:\kiosco\data\logs` y avisá al desarrollador.

Para hacer una copia a mano después de un corte (como administrador, en `C:\kiosco\app`):

```powershell
npm run backup:now
```

## Qué NO hacer

- **No** vuelvas a cargar una venta que puede haber quedado guardada.
- **No** toques archivos en `C:\KioscoCopias` ni en `C:\kiosco\data`.
- **No** restaures una copia por tu cuenta: es un procedimiento de la [guía 10](10-restaurar-una-copia.md) y lo hace quien instaló el sistema.
- **No** apagues la PC a la fuerza si el servicio está arrancando: esperá unos minutos.

## Prevención

- Enchufá la PC y el router al UPS, si lo hay.
- Esperá a que Google Drive suba la copia del último cierre antes de apagar la PC (unos minutos; ver la [guía 38 del manual](../manual/38-copias-de-seguridad.md)).
- Si la luz se corta seguido, avisale al dueño para que consulte con el técnico.

## Listo cuando

- [ ] El dueño sabe qué mirar después de un corte (venta, caja, copias y servicio).
- [ ] Si hay UPS, está conectado a la PC y al router.
