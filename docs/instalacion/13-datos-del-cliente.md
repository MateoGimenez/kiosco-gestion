# 13. Datos que hay que pedirle al cliente

Para: quien instala y quien coordina el proyecto. Es la lista de todo lo que hay que tener **antes** de instalar, para no ir a la PC dos veces. Se puede imprimir.

> [!IMPORTANT]
> La numeración de los puntos es la de la sección 13 del ADR 006: por eso los puntos 11, 12 y 15 y 16 aparecen en el bloque "Al instalar" y no en orden. Así se puede cruzar con el ADR.
>
> **Esta página no tiene datos reales.** Se completa a mano, en la reunión con el cliente, y se guarda en un lugar seguro. **Nunca** se copian contraseñas en este documento ni en el repositorio: las claves se anotan solo en el gestor de contraseñas o el sobre que guarda el dueño.

Fecha de la reunión: ____________________ Persona de contacto: ______________________________

---

## Antes de instalar

- [ ] **1. Cuenta de Google para las copias.** Es idealmente la del dueño (no la de un empleado). Tiene la **verificación en dos pasos** activada.
  - Cuenta: ______________________________ (no anotar la clave)
  - Espacio libre en Drive: ______________ GB. ¿Va a contratar más? ☐ Sí ☐ No
  - *Para qué:* Google Drive para escritorio sube las copias (guía 07). La base ocupa del orden de 1 a 2 GB, más las fotos (unos GB por año).

- [ ] **2. Lista de categorías y subcategorías con su margen (%).**
  - Categoría / margen / subcategorías:
    ```
    ______________________ ____ %  ______________________________________
    ______________________ ____ %  ______________________________________
    ______________________ ____ %  ______________________________________
    ```
  - *Para qué:* configuración inicial y la planilla de importación (guía 37 del manual).

- [ ] **3. Porcentaje exacto de recargo de crédito.** ______ %  *(hoy ronda el 10 %)*.
  - *Para qué:* Medios de pago (guía 19 del manual).

- [ ] **4. Hora de corte del día de trabajo** (una hora con el kiosco cerrado). ______ : ______  *(hoy 06:00)*.
  - *Para qué:* Configuración (guía 11 del manual).

- [ ] **5. Nombre del negocio**, tal como debe salir en reportes y pedidos.
  - Nombre: ______________________________________________
  - *Para qué:* Configuración.

- [ ] **6. Usuarios.** Por cada persona:

  | Nombre y apellido | Rol (empleado / encargado / dueño) | ¿Usa el sistema desde el local? |
  |---|---|---|
  | | | |
  | | | |
  | | | |
  | | | |

  - ¿Quién más es dueño, además de quien contrata? ______________________________
  - *Para qué:* crear los usuarios. **Las contraseñas se eligen en el momento, en la PC**, nunca se anotan acá.

- [ ] **7. Planilla de productos** en la plantilla del sistema (código, nombre, categoría, subcategoría, unidad, IVA, costo neto, precio, mínimo, bulto, stock inicial).
  - ¿En qué formato la tiene? ☐ Excel ☐ Papel ☐ Otro: __________
  - *Para qué:* importación (guía 37 del manual).

- [ ] **8. Medios de pago** que usa y en qué orden los quiere al cobrar.
  - 1. ____________ 2. ____________ 3. ____________ 4. ____________ 5. ____________

- [ ] **9. Proveedores** y **saldo inicial** con cada uno (lo que el kiosco les debe hoy).
  - Proveedor / saldo / teléfono (solo para WhatsApp):
    ```
    ______________________________  $ ____________   ______________
    ______________________________  $ ____________   ______________
    ```
  - *Para qué:* proveedores y cuenta corriente (guías 24 y 28 del manual).

- [ ] **10. Datos de la PC.**
  - Edición de Windows (☐ Home ☐ Pro) y versión: ______________________
  - Procesador: ______________________ Memoria: ______ GB
  - Disco: ☐ SSD ☐ HDD. Espacio libre: ______ GB
  - Antivirus instalado: ______________________
  - ¿El usuario diario es administrador? ☐ Sí ☐ No (debería ser **No**)
  - *Para qué:* permisos, servicio y rendimiento (guías 01 a 03).

- [ ] **13. Lector de código de barras.** ☐ Ya tiene uno (marca y modelo: ______________) ☐ Hay que comprarlo.
  - *Para qué:* ventas y medición de la búsqueda por código (guía 08).

- [ ] **14. UPS.** ☐ Lo va a comprar (se recomienda) ☐ No lo va a comprar.
  - *Para qué:* protección de la PC, el router y el disco (guía 12).

## Al instalar

- [ ] **11. Router y WiFi.**
  - ¿Tiene acceso de administrador al router? ☐ Sí ☐ No. Dirección del router: ______________________
  - Nombre de la red WiFi del personal: ______________________________
  - ¿Tiene WPA2 o WPA3 con una clave fuerte? ☐ Sí ☐ No
  - *Para qué:* IP fija de la PC y firewall (guía 06). **La clave del WiFi se escribe en el momento, no acá.**

