import { XIcon } from '@primer/octicons-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { cx } from '../../lib/format';
import styles from './Dialog.module.scss';

/**
 * A modal dialog on the browser's own `<dialog>`, like GitHub's: it keeps focus inside while open, closes with Escape
 * or the close button, and gives focus back to whatever opened it. Clicking outside closes it unless
 * `closeOnOutsideClick` is false, such as while work is under way. The first element marked `data-autofocus` gets
 * focus when it opens, and again whenever `focusKey` changes, such as when the dialog moves to its next step.
 */
export function Dialog({
  open,
  title,
  onClose,
  footer,
  closeOnOutsideClick = true,
  focusKey,
  className,
  children,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  closeOnOutsideClick?: boolean;
  focusKey?: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, [open, focusKey]);

  return (
    <dialog
      ref={ref}
      className={cx(styles.dialog, className)}
      aria-labelledby={titleId}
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
          {footer ? <div className={styles.footer}>{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
