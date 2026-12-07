import '../../lib/editorStyles';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdownKeymap, pasteURLAsLink } from '@codemirror/lang-markdown';
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { useEffect, useRef, useState } from 'react';
import { markdownFormattingKeymap } from '../../lib/markdownCommands';
import { githubMarkdown, markdownLivePreview } from './markdownLivePreview';
import styles from './PromptEditor.module.scss';

/** Marks a change made from outside, such as Copilot's improved prompt, so it isn't reported back as typing. */
const fromOutside = Annotation.define<boolean>();

export interface PromptEditorProps {
  /** The form field's control ID, so validation and the label find the editor. */
  id: string;
  /** The ID of the visible label, which names the editor for assistive technology. */
  labelId: string;
  describedBy?: string;
  invalid?: boolean;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}

function attributes({ id, labelId, describedBy, invalid }: Pick<PromptEditorProps, 'id' | 'labelId' | 'describedBy' | 'invalid'>) {
  return EditorView.contentAttributes.of({
    id,
    'aria-labelledby': labelId,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(invalid ? { 'aria-invalid': 'true' } : {}),
    'aria-required': 'true',
    spellcheck: 'true',
    autocorrect: 'on',
    autocapitalize: 'sentences',
  });
}

/**
 * The prompt box's Markdown editor, a hybrid like GitHub's own: you type Markdown, and it looks the way GitHub renders
 * it, with the marks showing only on the lines being edited. The text is never rewritten, so what's saved is exactly
 * what was typed. Built on CodeMirror, with GitHub's formatting shortcuts, list continuation, undo, and paste-a-link.
 */
export default function PromptEditor({ id, labelId, describedBy, invalid, value, placeholder, onChange }: PromptEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const report = useRef(onChange);
  const [setup] = useState(() => ({ value, placeholder, compartment: new Compartment() }));

  useEffect(() => {
    report.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: setup.value,
        extensions: [
          githubMarkdown,
          markdownLivePreview,
          history(),
          EditorView.lineWrapping,
          placeholderText(setup.placeholder),
          pasteURLAsLink,
          Prec.high(keymap.of([...markdownFormattingKeymap, ...markdownKeymap])),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          setup.compartment.of([]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(fromOutside))) {
              report.current(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [setup]);

  useEffect(() => {
    view.current?.dispatch({ effects: setup.compartment.reconfigure(attributes({ id, labelId, describedBy, invalid })) });
  }, [setup, id, labelId, describedBy, invalid]);

  // A new value from outside replaces the text as one change, which undo can take back.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current !== value) {
      editor.dispatch({ changes: { from: 0, to: current.length, insert: value }, annotations: fromOutside.of(true) });
    }
  }, [value]);

  // A contenteditable isn't labelable, so clicking the label focuses the editor here instead.
  useEffect(() => {
    const label = document.getElementById(labelId);
    if (!label) return;
    const focus = () => view.current?.focus();
    label.addEventListener('click', focus);
    return () => label.removeEventListener('click', focus);
  }, [labelId]);

  return <div ref={host} className={styles.editor} />;
}
