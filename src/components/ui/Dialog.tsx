import { XIcon } from '@primer/octicons-react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { cx } from '../../lib/format';
import styles from './Dialog.module.scss';

/** Limits the dialog's centering to the page's content, beside the sidebar, rather than the whole window. */
function centerOnContent(dialog: HTMLDialogElement) {
  const content = document.getElementById('main')?.getBoundingClientRect();
  const start = content ? Math.max(0, content.left) : 0;
  const end = content ? Math.max(0, window.innerWidth - content.right) : 0;
  dialog.style.setProperty('--dialog-start', `${start}px`);
  dialog.style.setProperty('--dialog-end', `${end}px`);
}

/**
 * A modal dialog on the browser's own `<dialog>`, like GitHub's, centered over the page's content. It keeps focus inside
 * while open, closes with Escape or the close button, and gives focus back to whatever opened it. Clicking outside
 * closes it unless `closeOnOutsideClick` is false, such as while work is under way. Focus starts on the dialog itself,
 * or on an element marked `data-autofocus`, when it opens and whenever `focusKey` changes, such as at its next step.
 */
export function Dialog({
  open,
  title,
  onClose,
  footer,
  footerNote,
  size = 'medium',
  closeOnOutsideClick = true,
  focusKey,
  className,
  children,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  /** A short note at the left of the footer, such as what an action costs. */
  footerNote?: ReactNode;
  size?: 'medium' | 'large';
  closeOnOutsideClick?: boolean;
  focusKey?: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    if (!open) {
      if (dialog.open) dialog.close();
      return undefined;
    }
    centerOnContent(dialog);
    if (!dialog.open) dialog.showModal();
    const recenter = () => centerOnContent(dialog);
    window.addEventListener('resize', recenter);
    return () => window.removeEventListener('resize', recenter);
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (open) (dialog?.querySelector<HTMLElement>('[data-autofocus]') ?? dialog)?.focus();
  }, [open, focusKey]);

  return (
    <dialog
      ref={ref}
      className={cx(styles.dialog, styles[size], className)}
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(event) => {
        // Escape asks the owner to close, so the open state stays in one place.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (closeOnOutsideClick && event.target === event.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className={styles.frame}>
          <div className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
              <XIcon size={16} />
            </button>
          </div>
          <div className={styles.body}>{children}</div>
          {footer || footerNote ? (
            <div className={styles.footer}>
              {footerNote ? <p className={styles.footerNote}>{footerNote}</p> : null}
              {footer ? <div className={styles.actions}>{footer}</div> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
