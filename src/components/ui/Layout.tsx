import { ArrowLeftIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '@primer/octicons-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { cx } from '../../lib/format';
import { Button } from './Button';
import styles from './Layout.module.scss';

export function Panel({
  title,
  description,
  actions,
  id,
  flush = false,
  className,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  id?: string;
  /** Removes body padding for edge-to-edge tables. */
  flush?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section id={id} className={cx(styles.panel, className)} aria-labelledby={title ? headingId : undefined}>
      {title || actions ? (
        <header className={styles.panelHeader}>
          <div className={styles.panelHeading}>
            {title ? (
              <h2 id={headingId} className={styles.panelTitle}>
                {title}
              </h2>
            ) : null}
            {description ? <p className={styles.panelDescription}>{description}</p> : null}
          </div>
          {actions ? <div className={styles.panelActions}>{actions}</div> : null}
        </header>
      ) : null}
      <div className={cx(styles.panelBody, flush && styles.flush)}>{children}</div>
    </section>
  );
}

export function PageHeader({
  title,
  description,
  onBack,
  backLabel = 'Automations',
  backDisabled = false,
  aside,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  backDisabled?: boolean;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className={styles.pageHeader}>
      {onBack ? (
        <Button
          variant="ghost"
          size="sm"
          className={styles.backButton}
          icon={<ArrowLeftIcon size={16} />}
          onClick={onBack}
          disabled={backDisabled}
        >
          {backLabel}
        </Button>
      ) : null}
      <div className={styles.pageTitleRow}>
        <h1 className={styles.pageTitle}>{title}</h1>
        {aside}
      </div>
      {description ? <p className={styles.pageDescription}>{description}</p> : null}
      {children}
    </header>
  );
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className={styles.stepper} aria-label="Progress">
      {steps.map((step, index) => (
        <li
          key={step}
          className={cx(styles.step, index < current && styles.stepDone, index === current && styles.stepCurrent)}
          aria-current={index === current ? 'step' : undefined}
        >
          <span className={styles.stepIndex} aria-hidden="true">
            {index < current ? <CheckIcon size={12} /> : index + 1}
          </span>
          <span>
            {step}
            {index < current ? <span className="visually-hidden"> (completed)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Pinned to the bottom of the page. Its height is published as --cp-action-bar-height, so a scroll rail stays above it. */
export function ActionBar({ info, children }: { info?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = ref.current;
    if (!bar) return undefined;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty('--cp-action-bar-height', `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--cp-action-bar-height');
    };
  }, []);
  return (
    <div ref={ref} className={styles.actionBar}>
      <div className={styles.actionBarInner}>
        <div className={styles.actionBarInfo}>{info}</div>
        <div className={styles.actionBarButtons}>{children}</div>
      </div>
    </div>
  );
}

export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  noun,
  onChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  noun: string;
  onChange: (page: number) => void;
}) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <nav className={styles.pagination} aria-label={`${noun} pages`}>
      <span>
        Showing {first.toLocaleString()}–{last.toLocaleString()} of {total.toLocaleString()} {noun}
      </span>
      <div className={styles.paginationButtons}>
        <Button
          size="sm"
          variant="secondary"
          icon={<ChevronLeftIcon size={16} />}
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          Previous
        </Button>
        <span aria-live="polite">
          Page {page.toLocaleString()} of {Math.max(pageCount, 1).toLocaleString()}
        </span>
        <Button size="sm" variant="secondary" disabled={page >= pageCount} onClick={() => onChange(page + 1)}>
          Next
          <ChevronRightIcon size={16} />
        </Button>
      </div>
    </nav>
  );
}

export function SummaryList({ items }: { items: { term: string; value: ReactNode }[] }) {
  return (
    <dl className={styles.summaryList}>
      {items.map((item) => (
        <div key={item.term} style={{ display: 'contents' }}>
          <dt>{item.term}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className={styles.disclosure}>
      <summary>
        <ChevronRightIcon size={16} aria-hidden="true" />
        {summary}
      </summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}

export function CodeBlock({ children, label }: { children: string; label: string }) {
  return (
    <pre className={styles.codeBlock} aria-label={label} tabIndex={0}>
      <code>{children}</code>
    </pre>
  );
}
