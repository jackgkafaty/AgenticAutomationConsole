import { describe, expect, it } from 'vitest';
import type { Automation, Repository } from '../../api/types';
import { filterInventory, flattenInventory, groupByRepository, repoKey } from './inventory';

const repo = (name: string, id: number): Repository => ({
  id,
  name,
  full_name: `octodemo/${name}`,
  owner: { login: 'octodemo' },
  private: true,
  html_url: `https://github.com/octodemo/${name}`,
});

const automation = (id: string, name: string, repository?: Automation['repository'], type?: Automation['type']): Automation => ({
  id,
  name,
  repository,
  type,
});

describe('edit inventory', () => {
  it('keeps only this organization’s automations from the user-wide list, grouped by repository', () => {
    const rows = groupByRepository(
      [
        automation('a', 'Triage', { id: 1, owner: 'OctoDemo', name: 'api' }),
        automation('b', 'Docs', { id: 1, owner: 'octodemo', name: 'api' }),
        automation('c', 'Triage', { id: 9, owner: 'other-org', name: 'api' }),
        automation('d', 'Release notes', { id: 2, owner: 'octodemo', name: 'web' }),
        automation('e', 'Orphan'),
      ],
      'octodemo',
    );
    expect(rows.map((row) => [repoKey(row.repo.full_name), row.repo.owner.login, row.automations.map((entry) => entry.id)])).toEqual([
      ['octodemo/api', 'OctoDemo', ['a', 'b']],
      ['octodemo/web', 'octodemo', ['d']],
    ]);
  });

  it('lists each automation once, sorted by name and then repository', () => {
    const scanned = [{ repo: repo('web', 2), automations: [automation('d', 'Triage'), automation('x', 'Audit', undefined, 'shared')] }];
    const quick = [{ repo: repo('api', 1), automations: [automation('a', 'Triage')] }, { repo: repo('web', 2), automations: [automation('d', 'Triage')] }];
    expect(flattenInventory(scanned, quick).map((item) => `${item.automation.id}@${item.repo.name}`)).toEqual(['x@web', 'a@api', 'd@web']);
  });

  it('filters by automation or repository name and by type', () => {
    const items = flattenInventory([
      { repo: repo('api', 1), automations: [automation('a', 'Triage'), automation('b', 'Audit', undefined, 'shared')] },
      { repo: repo('web-triage', 2), automations: [automation('c', 'Docs', undefined, 'shared')] },
    ]);
    expect(filterInventory(items, 'triage', 'all').map((item) => item.automation.id)).toEqual(['c', 'a']);
    expect(filterInventory(items, '', 'shared').map((item) => item.automation.id)).toEqual(['b', 'c']);
    expect(filterInventory(items, '', 'personal').map((item) => item.automation.id)).toEqual(['a']);
  });
});
