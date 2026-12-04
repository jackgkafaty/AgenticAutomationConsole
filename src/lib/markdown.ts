export type MarkdownAction =
  | 'bold'
  | 'italic'
  | 'code'
  | 'link'
  | 'heading'
  | 'quote'
  | 'bullet'
  | 'numbered'
  | 'task'
  | 'codeblock';

export interface MarkdownEdit {
  /** Range of the original text to replace. */
  from: number;
  to: number;
  insert: string;
  /** Selection to restore after the edit, in the new text. */
  selectionStart: number;
  selectionEnd: number;
}

const WRAPS: Partial<Record<MarkdownAction, [string, string, string]>> = {
  bold: ['**', '**', 'bold text'],
  italic: ['_', '_', 'italic text'],
  code: ['`', '`', 'code'],
};

const LINE_PREFIXES: Partial<Record<MarkdownAction, string>> = {
  heading: '## ',
  quote: '> ',
  bullet: '- ',
  task: '- [ ] ',
};

/** Computes the text change a toolbar action makes. Pure, so the editor can apply it with native undo. */
export function markdownEdit(text: string, start: number, end: number, action: MarkdownAction): MarkdownEdit {
  const selected = text.slice(start, end);

  const wrap = WRAPS[action];
  if (wrap) {
    const [before, after, placeholder] = wrap;
    const body = selected || placeholder;
    const insert = `${before}${body}${after}`;
    return { from: start, to: end, insert, selectionStart: start + before.length, selectionEnd: start + before.length + body.length };
  }

  if (action === 'link') {
    const label = selected || 'link text';
    const insert = `[${label}](https://)`;
    const urlStart = start + label.length + 3;
    return { from: start, to: end, insert, selectionStart: urlStart, selectionEnd: urlStart + 'https://'.length };
  }

  if (action === 'codeblock') {
    const body = selected || 'code';
    const insert = `\`\`\`\n${body}\n\`\`\``;
    return { from: start, to: end, insert, selectionStart: start + 4, selectionEnd: start + 4 + body.length };
  }

  // Line-based actions apply to every line the selection touches and toggle off when all lines already have them.
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = text.indexOf('\n', end > start && text[end - 1] === '\n' ? end - 1 : end);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak;
  const lines = text.slice(lineStart, lineEnd).split('\n');
  const prefixFor = (index: number) => (action === 'numbered' ? `${index + 1}. ` : (LINE_PREFIXES[action] ?? ''));
  const matcher = action === 'numbered' ? /^\d+\. / : null;
  const hasPrefix = (line: string, index: number) => (matcher ? matcher.test(line) : line.startsWith(prefixFor(index)));
  const removing = lines.every((line, index) => line === '' || hasPrefix(line, index));
  const updated = lines.map((line, index) => {
    if (removing) return matcher ? line.replace(matcher, '') : line.slice(hasPrefix(line, index) ? prefixFor(index).length : 0);
    return `${prefixFor(index)}${line}`;
  });
  const insert = updated.join('\n');
  return { from: lineStart, to: lineEnd, insert, selectionStart: lineStart, selectionEnd: lineStart + insert.length };
}
