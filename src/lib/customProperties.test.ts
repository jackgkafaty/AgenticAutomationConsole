import { describe, expect, it } from 'vitest';
import type { CustomPropertyDefinition, Repository } from '../api/types';
import { assignmentError, planValueChanges, propertyNameError, rejectedRepository, valuesAfterWrite } from './customProperties';

const flag: CustomPropertyDefinition = { property_name: 'Agentic', value_type: 'true_false', required: true, default_value: 'false' };
const tags: CustomPropertyDefinition = { property_name: 'tags', value_type: 'multi_select', allowed_values: ['a', 'b', 'c'] };
const repo = (name: string, custom_properties: Repository['custom_properties']) =>
  ({ id: name.length, name, full_name: `org/${name}`, custom_properties }) as Repository;

describe('propertyNameError', () => {
  it('suggests a name without spaces and rejects names that exist in another case', () => {
    expect(propertyNameError('Agentic Repository', [])).toBe('Names can’t contain spaces. Try “Agentic-Repository”.');
    expect(propertyNameError('cost$center#1', [])).toBeNull();
    expect(propertyNameError('agentic', [flag])).toBe('Agentic already exists.');
  });
});

describe('planValueChanges', () => {
  it('skips repositories already showing the value, including an inherited default and a reordered multi select', () => {
    const inherited = repo('inherited', { Agentic: 'false', tags: ['b', 'a'] });
    const explicit = repo('explicit', { Agentic: 'true' });

    const unset = planValueChanges([inherited, explicit], [{ property_name: 'Agentic', value: null }], [flag]);
    expect(unset.change.map((r) => r.name)).toEqual(['explicit']);

    const both = [
      { property_name: 'Agentic', value: 'false' },
      { property_name: 'tags', value: ['a', 'b'] },
    ];
    expect(planValueChanges([inherited], both, [flag, tags]).unchanged).toHaveLength(1);
    expect(planValueChanges([inherited], both, [flag, tags], true).change).toHaveLength(1);
  });
});

describe('valuesAfterWrite', () => {
  it('drops an unset optional property and brings back a required one’s default', () => {
    expect(
      valuesAfterWrite(
        { Agentic: 'true', tags: ['a'] },
        [
          { property_name: 'Agentic', value: null },
          { property_name: 'tags', value: null },
        ],
        [flag, tags],
      ),
    ).toEqual({ Agentic: 'false' });
  });
});

describe('rejectedRepository', () => {
  it('names the repository GitHub rejected, but never blames one for a value error', () => {
    expect(rejectedRepository('Repository name not found: App', ['app', 'web'])).toBe('app');
    expect(rejectedRepository('Repository web is archived', ['app', 'web'])).toBe('web');
    expect(rejectedRepository("Value 'yes' is not allowed for property 'Agentic'", ['yes'])).toBeNull();
  });
});

describe('assignmentError', () => {
  it('checks values against the property before anything is sent', () => {
    expect(assignmentError(flag, 'yes')).toBe('Choose true or false.');
    expect(assignmentError(tags, ['a', 'z'])).toBe('Choose only allowed values.');
    expect(assignmentError({ property_name: 'site', value_type: 'url' }, 'ftp://x')).toBe('Enter an http or https URL.');
    expect(assignmentError(flag, null)).toBeNull();
  });
});
