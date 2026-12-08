import type { ComponentProps, ReactNode } from 'react';
import { cx } from '../../lib/format';
import styles from './Button.module.scss';
import { Spinner } from './Feedback';

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerSolid';
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  loading?: boolean;
  /** Renders a square icon button; `aria-label` is then required for an accessible name. */
  iconOnly?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  loading = false,
  iconOnly = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(styles.button, styles[variant], size !== 'md' && styles[size], iconOnly && styles.iconOnly, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner size="sm" /> : icon}
      {children !== undefined && children !== null && children !== false ? (
        <span className={styles.label}>{children}</span>
      ) : null}
    </button>
  );
}

/** A link that looks like a button, for opening a page such as one on github.com. */
export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  icon,
  className,
  children,
  ...rest
}: ComponentProps<'a'> & Pick<ButtonProps, 'variant' | 'size' | 'icon'>) {
  return (
    <a className={cx(styles.button, styles[variant], size !== 'md' && styles[size], className)} {...rest}>
      {icon}
      <span className={styles.label}>{children}</span>
    </a>
  );
}
