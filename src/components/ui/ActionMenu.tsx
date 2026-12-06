import { ChevronRightIcon, TriangleDownIcon } from '@primer/octicons-react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../lib/format';
import styles from './ActionMenu.module.scss';
import buttonStyles from './Button.module.scss';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
}

export type ActionMenuEntry =
  | ({ type: 'item' } & ActionMenuItem)
  | ({ type: 'submenu'; items: readonly ActionMenuItem[] } & ActionMenuItem)
  | { type: 'divider'; id: string };

const WIDTH = 320;
const GAP = 4;
const VIEWPORT_MARGIN = 8;
const MIN_HEIGHT = 140;

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
}

function focusItem(menu: HTMLElement | null, index: number | 'first' | 'last') {
  const items = menuItems(menu);
  if (items.length === 0) return;
  const target = index === 'first' ? 0 : index === 'last' ? items.length - 1 : (index + items.length) % items.length;
  items[target]?.focus();
}

/** Arrow keys, Home, End, and type-to-find within one menu. Returns whether the key moved focus. */
function navigate(menu: HTMLElement | null, event: KeyboardEvent<HTMLElement>): boolean {
  const items = menuItems(menu);
  const current = items.indexOf(event.target as HTMLElement);
  switch (event.key) {
    case 'ArrowDown':
      focusItem(menu, current + 1);
      return true;
    case 'ArrowUp':
      focusItem(menu, current < 0 ? 'last' : current - 1);
      return true;
    case 'Home':
      focusItem(menu, 'first');
      return true;
    case 'End':
      focusItem(menu, 'last');
      return true;
    default: {
      if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return false;
      const char = event.key.toLowerCase();
      for (let step = 1; step <= items.length; step += 1) {
        const candidate = items[(current + step) % items.length];
        if (candidate?.textContent?.trim().toLowerCase().startsWith(char)) {
          candidate.focus();
          break;
        }
      }
      return true;
    }
  }
}

/**
 * A Primer-style menu button whose entries can open submenus, like GitHub's "Choose a trigger". Follows the WAI-ARIA
 * menu button pattern: arrows move, Right or Enter opens a submenu, Left or Escape closes it, Enter picks an item.
 */
