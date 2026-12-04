import { describe, expect, it } from 'vitest';
import type { Automation } from '../../api/types';
import { matchRows, nameSuggestions } from './plan';

const automation = (id: string, name: string, repo: string, type: Automation['type'] = 'shared', owner = 'octodemo'): Automation => ({
  id,
  name,
  type,
  repository: { id: repo.length, owner, name: repo },
});

describe('delete matching', () => {
  it('returns only repositories that hold the exact name and type, and skips repositories with duplicates', () => {
    const rows = matchRows(
      [
        automation('1', 'Triage', 'api'),
        automation('2', 'triage', 'web'),
        automation('3', 'Triage', 'web', 'personal'),
        automation('4', 'Triage', 'docs'),
        automation('5', 'Triage', 'docs'),
        automation('6', 'Triage', 'api', 'shared', 'other-org'),
      ],
      'octodemo',
      { name: 'Triage', type: 'shared' },
    );
    expect(rows.map((row) => [row.repo.full_name, row.action, row.automation?.id])).toEqual([
      ['octodemo/api', 'delete', '1'],
      ['octodemo/docs', 'ambiguous', undefined],
    ]);
  });

  it('suggests each name once per type, most widely deployed first', () => {
    const suggestions = nameSuggestions(
      [
        automation('1', 'Docs', 'api'),
        automation('2', 'Triage', 'api'),
        automation('3', 'Triage', 'web'),
        automation('4', 'Triage', 'web'),
        automation('5', 'Triage', 'api', 'personal'),
        automation('6', 'Elsewhere', 'api', 'shared', 'other-org'),
      ],
      'octodemo',
    );
    expect(suggestions).toEqual([
      { name: 'Triage', type: 'shared', repositories: 2 },
      { name: 'Docs', type: 'shared', repositories: 1 },
      { name: 'Triage', type: 'personal', repositories: 1 },
    ]);
  });
});
