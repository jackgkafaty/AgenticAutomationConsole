import { commonmarkLanguage, markdownLanguage } from '@codemirror/lang-markdown';
import { Language, syntaxTree } from '@codemirror/language';
import type { Range } from '@codemirror/state';
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { GFM, type MarkdownParser } from '@lezer/markdown';

/**
 * GitHub-flavored Markdown as GitHub renders it: CommonMark with tables, task lists, strikethrough, and bare links,
 * without the sub- and superscript syntax GitHub doesn't have. It shares lang-markdown's language data, so its
 * list-continuing Enter and Backspace and its paste-a-link handler recognize it.
 */
export const githubMarkdown = new Language(
  markdownLanguage.data,
  (commonmarkLanguage.parser as MarkdownParser).configure(GFM),
  [],
  'markdown',
);

const BULLETS = ['•', '◦', '▪'];

/** A list bullet as GitHub draws it at each nesting level, in place of `-`, `*`, or `+`. */
class BulletWidget extends WidgetType {
  readonly depth: number;

  constructor(depth: number) {
    super();
    this.depth = depth;
  }

  eq(other: BulletWidget) {
    return other.depth === this.depth;
  }

  toDOM() {
    const bullet = document.createElement('span');
    bullet.className = 'md-bullet';
    bullet.textContent = BULLETS[Math.min(this.depth, BULLETS.length) - 1];
    return bullet;
  }
}

/** A thematic break (`---`) drawn as GitHub's thick rule. */
class RuleWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const rule = document.createElement('span');
    rule.className = 'md-rule';
    return rule;
  }
}