export function ActionMenu({
  label,
  icon,
  entries,
  onSelect,
  align = 'end',
  disabled = false,
}: {
  label: string;
  icon?: ReactNode;
  entries: readonly ActionMenuEntry[];
  onSelect: (id: string) => void;
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end';
  disabled?: boolean;
}) {
  const baseId = useId();
  const buttonId = `${baseId}-button`;
  const menuId = `${baseId}-menu`;
  const submenuId = `${baseId}-submenu`;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // The index of the entry whose submenu is showing, or -1.
  const [submenu, setSubmenu] = useState(-1);
  const pendingFocus = useRef<'first' | 'last' | null>(null);
  const pendingSubmenuFocus = useRef(false);

  const empty = entries.every((entry) => entry.type === 'divider');
  const openEntry = entries[submenu];
  const openSubmenu = openEntry?.type === 'submenu' ? openEntry : undefined;

  const close = (refocus: boolean) => {
    setOpen(false);
    setSubmenu(-1);
    if (refocus) buttonRef.current?.focus({ preventScroll: true });
  };
  const openMenu = (focus: 'first' | 'last') => {
    pendingFocus.current = focus;
    setSubmenu(-1);
    setOpen(true);
  };
  const select = (id: string) => {
    close(true);
    onSelect(id);
  };
  const showSubmenu = (index: number, focusInside: boolean) => {
    if (submenu === index) {
      if (focusInside) focusItem(submenuRef.current, 'first');
      return;
    }
    pendingSubmenuFocus.current = focusInside;
    setSubmenu(index);
  };

  useEffect(() => {
    if (!open || !pendingFocus.current) return;
    focusItem(menuRef.current, pendingFocus.current);
    pendingFocus.current = null;
  }, [open]);

  useEffect(() => {
    if (submenu < 0 || !pendingSubmenuFocus.current) return;
    focusItem(submenuRef.current, 'first');
    pendingSubmenuFocus.current = false;
  }, [submenu]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if ([buttonRef, menuRef, submenuRef].some((ref) => ref.current?.contains(target))) return;
      setOpen(false);
      setSubmenu(-1);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const button = buttonRef.current;
      const menu = menuRef.current;
      if (!button || !menu) return;
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const rect = button.getBoundingClientRect();
      const width = Math.min(WIDTH, viewportWidth - VIEWPORT_MARGIN * 2);
      const anchor = align === 'end' ? rect.right - width : rect.left;
      menu.style.width = `${width}px`;
      menu.style.left = `${Math.min(Math.max(anchor, VIEWPORT_MARGIN), viewportWidth - VIEWPORT_MARGIN - width)}px`;
      const below = viewportHeight - rect.bottom - GAP - VIEWPORT_MARGIN;
      const above = rect.top - GAP - VIEWPORT_MARGIN;
      const placeBelow = below >= Math.min(menu.scrollHeight, 240) || below >= above;
      menu.style.maxHeight = `${Math.max(placeBelow ? below : above, MIN_HEIGHT)}px`;
      menu.style.top = placeBelow ? `${rect.bottom + GAP}px` : '';
      menu.style.bottom = placeBelow ? '' : `${viewportHeight - rect.top + GAP}px`;

      // A submenu sits beside its entry, on whichever side has room, as GitHub's does.
      const sub = submenuRef.current;
      const parent = menu.querySelector<HTMLElement>(`[data-entry="${submenu}"]`);
      if (!sub || !parent) return;
      const row = parent.getBoundingClientRect();
      sub.style.maxHeight = `${viewportHeight - VIEWPORT_MARGIN * 2}px`;
      const right = row.right + GAP;
      const subWidth = sub.offsetWidth;
      sub.style.left = `${right + subWidth <= viewportWidth - VIEWPORT_MARGIN ? right : Math.max(VIEWPORT_MARGIN, row.left - GAP - subWidth)}px`;
      sub.style.top = `${Math.min(Math.max(row.top, VIEWPORT_MARGIN), viewportHeight - VIEWPORT_MARGIN - sub.offsetHeight)}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, submenu, align]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = Number((event.target as HTMLElement).dataset.entry);
    const entry = entries[index];
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close(true);
    } else if (entry?.type === 'submenu' && (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowRight')) {
      event.preventDefault();
      showSubmenu(index, true);
    } else if (entry?.type === 'item' && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      select(entry.id);
    } else if (navigate(menuRef.current, event)) {
      event.preventDefault();
      setSubmenu(-1);
    }
  };

  const onSubmenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const id = (event.target as HTMLElement).dataset.item;
    if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      event.preventDefault();
      menuRef.current?.querySelector<HTMLElement>(`[data-entry="${submenu}"]`)?.focus();
      setSubmenu(-1);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      close(true);
    } else if (id && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      select(id);
    } else if (navigate(submenuRef.current, event)) {
      event.preventDefault();
    }
  };

  const renderItem = (item: ActionMenuItem, trailing?: ReactNode) => (
    <>
      {item.icon ? (
        <span className={styles.icon} aria-hidden="true">
          {item.icon}
        </span>
      ) : null}
      <span className={styles.label}>{item.label}</span>
      {trailing}
    </>
  );

  return (
    <>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        className={cx(buttonStyles.button, buttonStyles.secondary)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled || empty}
        onClick={() => (open ? close(true) : openMenu('first'))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openMenu(event.key === 'ArrowDown' ? 'first' : 'last');
          }
        }}
      >
        {icon}
        <span className={buttonStyles.label}>{label}</span>
        <TriangleDownIcon size={16} aria-hidden="true" />
      </button>
      {open
        ? createPortal(
            <>
              <div
                ref={menuRef}
                id={menuId}
                role="menu"
                aria-labelledby={buttonId}
                className={styles.menu}
                onKeyDown={onMenuKeyDown}
              >
                {entries.map((entry, index) =>
                  entry.type === 'divider' ? (
                    <div key={entry.id} role="separator" className={styles.divider} />
                  ) : (
                    <div
                      key={entry.id}
                      role="menuitem"
                      tabIndex={-1}
                      data-entry={index}
                      aria-haspopup={entry.type === 'submenu' ? 'menu' : undefined}
                      aria-expanded={entry.type === 'submenu' ? submenu === index : undefined}
                      aria-controls={entry.type === 'submenu' && submenu === index ? submenuId : undefined}
                      className={styles.item}
                      onPointerEnter={(event) => {
                        if (event.pointerType !== 'mouse') return;
                        event.currentTarget.focus({ preventScroll: true });
                        if (entry.type === 'submenu') showSubmenu(index, false);
                        else setSubmenu(-1);
                      }}
                      onClick={() => (entry.type === 'submenu' ? showSubmenu(index, false) : select(entry.id))}
                    >
                      {renderItem(
                        entry,
                        entry.type === 'submenu' ? (
                          <ChevronRightIcon size={16} className={styles.chevron} aria-hidden="true" />
                        ) : null,
                      )}
                    </div>
                  ),
                )}
              </div>
              {openSubmenu ? (
                <div
                  ref={submenuRef}
                  id={submenuId}
                  role="menu"
                  aria-label={openSubmenu.label}
                  className={cx(styles.menu, styles.submenu)}
                  onKeyDown={onSubmenuKeyDown}
                >
                  {openSubmenu.items.map((item) => (
                    <div
                      key={item.id}
                      role="menuitem"
                      tabIndex={-1}
                      data-item={item.id}
                      className={styles.item}
                      onPointerEnter={(event) => {
                        if (event.pointerType === 'mouse') event.currentTarget.focus({ preventScroll: true });
                      }}
                      onClick={() => select(item.id)}
                    >
                      {renderItem(item)}
                    </div>
                  ))}
                </div>
              ) : null}
            </>,
            document.body,
          )
        : null}
    </>
  );
}
