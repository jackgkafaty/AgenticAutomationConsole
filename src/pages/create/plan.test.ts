import { describe, expect, it } from 'vitest';
import type { Repository } from '../../api/types';
import type { JobItem } from '../../state/useJobRunner';
import { type CreatePlanRow, deployedRepositories } from './plan';

const repo = (name: string) => ({ id: name.length, name, full_name: `org/${name}` }) as Repository;
const row = (name: string, action: CreatePlanRow['action']): CreatePlanRow => ({ repo: repo(name), action, detail: '' });
const item = (name: string, status: JobItem['status'], resultId?: string): JobItem => ({
  key: `org/${name}`,
  label: `org/${name}`,
  status,
  resultId,
});

describe('deployedRepositories', () => {
  it('keeps repositories that have the automation after the deploy, and drops failed, unconfirmed, and blocked ones', () => {
    const rows = [
      row('created', 'create'),
      row('found', 'create'),
      row('bypass-failed', 'create'),
      row('failed', 'create'),
      row('unconfirmed', 'create'),
      row('existing', 'exists'),
      row('blocked', 'blocked'),
    ];
    const items = [
      item('created', 'succeeded', '1'),
      item('found', 'skipped', '2'),
      item('bypass-failed', 'failed', '3'),
      item('failed', 'failed'),
      item('unconfirmed', 'uncertain', '5'),
    ];
    expect(deployedRepositories(rows, items).map((entry) => entry.name)).toEqual(['created', 'found', 'bypass-failed', 'existing']);
  });
});
