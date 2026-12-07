import { EditorSelection, EditorState, type StateCommand, type Transaction } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { insertLink, toggleLinePrefix, toggleMark } from './markdownCommands';

function run(command: StateCommand, doc: string, from: number, to = from) {
  let state = EditorState.create({ doc, selection: EditorSelection.single(from, to) });
  command({
    state,
    dispatch: (transaction: Transaction) => {
      state = transaction.state;
    },
  });
  const { main } = state.selection;
  return { doc: state.doc.toString(), selected: state.sliceDoc(main.from, main.to), cursor: main.head };
}

describe('toggleMark', () => {
  it('wraps the selection and keeps it selected, then takes the marks off from inside or outside them', () => {
    const doc = 'Label stale pull requests';
    const bold = run(toggleMark('**'), doc, 6, 11);

    expect(bold).toMatchObject({ doc: 'Label **stale** pull requests', selected: 'stale' });
    expect(run(toggleMark('**'), bold.doc, 8, 13).doc).toBe(doc);
    expect(run(toggleMark('**'), bold.doc, 6, 15).doc).toBe(doc);
  });

  it('puts the cursor between the marks when nothing is selected', () => {
    expect(run(toggleMark('`'), 'Run ', 4)).toMatchObject({ doc: 'Run ``', cursor: 5 });
  });
});

describe('insertLink', () => {
  it('links selected text with the url selected, and a selected address with the cursor in the brackets', () => {
    expect(run(insertLink, 'See the guide', 8, 13)).toMatchObject({ doc: 'See the [guide](url)', selected: 'url' });
    expect(run(insertLink, 'https://docs.github.com', 0, 23)).toMatchObject({ doc: '[](https://docs.github.com)', cursor: 1 });
  });
});

describe('toggleLinePrefix', () => {
  it('numbers the selected lines, skipping blank ones, and removes the numbers when every line has one', () => {
    const doc = 'Find stale pull requests\n\nLabel them stale';
    const numbered = run(toggleLinePrefix('number'), doc, 0, doc.length);

    expect(numbered.doc).toBe('1. Find stale pull requests\n\n2. Label them stale');
    expect(run(toggleLinePrefix('number'), numbered.doc, 0, numbered.doc.length).doc).toBe(doc);
  });
});
