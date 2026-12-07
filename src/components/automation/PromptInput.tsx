import { MarkdownIcon } from '@primer/octicons-react';
import { type KeyboardEvent, lazy, type ReactNode, Suspense, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../../lib/format';
import type { ControlProps } from '../ui/Form';
import styles from './AutomationForm.module.scss';
import MarkdownPreview from './MarkdownPreview';

// The editor is the form's one large dependency, so it loads with the form instead of with the app.
const PromptEditor = lazy(() => import('./PromptEditor'));

const MARKDOWN_HELP =
  'https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax';

type Mode = 'write' | 'preview';
const MODES: Mode[] = ['write', 'preview'];

/**
 * The prompt box, laid out like GitHub's comment box: Write and Preview tabs, the hybrid Markdown editor or the prompt
 * as GitHub renders it, and a footer for the model picker and Copilot. ⌘⇧P (Ctrl+Shift+P) switches tabs, as on GitHub.
 */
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
  const id = useId();
  const [mode, setMode] = useState<Mode>('write');
  const [focusTarget, setFocusTarget] = useState<'tab' | 'editor' | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusTarget) return;
    const target =
      focusTarget === 'tab'
        ? box.current?.querySelector<HTMLElement>(`#${CSS.escape(`${id}-${mode}-tab`)}`)
        : box.current?.querySelector<HTMLElement>('.cm-content');
    target?.focus();
  }, [focusTarget, mode, id]);

  const show = (next: Mode, focus: 'tab' | 'editor' | null) => {
    setMode(next);
    setFocusTarget(focus);
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = MODES.indexOf(mode);
    const targets: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: MODES.length - 1 };
    if (!(event.key in targets)) return;
    event.preventDefault();
    show(MODES[(targets[event.key] + MODES.length) % MODES.length], 'tab');
  };

  const onBoxKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'p') return;
    event.preventDefault();
    show(mode === 'write' ? 'preview' : 'write', mode === 'write' ? 'tab' : 'editor');
  };

  return (
    <div className={cx(styles.promptBox, invalid && styles.promptInvalid)} ref={box} onKeyDown={onBoxKey}>
      <div className={styles.promptTabs}>
        <div role="tablist" aria-label="Prompt" className={styles.promptTabList}>
          {MODES.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`${id}-${tab}-tab`}
              aria-selected={mode === tab}
              aria-controls={`${id}-${tab}`}
              tabIndex={mode === tab ? 0 : -1}
              className={styles.promptTab}
              onClick={() => show(tab, null)}
              onKeyDown={onTabKey}
            >
              {tab === 'write' ? 'Write' : 'Preview'}
            </button>
          ))}
        </div>
        <a
          className={styles.promptHelp}
          href={MARKDOWN_HELP}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Markdown is supported"
          title="Styling with Markdown is supported"
        >
          <MarkdownIcon size={16} />
          <span className={styles.promptHelpText}>Markdown is supported</span>
        </a>
      </div>

      <div role="tabpanel" id={`${id}-write`} aria-labelledby={`${id}-write-tab`} hidden={mode !== 'write'}>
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
      </div>

      <div
        role="tabpanel"
        id={`${id}-preview`}
        aria-labelledby={`${id}-preview-tab`}
        hidden={mode !== 'preview'}
        className={styles.promptPreview}
        tabIndex={0}
      >
        {value.trim() ? <MarkdownPreview source={value} wide /> : <p className={styles.promptEmpty}>Nothing to preview</p>}
      </div>

      <div className={styles.promptFooter}>{footer}</div>
    </div>
  );
}