- [ ] **12. Pendrive para la segunda copia.**
  - ☐ Sí, lo va a usar. ☐ No.
  - ¿Va a quedar siempre conectado? ☐ Sí ☐ No
  - *Para qué:* copia opcional (guía 07).

- [ ] **15. Hora a la que se apaga la PC** normalmente y **quién la apaga**.
  - Hora: ______ : ______   Quién: ______________________________
  - *Para qué:* explicar que hay que esperar a que Drive suba la copia del último cierre (guía 38 del manual).

- [ ] **16. Quién guarda las contraseñas de emergencia.** Anotá solo el nombre de la persona, nunca la clave.
  - Contraseña de `postgres`: quién la guarda ______________________
  - Contraseña de `kiosco_owner`: quién la guarda ______________________
  - Contraseña de administrador de Windows: quién la guarda ______________________
  - *Para qué:* restaurar y actualizar (guías 09 y 10). **Si se pierden `postgres` y `kiosco_owner`, no se puede actualizar ni restaurar sin reinstalar PostgreSQL.**

- [ ] **17. Quién guarda las dos copias de la clave privada de las copias, y dónde.** Es la clave que abre todas las copias.
  - Copia 1 (pendrive; es la que se usa en la prueba mensual): quién la guarda ______________________ y dónde ______________________
  - Copia 2 (papel o pendrive) en **otro lugar**: quién la guarda ______________________ y dónde ______________________
  - Hace falta un **pendrive propio para la clave**, distinto del de la copia extra. Si la copia 2 es de papel: una impresora o escribirla a mano en mayúsculas.
  - *Para qué:* sin la clave privada no se puede abrir ninguna copia (guía 07, paso 1). **El dueño tiene que estar presente** cuando se genera la clave. No anotar la clave acá.

- [ ] **18. Quién hace la prueba mensual de la copia.**
  - ¿El dueño solo, o con quien instaló? ______________________ ¿Puede traer la copia 1 de la clave y la contraseña de `kiosco_owner` una vez por mes? ☐ Sí ☐ No
  - *Para qué:* prueba mensual de restauración (guía 10). Cada 6 meses se prueba la copia 2.
  - *Cuándo:* la prueba número 0 se hace juntos, al instalar (guía 07, paso 1).

---

## Acceso remoto con Tailscale (apagado por ahora)

> [!WARNING]
> **Hoy no se completan estos campos.** El acceso desde afuera del local queda **apagado** hasta que el dueño elija el plan de Tailscale (ADR 009, sección 14, decisión H-90 c). No se instala Tailscale en la entrega. Estos datos se pedirán el día que el dueño decida. La guía de pasos es la [guía 14](14-acceso-remoto-tailscale.md).
>
> Igual que el resto de la lista: **no se anotan contraseñas, códigos de recuperación ni claves** en esta página.

- [ ] **19. Plan de Tailscale que elige el dueño.** ☐ Plan: ______________________ Quién paga: ______________________
  - ☐ Confirmado que el plan tiene **aprobación manual de dispositivos y de usuarios** (si no, no se sigue).
  - *Para qué:* sin esa aprobación, cualquiera que entre con una cuenta suma un equipo sin que nadie lo apruebe (ADR 009, sección 2 y Contexto).

- [ ] **20. Cuenta del dueño, titular del acceso remoto.**
  - Cuenta (Google, Microsoft o Apple): ______________________________ (no anotar la clave)
  - ☐ Verificación en dos pasos con **app autenticadora o passkey** (no SMS).
  - ¿Ya usa Tailscale para otra cosa? ☐ Sí ☐ No
  - *Para qué:* quien controla esa cuenta controla el acceso (ADR 009, sección 2).

- [ ] **21. Cuenta del encargado (rol Miembro).**
  - Cuenta (Google, Microsoft o Apple): ______________________________ (no anotar la clave)
  - ☐ Verificación en dos pasos con **app autenticadora o passkey** (no SMS).
  - *Para qué:* el encargado entra con su propia cuenta, sin permiso de administrador en Tailscale (ADR 009, sección 2).

- [ ] **22. Los dos celulares** (dueño y encargado).
  - Modelo y sistema del celular del dueño: ______________________ (iOS ☐ / Android ☐, versión: ______)
  - Modelo y sistema del celular del encargado: ______________________ (iOS ☐ / Android ☐, versión: ______)
  - *Para qué:* instalar la app de Tailscale en cada uno (guía 40 del manual).

- [ ] **23. Acceso al router.** ¿Tiene acceso de administrador al router para apagar UPnP? ☐ Sí ☐ No
  - *Para qué:* apagar UPnP (guía 14, paso 8). Si no hay acceso, se anota y sigue.

- [ ] **24. Presencia del dueño el día de la activación.** ☐ Va a estar presente. Día y hora: ______________________
  - *Para qué:* él escribe su contraseña y su segundo paso en la PC (guía 14, paso 4).

---

## Antes de irse

- [ ] Las contraseñas de la base y del servicio están **solo** en el gestor o el sobre del dueño.
- [ ] No quedó ninguna clave escrita en archivos, notas ni en la línea de comandos.
- [ ] El dueño tiene la lista de quién guarda cada clave de emergencia.
- [ ] El dueño sabe dónde están las guías de `docs/instalacion/` y el manual.
