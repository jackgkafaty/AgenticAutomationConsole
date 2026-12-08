import { describe, expect, it } from 'vitest';
import type { Automation, AutomationRevision } from '../api/types';
import { isThisSave, replacedBetween, restrictionsSince } from './automationSave';

const ME = 1;
const SOMEONE_ELSE = 2;
const automation = (fields: Partial<Automation>): Automation => ({
  id: 'A',
  name: 'Triage',
  type: 'shared',
  enabled: true,
  prompt: 'Triage new issues',
  require_actor_write_permission: false,
  ...fields,
});
const revision = (revision_number: number, editor_id: number, snapshot: Automation): AutomationRevision => ({
  id: `r${revision_number}`,
  revision_number,
  editor_id,
  changed_at: snapshot.updated_at ?? '',
  snapshot,
});

describe('isThisSave', () => {
  it('takes only the revision with this save’s exact time, not a trigger change the same account saved elsewhere', () => {
    const saved = automation({ triggers: { issue_opened: { query: 'is:open label:bug' } }, updated_at: '2026-01-01T00:00:01.000000002Z' });
    const elsewhere = automation({ triggers: { issue_opened: { query: 'is:open label:security' } }, updated_at: '2026-01-01T00:00:01.000000001Z' });

    expect(isThisSave(revision(2, ME, elsewhere), saved, ['triggers'], ME)).toBe(false);
    expect(isThisSave(revision(3, ME, saved), saved, ['triggers'], ME)).toBe(true);
  });
});

describe('replacedBetween', () => {
  const start = revision(1, SOMEONE_ELSE, automation({ updated_at: '2026-01-01T00:00:01Z' }));
  const ours = revision(3, ME, automation({ prompt: 'Close stale issues', updated_at: '2026-01-01T00:00:03Z' }));

  it('reports a change saved between the version this save read and its own', () => {
    const theirs = revision(2, SOMEONE_ELSE, automation({ prompt: 'Label new issues', updated_at: '2026-01-01T00:00:02Z' }));

    expect(replacedBetween([ours, theirs, start], start, ours, ['prompt'])).toMatchObject({ status: 'replaced', fields: ['prompt'] });
  });

  it('doesn’t report a save that set the same value at the same moment', () => {
    const same = revision(2, SOMEONE_ELSE, automation({ prompt: 'Close stale issues', updated_at: '2026-01-01T00:00:02Z' }));

    expect(replacedBetween([ours, same, start], start, ours, ['prompt'])).toBeNull();
  });
});

describe('restrictionsSince', () => {
  const wide = { issue_opened: { query: 'is:open', write_scope: 'repository' } };
  const narrow = { issue_opened: { query: 'is:open' } };
  const start = revision(1, SOMEONE_ELSE, automation({ triggers: wide, updated_at: '2026-01-01T00:00:01Z' }));
  const theirs = revision(2, SOMEONE_ELSE, automation({ triggers: narrow, updated_at: '2026-01-01T00:00:02Z' }));
  const ours = revision(3, ME, automation({ triggers: wide, prompt: 'Close stale issues', updated_at: '2026-01-01T00:00:03Z' }));
  const later = revision(4, SOMEONE_ELSE, automation({ triggers: wide, enabled: false, updated_at: '2026-01-01T00:00:04Z' }));

  it('finds what someone else narrowed between the read and this save, which the save undid', () => {
    expect(restrictionsSince([later, ours, theirs, start], start, ours)).toEqual([
      { kind: 'trigger-setting', trigger: 'issue_opened', field: 'write_scope', value: undefined },
    ]);
  });

  it('counts every later revision when this save’s own isn’t found', () => {
    expect(restrictionsSince([later, ours, theirs, start], start).map((restriction) => restriction.kind)).toEqual(['disabled', 'trigger-setting']);
  });

  it('doesn’t report a restriction that was made again as replaced', () => {
    expect(replacedBetween([ours, theirs, start], start, ours, ['prompt', 'triggers'])).toMatchObject({ fields: ['triggers'] });
    expect(
      replacedBetween([ours, theirs, start], start, ours, ['prompt', 'triggers'], restrictionsSince([ours, theirs, start], start, ours)),
    ).toBeNull();
  });
});
