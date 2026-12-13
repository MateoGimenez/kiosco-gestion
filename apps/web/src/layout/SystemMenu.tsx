import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { SYSTEM_MENU_LABEL, type NavItem } from './navigation';

interface SystemMenuProps {
  items: readonly NavItem[];
}

/**
 * Ítem "Sistema" del menú principal: un botón que despliega Copias, Auditoría, Usuarios y
 * Configuración (solo las que el rol ve). Se maneja con teclado: Enter/Espacio abre, flecha abajo
 * abre y va a la primera opción, flechas y Inicio/Fin se mueven, Escape cierra y devuelve el foco
 * al botón, y al salir con Tab se cierra. El panel es "fixed" para que no lo recorte el menú
 * principal, que se desliza de costado en pantallas chicas.
 */
export function SystemMenu({ items }: SystemMenuProps) {
  // Se guarda en qué pantalla se abrió: al navegar a otra, el menú queda cerrado solo.
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const menuId = useId();
  const { pathname } = useLocation();
  const open = openPath === pathname;
  const setOpen = useCallback((value: boolean) => setOpenPath(value ? pathname : null), [pathname]);
  const active = items.some((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));

  function openMenu(withKeyboard: boolean) {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 4, left: rect.left });
    focusFirst.current = withKeyboard;
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    if (focusFirst.current) {
      panelRef.current?.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
      focusFirst.current = false;
    }
    function close() {
      setOpen(false);
    }
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    }
    function onScroll(event: Event) {
      // Si se mueve la página, el panel quedaría flotando mal ubicado. El deslizamiento del menú
      // principal (celular) no lo mueve: el panel ocupa el ancho y queda debajo de la barra.
      if (event.target === document) close();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open, setOpen]);

  function onRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (open) panelRef.current?.querySelector<HTMLElement>('a')?.focus();
      else openMenu(true);
    }
  }

  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const links = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('a') ?? []);
    const index = links.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (index + 1) % links.length;
    if (event.key === 'ArrowUp') next = (index - 1 + links.length) % links.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = links.length - 1;
    if (next !== null) {
      event.preventDefault();
      links[next]?.focus();
    }
  }

  return (
    <div
      className="sysmenu"
      ref={rootRef}
      onKeyDown={onRootKeyDown}
      onBlur={(event) => {
        // Al salir con Tab fuera del menú, se cierra.
        if (open && !rootRef.current?.contains(event.relatedTarget as Node | null)) {
          if (event.relatedTarget) setOpen(false);
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`nav__link sysmenu__button${active ? ' is-active' : ''}`}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-current={active ? 'true' : undefined}
        onClick={() => (open ? setOpen(false) : openMenu(false))}
        onKeyDown={onButtonKeyDown}
      >
        {SYSTEM_MENU_LABEL}
        <span className="usermenu__chevron" aria-hidden="true" />
      </button>
      {open && (
        <div
          className="sysmenu__panel"
          id={menuId}
          ref={panelRef}
          style={{ top: position.top, left: position.left }}
          onKeyDown={onPanelKeyDown}
        >
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="sysmenu__item"
              aria-current={
                pathname === item.to || pathname.startsWith(`${item.to}/`) ? 'page' : undefined
              }
            >
              {item.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
