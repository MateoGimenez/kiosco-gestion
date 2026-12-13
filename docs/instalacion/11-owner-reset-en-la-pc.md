# 11. `owner:reset` en la PC

Para: el dueño, o quien administra la PC del kiosco. Es el procedimiento para **recuperar el acceso de dueño** cuando nadie puede entrar. Se hace **solo desde la consola de la PC**, nunca desde un celular ni desde afuera del local.

Para el uso del comando (las preguntas paso a paso), la guía del manual es la [guía 05](../manual/05-si-el-dueno-olvido-la-contrasena.md). Acá está lo que cambia en Windows.

## Qué necesitás

- Estar **frente a la PC** del kiosco.
- La **cuenta de administrador** de Windows (el comando lee el `.env`, que solo lo ven los administradores y el servicio).
- El **usuario del dueño** (por ejemplo, `dora.d`).
- Una **contraseña nueva** de al menos 8 caracteres.

## Pasos

1. Abrí **PowerShell como administrador** (Inicio > escribir `PowerShell` > clic derecho > **Ejecutar como administrador**).

2. Entrá a la carpeta del sistema y corré el comando:

   ```powershell
   cd C:\kiosco\app
   npm run owner:reset
   ```

3. Aparece el título: `Dueño del kiosco: crear o resetear la contraseña (se corre solo en la PC).`

4. Seguí las preguntas tal como dice la guía 05:
   - **Nombre de usuario del dueño:** escribilo y apretá Enter.
   - **Contraseña nueva** y **Repetí la contraseña:** no se ven al tipear. Es normal.
   - Si el usuario no existe, pide además el **nombre completo**.

5. Si sale bien, dice `Listo: se cambió la contraseña de "[usuario]". Sus sesiones abiertas se cerraron.` (o `Listo: se creó el dueño "[usuario]".`). Si el dueño estaba desactivado, dice además que se reactivó.

6. Entrá desde la PC o la tablet con el usuario y la contraseña nueva.

## Qué no hace

- **No** reinicia el servicio: no hace falta.
- **No** cambia a nadie que no sea dueño. Si el usuario existe y es encargado o empleado, el comando **no cambia nada** y lo dice.
- **No** guarda la contraseña en ningún archivo ni en el historial de la consola (se escribe en un paso aparte).

## Queda registrado

Queda en la auditoría del sistema como un cambio hecho **desde la consola de la PC**. El dueño lo puede ver en **Sistema > Auditoría** ([guía 39](../manual/39-auditoria.md)): en la columna **Persona** aparece "Consola de la PC" y en **Puerta**, "Consola".

> [!NOTE]
> Después de usar el comando, el historial de PowerShell puede tener el nombre de usuario (no la contraseña). Si la PC la usan varias personas, conviene borrar ese historial:
>
> ```powershell
> Remove-Item (Get-PSReadLineOption).HistorySavePath -ErrorAction SilentlyContinue
> ```

## Si no funciona

- **"Falta DATABASE_URL" o "No se pudo completar la operación":** el `.env` no se lee. Confirmá que la consola esté como administrador y en `C:\kiosco\app`.
- **Se corta en el medio:** se cancela y no se cambia nada. Volvé a correrlo.
- **Tres intentos fallidos en un campo:** el comando termina y no cambia nada. Volvé a correrlo.

## Listo cuando

- [ ] El dueño entra con la contraseña nueva.
- [ ] Quedó el registro en **Sistema > Auditoría** con "Consola de la PC" en Persona y "Consola" en Puerta.
