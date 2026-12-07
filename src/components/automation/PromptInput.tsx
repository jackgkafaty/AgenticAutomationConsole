import { lazy, type ReactNode, Suspense } from 'react';
import { cx } from '../../lib/format';
import type { ControlProps } from '../ui/Form';
import styles from './AutomationForm.module.scss';

// The editor is the form's one large dependency, so it loads with the form instead of with the app.
const PromptEditor = lazy(() => import('./PromptEditor'));

/** The prompt box: the hybrid Markdown editor, with a footer for the model picker and Copilot. */
export function PromptInput({
  control,
  invalid,
  value,
  placeholder,
  onChange,
  footer,
}: {
  control: ControlProps;
  invalid: boolean;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  footer: ReactNode;
}) {
  return (
    <div className={cx(styles.promptBox, invalid && styles.promptInvalid)}>
      <Suspense fallback={<div className={styles.promptLoading} />}>
        <PromptEditor
          id={control.id}
          labelId={`${control.id}-label`}
          describedBy={control['aria-describedby']}
          invalid={control['aria-invalid']}
          value={value}
          placeholder={placeholder}
          onChange={onChange}
        />
      </Suspense>
      <div className={styles.promptFooter}>{footer}</div>
    </div>
  );
}
