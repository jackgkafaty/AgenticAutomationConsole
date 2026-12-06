import { AlertFillIcon, XIcon } from '@primer/octicons-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { cx } from '../../lib/format';
import styles from './Form.module.scss';

export interface ControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

/** Label, hint, and error wiring for a single control. The control receives matching ARIA props. */
export function Field({
  label,
  hint,
  error,
  optional = false,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  className?: string;
  children: (props: ControlProps) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx(styles.field, className)}>
      <label id={`${id}-label`} htmlFor={id} className={styles.label}>
        {label}
        {optional ? <span className={styles.optional}>(optional)</span> : null}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className={styles.error}>
          <AlertFillIcon size={12} aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Groups related checkboxes or radios under one legend. */
export function Fieldset({
  legend,
  hint,
  error,
  className,
  children,
}: {
  legend: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className={cx(styles.field, className)}>
      <legend className={styles.label}>{legend}</legend>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
      {children}
      {error ? (
        <p className={styles.error} role="alert">
          <AlertFillIcon size={12} aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

export function TextInput({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cx(styles.input, className)} {...props} />;
}

export function SearchInput({ icon, className, ...props }: ComponentProps<'input'> & { icon: ReactNode }) {
  return (
    <span className={cx(styles.inputWithIcon, className)}>
      <span className={styles.leadingIcon} aria-hidden="true">
        {icon}
      </span>
      <input className={styles.input} {...props} />
    </span>
  );
}

export function TextArea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cx(styles.textarea, className)} {...props} />;
}

export function Checkbox({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <label className={cx(styles.check, disabled && styles.disabled, className)}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className={styles.checkText}>
        <span>{label}</span>
        {description ? <span className={styles.checkDescription}>{description}</span> : null}
      </span>
    </label>
  );
}

/** A Primer radio group: one option per line, each with a title and an optional description. */
export function RadioList<T extends string>({
  legend,
  hint,
  value,
  options,
  onChange,
  disabled = false,
  columns = false,
}: {
  legend: ReactNode;
  hint?: ReactNode;
  value: T;
  options: { value: T; title: ReactNode; description?: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Lays the options out side by side on wider screens. */
  columns?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={styles.field}>
      <legend className={styles.label}>{legend}</legend>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
      <div className={cx(styles.radioList, columns && styles.radioColumns)}>
        {options.map((option) => (
          <label key={option.value} className={cx(styles.check, disabled && styles.disabled)}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              disabled={disabled}
              onChange={() => onChange(option.value)}
            />
            <span className={styles.checkText}>
              <span>{option.title}</span>
              {option.description ? <span className={styles.checkDescription}>{option.description}</span> : null}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label className={styles.switchRow}>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className={styles.switchInput}
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-description` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.switchTrack} aria-hidden="true">
        <span className={styles.switchThumb} />
      </span>
      <span className={styles.switchText}>
        <span className={styles.switchLabel}>{label}</span>
        {description ? (
          <span id={`${id}-description`} className={styles.switchDescription}>
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
}

export interface Choice<T extends string> {
  value: T;
  title: string;
  description: ReactNode;
  icon?: ReactNode;
}

export function ChoiceCards<T extends string>({
  legend,
  hint,
  value,
  options,
  onChange,
  disabled = false,
}: {
  legend: ReactNode;
  hint?: ReactNode;
  value: T;
  options: Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <Fieldset legend={legend} hint={hint}>
      <div className={styles.choices}>
        {options.map((option) => (
          <label
            key={option.value}
            className={cx(
              styles.choice,
              option.value === value && styles.choiceSelected,
              disabled && option.value !== value && styles.choiceDisabled,
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              disabled={disabled}
              onChange={() => onChange(option.value)}
            />
            <span>
              <span className={styles.choiceTitle}>
                {option.icon}
                {option.title}
              </span>
              <span className={styles.choiceDescription}>{option.description}</span>
            </span>
          </label>
        ))}
      </div>
    </Fieldset>
  );
}

/** Free-form list input. Enter or a comma adds a value; pasted lines become separate values. */
export function ChipInput({
  id,
  values,
  onChange,
  placeholder,
  describedBy,
  invalid = false,
}: {
  id: string;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  describedBy?: string;
  invalid?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const parts = raw
      .split(/[\n,]/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) onChange([...values, ...parts.filter((part, index) => !values.includes(part) && parts.indexOf(part) === index)]);
    setDraft('');
  };
  return (
    <div className={cx(styles.chipInput, invalid && styles.chipInvalid)}>
      {values.map((value) => (
        <span key={value} className={styles.chip}>
          {value}
          <button type="button" aria-label={`Remove ${value}`} onClick={() => onChange(values.filter((entry) => entry !== value))}>
            <XIcon size={12} />
          </button>
        </span>
      ))}
      <input
        id={id}
        className={styles.chipField}
        value={draft}
        placeholder={values.length === 0 ? placeholder : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => add(draft)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add(draft);
          } else if (event.key === 'Backspace' && draft === '' && values.length > 0) {
            onChange(values.slice(0, -1));
          }
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData('text');
          if (/[\n,]/.test(text)) {
            event.preventDefault();
            add(draft + text);
          }
        }}
      />
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.segmented} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={styles.segmentedOption}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined ? (
            <span className={styles.segmentedCount}>{option.count.toLocaleString()}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
