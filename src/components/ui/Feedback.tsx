import {
  AlertFillIcon,
  CheckCircleFillIcon,
  DotFillIcon,
  InfoIcon,
  QuestionIcon,
  SkipIcon,
  XCircleFillIcon,
} from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { cx } from '../../lib/format';
import type { JobStatus } from '../../state/useJobRunner';
import styles from './Feedback.module.scss';

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export function Badge({ tone = 'neutral', icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cx(styles.badge, tone !== 'neutral' && styles[tone])}>
      {icon}
      {children}
    </span>
  );
}

const CALLOUT_ICONS: Record<Tone, ReactNode> = {
  neutral: <InfoIcon size={16} />,
  accent: <InfoIcon size={16} />,
  info: <InfoIcon size={16} />,
  success: <CheckCircleFillIcon size={16} />,
  warning: <AlertFillIcon size={16} />,
  danger: <XCircleFillIcon size={16} />,
};

export function Callout({
  tone = 'neutral',
  title,
  children,
  action,
  live = false,
  icon,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Announce the message to assistive technology when it appears. */
  live?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div
      className={cx(styles.callout, tone !== 'neutral' && styles[tone])}
      role={live ? (tone === 'danger' ? 'alert' : 'status') : undefined}
    >
      <span className={styles.calloutIcon} aria-hidden="true">
        {icon ?? CALLOUT_ICONS[tone]}
      </span>
      <div className={styles.calloutBody}>
        {title ? <p className={styles.calloutTitle}>{title}</p> : null}
        {children ? <div>{children}</div> : null}
      </div>
      {action ? <div className={styles.calloutAction}>{action}</div> : null}
    </div>
  );
}

export function Spinner({ size = 'md', label }: { size?: 'sm' | 'md' | 'lg'; label?: string }) {
  return (
    <span
      className={cx(styles.spinner, size === 'sm' && styles.spinnerSm, size === 'lg' && styles.spinnerLg)}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export interface ProgressSegment {
  value: number;
  tone: 'success' | 'danger' | 'warning' | 'neutral' | 'accent';
}

export function ProgressBar({
  label,
  total,
  segments,
  valueText,
}: {
  label: string;
  total: number;
  segments: ProgressSegment[];
  valueText?: string;
}) {
  const done = segments.reduce((sum, segment) => sum + segment.value, 0);
  const fractions = segments.map((segment) => (total > 0 ? segment.value / total : 0));
  const starts = fractions.map((_, index) => fractions.slice(0, index).reduce((sum, value) => sum + value, 0));
  return (
    <div
      className={styles.progress}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(total, 1)}
      aria-valuenow={done}
      aria-valuetext={valueText}
    >
      {segments.map((segment, index) => (
        <span
          key={`${segment.tone}-${index}`}
          className={cx(styles.segment, styles[segment.tone])}
          style={{ transform: `translateX(${(starts[index] ?? 0) * 100}%) scaleX(${fractions[index] ?? 0})` }}
        />
      ))}
    </div>
  );
}

const STATUS_META: Record<JobStatus, { label: string; className: string; icon: ReactNode }> = {
  pending: { label: 'Waiting', className: styles.statusPending ?? '', icon: <DotFillIcon size={16} /> },
  running: { label: 'In progress', className: styles.statusRunning ?? '', icon: <Spinner size="sm" /> },
  succeeded: { label: 'Done', className: styles.statusSucceeded ?? '', icon: <CheckCircleFillIcon size={16} /> },
  skipped: { label: 'Skipped', className: styles.statusSkipped ?? '', icon: <SkipIcon size={16} /> },
  failed: { label: 'Failed', className: styles.statusFailed ?? '', icon: <XCircleFillIcon size={16} /> },
  uncertain: { label: 'Unconfirmed', className: styles.statusUncertain ?? '', icon: <QuestionIcon size={16} /> },
};

export function StatusMark({ status, label }: { status: JobStatus; label?: string }) {
  const meta = STATUS_META[status];
  return (
    <span className={cx(styles.status, meta.className)}>
      <span aria-hidden="true">{meta.icon}</span>
      {label ?? meta.label}
    </span>
  );
}

export function Skeleton({ width = '100%' }: { width?: string }) {
  return <span className={styles.skeleton} style={{ width }} aria-hidden="true" />;
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className={styles.empty}>
      {icon ? (
        <span className={styles.emptyIcon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className={styles.emptyTitle}>{title}</p>
      {children ? <div className={styles.emptyBody}>{children}</div> : null}
    </div>
  );
}
