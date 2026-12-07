import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type Line,
  type StateCommand,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import type { KeyBinding } from '@codemirror/view';

function format(state: EditorState, dispatch: (transaction: Transaction) => void, spec: TransactionSpec) {
  dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input.format' }));
  return true;
}

/**
 * Wraps each selection in a Markdown mark, such as `**` for bold, keeping the text selected. When the selection is
 * already wrapped, inside or just outside it, the mark is removed instead. With nothing selected, the cursor goes
 * between the two marks.
 */
export function toggleMark(mark: string): StateCommand {
  const size = mark.length;
  return ({ state, dispatch }) =>
    format(
      state,
      dispatch,
      state.changeByRange((range) => {
        const text = state.sliceDoc(range.from, range.to);
        if (state.sliceDoc(range.from - size, range.from) === mark && state.sliceDoc(range.to, range.to + size) === mark) {
          return {
            changes: [
              { from: range.from - size, to: range.from },
              { from: range.to, to: range.to + size },
            ],
            range: EditorSelection.range(range.from - size, range.to - size),
          };
        }
        if (text.length >= size * 2 && text.startsWith(mark) && text.endsWith(mark)) {
          return {
            changes: { from: range.from, to: range.to, insert: text.slice(size, -size) },
            range: EditorSelection.range(range.from, range.to - size * 2),
          };
        }
        return {
          changes: [
            { from: range.from, insert: mark },
            { from: range.to, insert: mark },
          ],
          range: EditorSelection.range(range.from + size, range.to + size),
        };
      }),
    );
}

/**
 * Turns each selection into a link, as GitHub does: selected text becomes `[text](url)` with `url` selected to type
 * over, and a selected address becomes `[](address)` with the cursor in the brackets.
 */
export const insertLink: StateCommand = ({ state, dispatch }) =>
  format(
    state,
    dispatch,
    state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to);
      if (/^https?:\/\/\S+$/.test(text)) {
        return { changes: { from: range.from, to: range.to, insert: `[](${text})` }, range: EditorSelection.cursor(range.from + 1) };
      }
      const url = range.from + text.length + 3;
      return {
        changes: { from: range.from, to: range.to, insert: `[${text}](url)` },
        range: text ? EditorSelection.range(url, url + 3) : EditorSelection.cursor(range.from + 1),
      };
    }),
  );

const LINE_PREFIXES = {
  quote: { pattern: /^> ?/, prefix: () => '> ' },
  bullet: { pattern: /^[-*+] /, prefix: () => '- ' },
  number: { pattern: /^\d+[.)] /, prefix: (index: number) => `${index + 1}. ` },
} as const;

/**
 * Starts each selected line with a quote mark, a bullet, or a number, or removes it when every line already has one.
 * Blank lines are skipped unless the selection is a single line, so a list can be started on an empty line.
 */
export function toggleLinePrefix(kind: keyof typeof LINE_PREFIXES): StateCommand {
  const { pattern, prefix } = LINE_PREFIXES[kind];
  return ({ state, dispatch }) => {
    const lines = new Map<number, Line>();
    for (const range of state.selection.ranges) {
      const last = state.doc.lineAt(range.to).number;
      for (let number = state.doc.lineAt(range.from).number; number <= last; number++) {
        lines.set(number, state.doc.line(number));
      }
    }
    const ordered = [...lines.values()].sort((a, b) => a.from - b.from);
    const targets = ordered.length === 1 ? ordered : ordered.filter((line) => line.text.trim() !== '');
    const remove = targets.length > 0 && targets.every((line) => pattern.test(line.text));
    const changes = targets.flatMap((line, index): ChangeSpec[] => {
      const existing = pattern.exec(line.text)?.[0];
      if (remove) return existing ? [{ from: line.from, to: line.from + existing.length }] : [];
      return existing ? [] : [{ from: line.from, insert: prefix(index) }];
    });
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: 'input.format' }));
    return true;
  };
}

/** GitHub's Markdown shortcuts for comment boxes. */
export const markdownFormattingKeymap: readonly KeyBinding[] = [
  { key: 'Mod-b', run: toggleMark('**') },
  { key: 'Mod-i', run: toggleMark('_') },
  { key: 'Mod-e', run: toggleMark('`') },
  { key: 'Mod-k', run: insertLink },
  { key: 'Mod-Shift-.', run: toggleLinePrefix('quote') },
  { key: 'Mod-Shift-7', run: toggleLinePrefix('number') },
  { key: 'Mod-Shift-8', run: toggleLinePrefix('bullet') },
];