/** A task list item's `[ ]` or `[x]` as a checkbox. Clicking it ticks or clears the item in the text. */
class TaskWidget extends WidgetType {
  readonly checked: boolean;

  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }

  eq(other: TaskWidget) {
    return other.checked === this.checked;
  }

  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'md-task';
    box.checked = this.checked;
    box.tabIndex = -1;
    box.setAttribute('aria-hidden', 'true');
    box.addEventListener('click', (event) => event.preventDefault());
    box.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const from = view.posAtDOM(box);
      const marker = view.state.sliceDoc(from, from + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({ changes: { from: from + 1, to: from + 2, insert: marker[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
    });
    return box;
  }
}

const line = (className: string) => Decoration.line({ class: className });
const mark = (className: string) => Decoration.mark({ class: className });

const HEADINGS = [1, 2, 3, 4, 5, 6].map((level) => line(`md-heading md-h${level}`));
const QUOTE = line('md-quote');
const LIST = line('md-list');
const CODE_LINE = line('md-code-line');
const CODE_FIRST = line('md-code-first');
const CODE_LAST = line('md-code-last');
const HIDDEN = Decoration.replace({});
const RULE = Decoration.replace({ widget: new RuleWidget() });
const SYNTAX = mark('md-syntax');
const STYLES: Record<string, Decoration> = {
  Emphasis: mark('md-em'),
  StrongEmphasis: mark('md-strong'),
  Strikethrough: mark('md-del'),
  InlineCode: mark('md-code'),
  TableHeader: mark('md-table-header'),
};
const LINK = mark('md-link');
const LINK_TARGET = mark('md-url');
const HTML = mark('md-html');
const LINK_PARENTS = new Set(['Link', 'Image', 'Autolink', 'LinkReference']);
const HTML_NODES = new Set(['HTMLBlock', 'HTMLTag', 'Comment', 'CommentBlock', 'ProcessingInstruction', 'ProcessingInstructionBlock']);

/**
 * Styles the Markdown as GitHub renders it. Lines the cursor or selection isn't on hide their Markdown marks, so they
 * look rendered: `**`, backticks, `#`, `>`, link targets, and code fences disappear, bullets and task boxes are drawn,
 * and `---` becomes a rule. The lines being edited keep every mark, muted, so the text is always exactly what's
 * saved. When the editor doesn't have focus, every line looks rendered.
 */
function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const { doc } = state;
  const active = new Set<number>();
  if (view.hasFocus) {
    for (const range of state.selection.ranges) {
      const last = doc.lineAt(range.to).number;
      for (let number = doc.lineAt(range.from).number; number <= last; number++) active.add(number);
    }
  }
  const isActive = (position: number) => active.has(doc.lineAt(position).number);
  const decorations: Range<Decoration>[] = [];
  const add = (decoration: Decoration, from: number, to: number) => {
    if (to > from) decorations.push(decoration.range(from, to));
  };
  const addLine = (decoration: Decoration, position: number) => decorations.push(decoration.range(position));
  const eachLine = (from: number, to: number, decoration: Decoration) => {
    for (let position = from; position <= to; ) {
      const current = doc.lineAt(position);
      addLine(decoration, current.from);
      position = current.to + 1;
    }
  };
  // A Markdown mark: hidden where the line isn't being edited, muted where it is. Never across a line break.
  const markup = (from: number, to: number) => {
    if (to <= from || doc.sliceString(from, to).includes('\n')) return;
    add(isActive(from) ? SYNTAX : HIDDEN, from, to);
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const { name } = node;
        const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
        if (heading) {
          const end = name.startsWith('Setext') ? doc.lineAt(node.to).from - 1 : node.to;
          eachLine(node.from, Math.max(node.from, end), HEADINGS[Number(heading[1]) - 1]);
          return;
        }
        if (STYLES[name]) add(STYLES[name], node.from, node.to);

        switch (name) {
          case 'HeaderMark': {
            const parent = node.node.parent;
            if (!parent?.name.startsWith('ATX')) return markup(node.from, node.to);
            // The opening `## ` goes with the space after it; a closing ` ##` with the space before it.
            if (node.from === parent.from || doc.sliceString(parent.from, node.from).trim() === '') {
              return markup(node.from, doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to);
            }
            return markup(doc.sliceString(node.from - 1, node.from) === ' ' ? node.from - 1 : node.from, node.to);
          }
          case 'EmphasisMark':
          case 'StrikethroughMark':
          case 'Escape':
            return markup(node.from, name === 'Escape' ? node.from + 1 : node.to);
          case 'CodeMark':
            if (node.node.parent?.name === 'InlineCode') markup(node.from, node.to);
            return;
          case 'QuoteMark':
            return markup(node.from, doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to);
          case 'Blockquote':
            eachLine(node.from, node.to, QUOTE);
            return;
          case 'BulletList':
          case 'OrderedList':
            // Lists sit indented, as GitHub draws them; nested lists keep their own spaces on top.
            if (node.node.parent?.name === 'Document') eachLine(node.from, node.to, LIST);
            return;
          case 'FencedCode':
          case 'CodeBlock': {
            const first = doc.lineAt(node.from);
            const last = doc.lineAt(node.to);
            eachLine(first.from, last.from, CODE_LINE);
            addLine(CODE_FIRST, first.from);
            addLine(CODE_LAST, last.from);
            if (name === 'FencedCode') {
              // The fences, and the language after the opening one, leave empty padding lines when not edited.
              const fences = node.node.getChildren('CodeMark');
              const opening = fences[0];
              const closing = fences.length > 1 ? fences[fences.length - 1] : undefined;
              if (opening) markup(opening.from, doc.lineAt(opening.from).to);
              if (closing) markup(closing.from, doc.lineAt(closing.from).to);
            }
            return false;
          }
          case 'ListMark': {
            const item = node.node.parent;
            const list = item?.parent;
            if (list?.name !== 'BulletList') return;
            // A task item shows only its checkbox, as GitHub does.
            if (item?.getChild('Task')) return markup(node.from, node.to + 1);
            if (isActive(node.from)) return add(SYNTAX, node.from, node.to);
            let depth = 1;
            for (let parent = list.parent; parent; parent = parent.parent) {
              if (parent.name === 'BulletList' || parent.name === 'OrderedList') depth++;
            }
            return add(Decoration.replace({ widget: new BulletWidget(depth) }), node.from, node.to);
          }
          case 'TaskMarker': {
            if (isActive(node.from)) return add(SYNTAX, node.from, node.to);
            const checked = /x/i.test(doc.sliceString(node.from + 1, node.to - 1));
            return add(Decoration.replace({ widget: new TaskWidget(checked) }), node.from, node.to);
          }
          case 'Link':
          case 'Image': {
            const [open, close] = node.node.getChildren('LinkMark');
            if (!open || !close || open.from !== node.from) return;
            add(LINK, open.to, close.from);
            markup(open.from, open.to);
            // `](address "title")`: hidden with the rest of the marks, or a muted target while the line is edited.
            if (isActive(close.from)) add(LINK_TARGET, close.from, node.to);
            else markup(close.from, node.to);
            return;
          }
          case 'Autolink': {
            const address = node.node.getChild('URL');
            if (address) add(LINK, address.from, address.to);
            for (const angle of node.node.getChildren('LinkMark')) markup(angle.from, angle.to);
            return false;
          }
          case 'URL':
            if (!LINK_PARENTS.has(node.node.parent?.name ?? '')) add(LINK, node.from, node.to);
            return;
          case 'HorizontalRule':
            return add(isActive(node.from) ? SYNTAX : RULE, node.from, node.to);
          case 'TableDelimiter':
            return add(SYNTAX, node.from, node.to);
          case 'LinkReference':
            add(SYNTAX, node.from, node.to);
            return false;
          default:
            if (HTML_NODES.has(name)) {
              add(HTML, node.from, node.to);
              return false;
            }
        }
      },
    });
  }
  return Decoration.set(decorations, true);
}

export const markdownLivePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        update.focusChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = decorate(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
