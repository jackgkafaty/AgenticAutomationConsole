import { type RefObject, useEffect, useRef, useState } from 'react';
import { cx } from '../../lib/format';
import styles from './ScrollRail.module.scss';

/**
 * A wide table's horizontal scrollbar. At the `bottom` it's pinned to the window while the table runs past it, so it's
 * in reach without scrolling to the table's end; at the `top` it sits just above the column headings. Rails move with
 * the table's own scrolling, and with each other, and show only while the table is wider than its box.
 */
export function ScrollRail({ target, edge = 'bottom' }: { target: RefObject<HTMLElement | null>; edge?: 'top' | 'bottom' }) {
  const rail = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const [needed, setNeeded] = useState(false);

  useEffect(() => {
    const box = target.current;
    const bar = rail.current;
    const inner = spacer.current;
    if (!box || !bar || !inner) return undefined;
    const measure = () => {
      inner.style.width = `${box.scrollWidth}px`;
      setNeeded(box.scrollWidth > box.clientWidth + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    measure();
    // Each side copies the other's position; a copy that changes nothing fires no further scroll.
    const fromBox = () => {
      if (bar.scrollLeft !== box.scrollLeft) bar.scrollLeft = box.scrollLeft;
    };
    const fromBar = () => {
      if (box.scrollLeft !== bar.scrollLeft) box.scrollLeft = bar.scrollLeft;
    };
    box.addEventListener('scroll', fromBox, { passive: true });
    bar.addEventListener('scroll', fromBar, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', fromBox);
      bar.removeEventListener('scroll', fromBar);
    };
  }, [target]);

  // A rail that was hidden starts where the table is.
  useEffect(() => {
    if (needed && rail.current && target.current) rail.current.scrollLeft = target.current.scrollLeft;
  }, [needed, target]);

  return (
    <div ref={rail} className={cx(styles.rail, styles[edge])} hidden={!needed} aria-hidden="true">
      <div ref={spacer} className={styles.spacer} />
    </div>
  );
}
