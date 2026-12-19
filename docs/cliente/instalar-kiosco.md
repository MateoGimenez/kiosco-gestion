# Cómo instalar Kiosco en tu PC

Esta hoja es para vos, la persona del kiosco. Son unos 5 minutos. Seguí los pasos en orden.

## Lo que necesitás

- Una PC con **Windows 10 u 11** de 64 bits.
- **2 GB libres** en el disco C. Para ver cuánto tenés: abrí **Explorador de archivos**, hacé clic en **Esta PC** y mirá la unidad **C:**.
- Un **pendrive** para guardar la clave de recuperación (paso 6). Puede ser cualquier pendrive vacío.
- El archivo **KioscoSetup.exe**. Lo entrega quien te instaló el sistema, en un pendrive.

> [!NOTE]
> Instalá con un usuario de Windows que **no sea administrador** (el normal del día a día). Si Windows te pide la contraseña de un administrador, llamá a quien te instaló el sistema.

## Los pasos

**1. Abrí el instalador.** Conectá el pendrive, abrilo y hacé **doble clic** en **KioscoSetup.exe**.

Se abre la pantalla de bienvenida.

![Pantalla de bienvenida](img/01-bienvenida.png)

**2. Tocá Instalar.**

**3. Windows pide permiso.** Aparece una pregunta de Windows que dice si querés permitir que la aplicación haga cambios en tu PC. Tocá **Sí**.

> [!NOTE]
> *(Sin captura: la ventana de Windows cambia según la versión.)* La pregunta de Windows tiene un botón **Sí** y uno **No**. Tocá **Sí**. Si tocás **No**, la instalación se corta y no se cambia nada en tu PC.

**4. Esperá.** Verás el avance en 4 pasos: copia de archivos, preparación de los datos, configuración y revisión final. No apagues la PC ni saques el pendrive.

![Progreso de la instalación](img/03-progreso.png)

**5. Listo.** Cuando termine, aparece la pantalla de **Listo**. Dejá marcada la casilla **Abrir Kiosco** y tocá **Listo**.

![Pantalla de listo](img/04-listo.png)

**6. Asistente de primer uso.** Se abre Kiosco y te guía en 3 pasos.

- **Paso 1: el kiosco y el dueño.** Escribí el nombre del kiosco y los datos del dueño: usuario, nombre y contraseña. Esa contraseña es la que vas a usar para entrar.

  ![Paso 1: nombre del kiosco y dueño](img/05-asistente-paso1.png)

- **Paso 2: carpeta de copias.** Es donde se guardan las copias de tus datos. La carpeta por defecto es **C:\KioscoCopias**. Si usás Google Drive, la pantalla te explica cómo agregar esa carpeta para tener una copia en la nube. Si querés, también podés elegir un pendrive para una segunda copia.

  ![Paso 2: carpeta de copias](img/06-asistente-paso2.png)

- **Paso 3: clave de recuperación.** Es la clave que abre tus copias. Leé la sección **La clave de recuperación** más abajo y guardala antes de seguir.

  ![Paso 3: clave de recuperación](img/07-asistente-clave.png)

**7. Elegí cómo empezar.** Aparecen tres caminos:

- **Importar productos desde Excel**, si ya tenés una lista de productos en una planilla.
- **Cargar el primer producto**, si querés empezar de a uno.
- **Probar con datos de ejemplo**, para aprender sin tocar nada real. Se abre en otra ventana con una franja que lo avisa, y nada de lo que hagas ahí se mezcla con tus datos.

![Los tres caminos](img/08-tres-caminos.png)

**8. Se abre Kiosco.** Kiosco se abre en su propia ventana, sin barra de navegador.

![Abriendo Kiosco](img/09-abriendo.png)

Listo. Ya podés entrar con el usuario y la contraseña del dueño.

## La clave de recuperación

La clave de recuperación es la llave de tus copias de seguridad. **Sin ella no se puede abrir ninguna copia.**

- En el paso 3, elegí **Imprimir** o **Guardar en pendrive**.
- Si la guardás en un pendrive, elegí el pendrive, **no la PC**.
- Para seguir, la pantalla te pide que escribas los **últimos 6 caracteres** de la clave. Es para confirmar que la guardaste.
- Guardala **en dos lugares distintos, fuera de la PC**. Por ejemplo: una copia impresa en un sobre, en tu casa, y el pendrive guardado en otro lugar.
- No la dejes en la PC ni en el escritorio.

> [!WARNING]
> Si perdés la clave, no vas a poder abrir las copias. Guardala antes de cerrar el asistente.

## El día a día

- **Para abrir Kiosco:** tocá el ícono **Kiosco** del escritorio.
- **Si Kiosco no abre:** aparece una pantalla con el botón **Reparar**. Tocalo y esperá uno o dos minutos. Reparar no borra tus datos.
- **Si el botón Reparar no alcanza:** tocá **Inicio**, buscá **Reparar Kiosco** y ejecutalo. Tampoco borra tus datos.
- **Si Kiosco sigue sin abrir:** tocá **Guardar informe para soporte** en la pantalla y llamá a soporte. Te va a pedir ese archivo.

![Pantalla Reparar](img/10-reparar.png)

## Cómo actualizar Kiosco

Cuando te den una versión nueva, ejecutá el **KioscoSetup.exe nuevo**, con los mismos pasos de arriba.

- Tus datos se guardan antes de actualizar. No te pide nada que ya contestaste.
- Mientras se actualiza, no se puede vender (unos minutos). Hacelo cuando el kiosco esté cerrado.

## Si querés sacar Kiosco de la PC

Abrí **Configuración** de Windows, entrá en **Aplicaciones** y buscá **Kiosco**. Tocá **Desinstalar**.

- Tus datos y tus copias **se conservan** por defecto.
- Solo se borran si tildás las casillas **Borrar también los datos del kiosco** o **Borrar también las copias de seguridad**. Dejalas sin tildar si no estás seguro.

## Acceso desde tablets y celulares

Viene **apagado**. Si querés usar una tablet o un celular en el local, el dueño lo prende desde la PC en **Sistema → Configuración**. No hace falta reiniciar nada.

Si la tablet no entra, la misma pantalla de Configuración te explica qué revisar. Por ejemplo, que la red del WiFi de la PC esté marcada como **privada**.

## Si Windows muestra un aviso azul (SmartScreen)

A veces Windows muestra una pantalla azul que dice **"Windows protegió tu PC"**. Pasa con programas nuevos que no tienen firma.

1. Tocá **Más información**.
2. Tocá **Ejecutar de todas formas**.

Hacelo **solo si el archivo vino de quien te instaló el sistema**, en tu pendrive. Si lo bajaste de internet o no sabés de dónde salió, no lo ejecutes y llamá a soporte.

## A quién llamar

- **Soporte de Kiosco:** *[completar: nombre y teléfono de quien da soporte]*
- Tené a mano el informe para soporte (botón **Guardar informe para soporte**) y tu clave de recuperación guardada en otro lugar.
