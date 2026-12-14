import { CheckIcon, ChevronDownIcon, SearchIcon, TriangleDownIcon } from '@primer/octicons-react';
import {
  type FocusEvent,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../lib/format';
import { filterOptions, firstEnabled, lastEnabled, type ListOption, moveActive, typeaheadMatch } from '../../lib/listbox';
import styles from './Dropdown.module.scss';

export type { ListOption as DropdownOption } from '../../lib/listbox';

const SEARCH_THRESHOLD = 12;
const RENDER_LIMIT = 200;
const PAGE_STEP = 8;
const TYPEAHEAD_RESET_MS = 700;
const VIEWPORT_MARGIN = 8;
const GAP = 4;
const MIN_WIDTH = 192;
const PREFERRED_HEIGHT = 360;
const MIN_HEIGHT = 140;

type Start = number | 'selected' | 'first' | 'last';

interface Section {
  group?: string;
  items: { option: ListOption; index: number }[];
}

function sections(options: readonly ListOption[]): Section[] {
  const result: Section[] = [];
  options.forEach((option, index) => {
    const last = result.at(-1);
    if (last && last.group === option.group) last.items.push({ option, index });
    else result.push({ group: option.group, items: [{ option, index }] });
  });
  return result;
}

function isPrintable(event: KeyboardEvent): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/** Scrolls the list just enough to show an option, including its group heading when it starts a group. */
function reveal(list: HTMLElement | null, index: number, center = false) {
  const option = list?.querySelector<HTMLElement>(`[data-index="${index}"]`);
  if (!list || !option) return;
  if (center) {
    list.scrollTop = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2;
    return;
  }
  const group = option.parentElement?.getAttribute('role') === 'group' ? option.parentElement : null;
  const startsGroup = group?.querySelector('[role="option"]') === option;
  const top = startsGroup && group ? group.offsetTop : option.offsetTop;
  const bottom = option.offsetTop + option.offsetHeight;
  // Near the top, scroll fully so the list's own padding shows above the first option.
  if (top < list.scrollTop) list.scrollTop = top < 12 ? 0 : top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
}

/**
 * Dropdown that follows the WAI-ARIA select-only combobox pattern. The list renders in a portal, so panels never clip
 * it, and long lists get a filter box. Keyboard: arrows, Page Up/Down, Home/End, Enter, Space, Escape, Tab, and
 * type-to-find. With `multiple`, options are checkboxes: choosing one toggles it and the list stays open.
 */
export function Dropdown({
  id,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  'aria-label': ariaLabel,
  options,
  value,
  onChange,
  placeholder = 'Choose…',
  disabled = false,
  searchable,
  searchLabel = 'Filter options',
  className,
  variant = 'field',
  icon,
  menuWidth = MIN_WIDTH,
  align = 'start',
  title,
  renderDetails,
  prefix,
  multiple = false,
  checked,
}: {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-label'?: string;
  options: readonly ListOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Defaults to on for lists longer than a dozen options. */
  searchable?: boolean;
  searchLabel?: string;
  className?: string;
  /** `button` looks like a Primer button with a fixed label; `inline` is a borderless picker inside another control. */
  variant?: 'field' | 'button' | 'inline';
  icon?: ReactNode;
  /** Minimum width of the open list, in pixels. */
  menuWidth?: number;
  /** Which edge of the control the open list lines up with. */
  align?: 'start' | 'end';
  /** A heading at the top of the open list, such as "Models". */
  title?: string;
  /** Extra detail about an option, shown in a card beside the list while it's hovered or highlighted. */
  renderDetails?: (option: ListOption) => ReactNode;
  /** Several options can be checked at once; `onChange` receives the option toggled, and the trigger shows `placeholder`. */
  multiple?: boolean;
  /** The checked options' values, with `multiple`. */
  checked?: readonly string[];
  /** Muted text before the chosen value, as in GitHub's filter buttons, such as "Branch protection:". */
  prefix?: string;
}) {
  const baseId = useId();
  const controlId = id ?? `${baseId}-control`;
  const listboxId = `${baseId}-listbox`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [showDetails, setShowDetails] = useState(false);
  // Inside a modal dialog, only the dialog takes clicks, so the list opens within it rather than behind it.
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const typeahead = useRef({ text: '', timer: 0 });
  const pendingReveal = useRef(-1);

  const isSearchable = searchable ?? options.length > SEARCH_THRESHOLD;
  const matches = useMemo(() => (isSearchable ? filterOptions(options, query) : [...options]), [isSearchable, options, query]);
  const visible = isSearchable ? matches.slice(0, RENDER_LIMIT) : matches;
  const selected = options.find((option) => option.value === value);
  const isOpen = open && !disabled;
  // A control disabled mid-interaction shouldn't reopen its list when it's enabled again.
  if (disabled && open) setOpen(false);

  const listFor = (text: string): ListOption[] =>
    isSearchable ? filterOptions(options, text).slice(0, RENDER_LIMIT) : [...options];

  const openList = (start: Start, seed = '') => {
    const list = listFor(seed);
    const selectedIndex = list.findIndex((option) => option.value === value && !option.disabled);
    const index =
      typeof start === 'number'
        ? start
        : start === 'first'
          ? firstEnabled(list)
          : start === 'last'
            ? lastEnabled(list)
            : selectedIndex >= 0
              ? selectedIndex
              : firstEnabled(list);
    pendingReveal.current = index;
    setQuery(seed);
    setActive(index);
    setShowDetails(false);
    setLayer(triggerRef.current?.closest('dialog') ?? null);
    setOpen(true);
  };

  const close = (refocus: boolean) => {
    setOpen(false);
    setQuery('');
    setActive(-1);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  };

  const commit = (index: number) => {
    const option = visible[index];
    if (!option || option.disabled) return;
    if (multiple) {
      onChange(option.value);
      return;
    }
    close(true);
    if (option.value !== value) onChange(option.value);
  };

  const move = (index: number) => {
    if (index < 0) return;
    setActive(index);
    setShowDetails(true);
    reveal(listRef.current, index);
  };

  const typeaheadText = (char: string) => {
    const state = typeahead.current;
    window.clearTimeout(state.timer);
    state.text += char.toLowerCase();
    state.timer = window.setTimeout(() => {
      state.text = '';
    }, TYPEAHEAD_RESET_MS);
    return state.text;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const fromSearch = event.currentTarget === inputRef.current;
    const { key } = event;

    if (!isOpen) {
      if (fromSearch || disabled) return;
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
        event.preventDefault();
        openList('selected');
      } else if (key === 'Home' || key === 'End') {
        event.preventDefault();
        openList(key === 'Home' ? 'first' : 'last');
      } else if (isPrintable(event)) {
        event.preventDefault();
        if (isSearchable) {
          openList('first', key);
        } else {
          const from = options.findIndex((option) => option.value === value);
          const match = typeaheadMatch(options, typeaheadText(key), from);
          openList(match >= 0 ? match : 'selected');
        }
      }
      return;
    }

    switch (key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (key === 'ArrowUp' && event.altKey) commit(active);
        else move(moveActive(visible, active, key === 'ArrowDown' ? 1 : -1));
        return;
      case 'PageDown':
      case 'PageUp': {
        event.preventDefault();
        let index = active;
        for (let step = 0; step < PAGE_STEP; step += 1) index = moveActive(visible, index, key === 'PageDown' ? 1 : -1);
        move(index);
        return;
      }
      case 'Home':
      case 'End':
        if (fromSearch) return;
        event.preventDefault();
        move(key === 'Home' ? firstEnabled(visible) : lastEnabled(visible));
        return;
      case 'Enter':
        event.preventDefault();
        if (visible[active]) commit(active);
        else close(true);
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case 'Tab':
        // Focus returns to the trigger first, so the browser's default Tab move continues from the field.
        close(fromSearch);
        return;
      case ' ':
        if (fromSearch) return;
        event.preventDefault();
        if (typeahead.current.text) move(typeaheadMatch(visible, typeaheadText(' '), active));
        else if (visible[active]) commit(active);
        return;
      default:
        if (!fromSearch && isPrintable(event)) {
          event.preventDefault();
          move(typeaheadMatch(visible, typeaheadText(key), active));
        }
    }
  };

  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    if (!isOpen) return;
    const next = event.relatedTarget;
    // A null target means focus went nowhere in particular, such as a click on blank space; outside clicks close the
    // list separately.
    if (!next || next === triggerRef.current || popoverRef.current?.contains(next)) return;
    close(false);
  };

  // Clicks inside the list keep focus on the trigger or filter box, so the keyboard keeps working afterward.
  const keepFocus = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === inputRef.current || event.target === listRef.current) return;
    event.preventDefault();
  };

  useEffect(() => {
    const state = typeahead.current;
    return () => window.clearTimeout(state.timer);
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      // The field's own label toggles the list through the trigger's click handler.
      if (target instanceof Element && target.closest('label')?.htmlFor === controlId) return;
      setOpen(false);
      setQuery('');
      setActive(-1);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [isOpen, controlId]);

  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return undefined;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const width = Math.min(Math.max(rect.width, menuWidth), viewportWidth - VIEWPORT_MARGIN * 2);
      const anchor = align === 'end' ? rect.right - width : rect.left;
      const left = Math.min(Math.max(anchor, VIEWPORT_MARGIN), viewportWidth - VIEWPORT_MARGIN - width);
      const below = viewportHeight - rect.bottom - GAP - VIEWPORT_MARGIN;
      const above = rect.top - GAP - VIEWPORT_MARGIN;
      const placeBelow = below >= Math.min(PREFERRED_HEIGHT, 240) || below >= above;
      popover.style.width = `${width}px`;
      popover.style.left = `${left}px`;
      popover.style.maxHeight = `${Math.max(Math.min(PREFERRED_HEIGHT, placeBelow ? below : above), MIN_HEIGHT)}px`;
      popover.style.top = placeBelow ? `${rect.bottom + GAP}px` : '';
      popover.style.bottom = placeBelow ? '' : `${viewportHeight - rect.top + GAP}px`;
      popover.dataset.placement = placeBelow ? 'below' : 'above';
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [isOpen, menuWidth, align]);

  const activeOption = isOpen ? visible[active] : undefined;
  const details = showDetails && activeOption && renderDetails ? renderDetails(activeOption) : null;
  const detailsId = `${baseId}-details`;

  useLayoutEffect(() => {
    const card = detailsRef.current;
    const popover = popoverRef.current;
    const list = listRef.current;
    if (!details || !card || !popover || !list) return undefined;
    const place = () => {
      const option = list.querySelector<HTMLElement>(`[data-index="${active}"]`);
      if (!option) return;
      const bounds = popover.getBoundingClientRect();
      const area = list.getBoundingClientRect();
      const row = option.getBoundingClientRect();
      // The card sits beside its option, so it hides once the option scrolls out of the list instead of sliding away.
      card.style.visibility = row.bottom <= area.top || row.top >= area.bottom ? 'hidden' : '';
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      const right = bounds.right + GAP;
      const left = right + width <= viewportWidth - VIEWPORT_MARGIN ? right : Math.max(VIEWPORT_MARGIN, bounds.left - GAP - width);
      const top = Math.min(Math.max(row.top, VIEWPORT_MARGIN), viewportHeight - VIEWPORT_MARGIN - height);
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
    };
    place();
    // Capturing on the window also sees the list's own scrolling, and runs after the list itself has been moved.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  });

  // Scrolling hides the card. Moving the pointer over an option, or the arrow keys, show it again.
  useEffect(() => {
    if (!isOpen) return undefined;
    const hide = () => setShowDetails(false);
    window.addEventListener('wheel', hide, { capture: true, passive: true });
    window.addEventListener('touchmove', hide, { capture: true, passive: true });
    return () => {
      window.removeEventListener('wheel', hide, true);
      window.removeEventListener('touchmove', hide, true);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    if (pendingReveal.current >= 0) reveal(listRef.current, pendingReveal.current, true);
    pendingReveal.current = -1;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !isSearchable) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [isOpen, isSearchable]);

  const activeId = isOpen && visible[active] ? optionId(active) : undefined;

  const renderOption = ({ option, index }: { option: ListOption; index: number }) => {
    const isSelected = multiple ? (checked ?? []).includes(option.value) : selected === option;
    return (
      <div
        key={`${index}-${option.value}`}
        id={optionId(index)}
        role="option"
        aria-selected={isSelected}
        aria-disabled={option.disabled || undefined}
        aria-describedby={details && index === active ? detailsId : undefined}
        data-index={index}
        data-active={index === active || undefined}
        className={styles.option}
        onMouseMove={() => {
          if (!option.disabled && (index !== active || !showDetails)) {
            setActive(index);
            setShowDetails(true);
          }
        }}
        onClick={() => commit(index)}
      >
        {multiple ? (
          <span className={styles.check} aria-hidden="true">
            <span className={cx(styles.checkbox, isSelected && styles.checkboxChecked)}>
              {isSelected ? <CheckIcon size={12} /> : null}
            </span>
          </span>
        ) : (
          <span className={styles.check} aria-hidden="true">
            {isSelected ? <CheckIcon size={16} /> : null}
          </span>
        )}
        <span className={styles.optionText}>
          <span className={styles.optionLabel}>
            {option.icon ? (
              <span className={styles.optionIcon} aria-hidden="true">
                {option.icon}
              </span>
            ) : null}
            {option.label}
          </span>
          {option.description ? <span className={styles.optionDescription}>{option.description}</span> : null}
        </span>
        {option.hint ? <span className={styles.optionHint}>{option.hint}</span> : null}
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={controlId}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={isSearchable ? undefined : activeId}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : `${controlId}-label`}
        disabled={disabled}
        className={cx(styles.trigger, variant !== 'field' && styles[variant], className)}
        onClick={() => {
          if (isOpen) {
            close(true);
          } else {
            openList('selected');
            if (!isSearchable) triggerRef.current?.focus({ preventScroll: true });
          }
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={(event) => {
          // Space activates buttons on key up; the key down handler already acted on it.
          if (event.key === ' ') event.preventDefault();
        }}
        onBlur={handleBlur}
      >
        {icon ? (
          <span className={styles.icon} aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className={cx(styles.value, !selected && !value && variant === 'field' && styles.placeholder)}>
          {prefix ? <span className={styles.prefix}>{prefix} </span> : null}
          {selected?.label ?? (value || placeholder)}
        </span>
        {variant === 'field' ? (
          <ChevronDownIcon size={16} className={styles.chevron} aria-hidden="true" />
        ) : (
          <TriangleDownIcon size={16} className={styles.caret} aria-hidden="true" />
        )}
      </button>
      {isOpen
        ? createPortal(
            <>
            <div
              ref={popoverRef}
              className={styles.popover}
              data-placement="below"
              onMouseDown={keepFocus}
              onMouseLeave={() => setShowDetails(false)}
            >
              {title ? <div className={styles.title}>{title}</div> : null}
              {isSearchable ? (
                <div className={styles.search}>
                  <SearchIcon size={16} className={styles.searchIcon} aria-hidden="true" />
                  <input
                    ref={inputRef}
                    id={`${baseId}-search`}
                    type="text"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls={listboxId}
                    aria-autocomplete="list"
                    aria-activedescendant={activeId}
                    aria-label={searchLabel}
                    placeholder={searchLabel}
                    className={styles.searchInput}
                    value={query}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                      const next = event.target.value;
                      setQuery(next);
                      setActive(firstEnabled(listFor(next)));
                      if (listRef.current) listRef.current.scrollTop = 0;
                    }}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                  />
                </div>
              ) : null}
              <div
                ref={listRef}
                id={listboxId}
                role="listbox"
                aria-multiselectable={multiple || undefined}
                aria-labelledby={ariaLabel ? undefined : `${controlId}-label`}
                aria-label={ariaLabel}
                className={styles.list}
              >
                {sections(visible).map((section) =>
                  section.group ? (
                    <div
                      key={`group-${section.items[0]?.index}`}
                      role="group"
                      aria-labelledby={`${baseId}-group-${section.items[0]?.index}`}
                      className={styles.group}
                    >
                      <div id={`${baseId}-group-${section.items[0]?.index}`} role="presentation" className={styles.groupLabel}>
                        {section.group}
                      </div>
                      {section.items.map(renderOption)}
                    </div>
                  ) : (
                    <Fragment key={`items-${section.items[0]?.index}`}>{section.items.map(renderOption)}</Fragment>
                  ),
                )}
                {visible.length === 0 ? (
                  <p className={styles.empty}>
                    {query.trim() ? `Nothing matches “${query.trim()}”.` : 'No options available.'}
                  </p>
                ) : null}
              </div>
              {matches.length > visible.length ? (
                <p className={styles.note}>
                  Showing the first {visible.length.toLocaleString()} of {matches.length.toLocaleString()}. Type to
                  narrow the list.
                </p>
              ) : null}
            </div>
            {details ? (
              <div ref={detailsRef} id={detailsId} role="tooltip" className={styles.details}>
                {details}
              </div>
            ) : null}
            </>,
            layer ?? document.body,
          )
        : null}
    </>
  );
}
