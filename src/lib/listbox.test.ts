import { describe, expect, it } from 'vitest';
import { filterOptions, moveActive, typeaheadMatch } from './listbox';

const options = [
  { value: 'auto', label: 'Auto' },
  { value: 'claude', label: 'Claude Opus', group: 'Anthropic' },
  { value: 'haiku', label: 'Claude Haiku', group: 'Anthropic', disabled: true },
  { value: 'gpt', label: 'GPT-6.2 Sol', group: 'OpenAI', description: 'Configurable reasoning' },
  { value: 'grok', label: 'Grok 4.7', group: 'xAI' },
];

describe('listbox navigation', () => {
  it('skips disabled options and stops at the ends', () => {
    expect(moveActive(options, 1, 1)).toBe(3);
    expect(moveActive(options, 3, -1)).toBe(1);
    expect(moveActive(options, 4, 1)).toBe(4);
    expect(moveActive(options, -1, -1)).toBe(4);
  });

  it('cycles through matches for a repeated letter and narrows on longer text', () => {
    expect(typeaheadMatch(options, 'a', -1)).toBe(0);
    expect(typeaheadMatch(options, 'g', 0)).toBe(3);
    expect(typeaheadMatch(options, 'gg', 3)).toBe(4);
    expect(typeaheadMatch(options, 'gr', 0)).toBe(4);
    expect(typeaheadMatch(options, 'claude h', 0)).toBe(-1);
  });

  it('filters by label, description, and group', () => {
    expect(filterOptions(options, 'openai').map((option) => option.value)).toEqual(['gpt']);
    expect(filterOptions(options, 'reasoning').map((option) => option.value)).toEqual(['gpt']);
    expect(filterOptions(options, ' ')).toHaveLength(options.length);
  });
});
