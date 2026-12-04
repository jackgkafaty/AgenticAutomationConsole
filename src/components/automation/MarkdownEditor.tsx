import {
  BoldIcon,
  CodeIcon,
  CodeSquareIcon,
  HeadingIcon,
  ItalicIcon,
  LinkIcon,
  ListOrderedIcon,
  ListUnorderedIcon,
  QuoteIcon,
  TasklistIcon,
} from '@primer/octicons-react';
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import { cx } from '../../lib/format';
import { type MarkdownAction, markdownEdit } from '../../lib/markdown';
import { LazyMarkdownPreview } from './LazyMarkdownPreview';
import styles from './MarkdownEditor.module.scss';

const TOOLS: { action: MarkdownAction; label: string; icon: ReactNode; shortcut?: string }[] = [
  { action: 'heading', label: 'Heading', icon: <HeadingIcon size={16} /> },
  { action: 'bold', label: 'Bold', icon: <BoldIcon size={16} />, shortcut: 'b' },
  { action: 'italic', label: 'Italic', icon: <ItalicIcon size={16} />, shortcut: 'i' },
  { action: 'quote', label: 'Quote', icon: <QuoteIcon size={16} /> },
  { action: 'code', label: 'Inline code', icon: <CodeIcon size={16} />, shortcut: 'e' },
  { action: 'codeblock', label: 'Code block', icon: <CodeSquareIcon size={16} /> },
  { action: 'link', label: 'Link', icon: <LinkIcon size={16} />, shortcut: 'k' },
  { action: 'bullet', label: 'Bulleted list', icon: <ListUnorderedIcon size={16} /> },
  { action: 'numbered', label: 'Numbered list', icon: <ListOrderedIcon size={16} /> },
  { action: 'task', label: 'Task list', icon: <TasklistIcon size={16} /> },
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Markdown prompt editor. The text is sent exactly as written; Markdown only affects the preview. */
export function MarkdownEditor({
  id,
  value,
  onChange,
  describedBy,
  invalid = false,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  describedBy?: string;
  invalid?: boolean;
  placeholder?: string;
}) {
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const tabsId = useId();

  const apply = (action: MarkdownAction) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const edit = markdownEdit(value, textarea.selectionStart, textarea.selectionEnd, action);
    textarea.focus();
    textarea.setSelectionRange(edit.from, edit.to);
    // insertText keeps the browser's undo history; fall back to a controlled update where it's unsupported.
    const inserted = document.execCommand('insertText', false, edit.insert);
    if (!inserted) onChange(value.slice(0, edit.from) + edit.insert + value.slice(edit.to));
    requestAnimationFrame(() => textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(isMac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
    const tool = TOOLS.find((candidate) => candidate.shortcut === event.key.toLowerCase());
    if (!tool) return;
    event.preventDefault();
    apply(tool.action);
  };

  const lines = value === '' ? 0 : value.split('\n').length;
  return (
    <div className={cx(styles.editor, invalid && styles.invalid)}>
      <div className={styles.toolbar}>
        <div className={styles.tabs} role="tablist" aria-label="Prompt editor">
          <button
            type="button"
            role="tab"
            id={`${tabsId}-write`}
            aria-selected={tab === 'write'}
            aria-controls={`${tabsId}-write-panel`}
            className={styles.tab}
            onClick={() => setTab('write')}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            id={`${tabsId}-preview`}
            aria-selected={tab === 'preview'}
            aria-controls={`${tabsId}-preview-panel`}
            className={styles.tab}
            onClick={() => setTab('preview')}
          >
            Preview
          </button>
        </div>
        <div className={styles.formatting} role="toolbar" aria-label="Formatting">
          {TOOLS.map((tool, index) => (
            <span key={tool.action} style={{ display: 'contents' }}>
              {index === 3 || index === 7 ? <span className={styles.divider} aria-hidden="true" /> : null}
              <button
                type="button"
                className={styles.formatButton}
                aria-label={tool.shortcut ? `${tool.label} (${isMac ? '⌘' : 'Ctrl+'}${tool.shortcut.toUpperCase()})` : tool.label}
                title={tool.label}
                disabled={tab !== 'write'}
                onClick={() => apply(tool.action)}
              >
                {tool.icon}
              </button>
            </span>
          ))}
        </div>
      </div>
      <div id={`${tabsId}-write-panel`} role="tabpanel" aria-labelledby={`${tabsId}-write`} hidden={tab !== 'write'}>
        <textarea
          ref={textareaRef}
          id={id}
          className={styles.textarea}
          value={value}
          placeholder={placeholder}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          spellCheck
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        id={`${tabsId}-preview-panel`}
        role="tabpanel"
        aria-labelledby={`${tabsId}-preview`}
        hidden={tab !== 'preview'}
        className={styles.preview}
      >
        {value.trim() ? <LazyMarkdownPreview source={value} /> : <p className={styles.emptyPreview}>Nothing to preview yet.</p>}
      </div>
      <div className={styles.footer}>
        <span>Markdown supported. The prompt is sent exactly as written.</span>
        <span>
          {value.length.toLocaleString()} characters · {lines.toLocaleString()} {lines === 1 ? 'line' : 'lines'}
        </span>
      </div>
    </div>
  );
}
