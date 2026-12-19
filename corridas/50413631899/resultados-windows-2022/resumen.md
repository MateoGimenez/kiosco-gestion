## Instalador en Microsoft Windows Server 2022 Datacenter (grupo B)

Pasaron **0**, fallaron **3**, no se pudieron probar **0**. Duración total: 7.3 min.

| Escenario | Resultado | Minutos | Clics | Detalle |
|---|---|---|---|---|
| B1. Usuario de Windows con espacios y acentos | fallo | 0.1 |  | Error inesperado: Cannot validate argument on parameter 'Description'. The character length of the 54 argument is too long. Shorten the character length of the argument so it is fewer than or equal to "48" characters, and then try the command again. en kiosco.ps1:311 |
| B2. Carpeta okupada (FOLDER_NOT_SAFE) | fallo | 0 |  | Error inesperado: Cannot validate argument on parameter 'Description'. The character length of the 54 argument is too long. Shorten the character length of the argument so it is fewer than or equal to "48" characters, and then try the command again. en kiosco.ps1:311 |
| B3. Instalación interrumpida y vuelta a ejecutar | fallo | 7.1 |  | Fallaron: La instalación llegó al paso 2 (según progreso.json) |

### Verificaciones por escenario

**B1. Usuario de Windows con espacios y acentos** - fallo

- ERROR: Error inesperado: Cannot validate argument on parameter 'Description'. The character length of the 54 argument is too long. Shorten the character length of the argument so it is fewer than or equal to "48" characters, and then try the command again. en kiosco.ps1:311

**B2. Carpeta okupada (FOLDER_NOT_SAFE)** - fallo

- ERROR: Error inesperado: Cannot validate argument on parameter 'Description'. The character length of the 54 argument is too long. Shorten the character length of the argument so it is fewer than or equal to "48" characters, and then try the command again. en kiosco.ps1:311

**B3. Instalación interrumpida y vuelta a ejecutar** - fallo

- FALLA: La instalación llegó al paso 2 (según progreso.json)
