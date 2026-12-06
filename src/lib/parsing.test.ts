import { describe, expect, it } from 'vitest';
import { parseOrgInput } from './org';

describe('parseOrgInput', () => {
  it.each([
    ['octo-org', 'octo-org'],
    ['@octo-org', 'octo-org'],
    ['https://github.com/octo-org', 'octo-org'],
    ['github.com/octo-org/some-repo', 'octo-org'],
    ['https://github.com/orgs/octo-org/teams', 'octo-org'],
  ])('reads %s', (input, org) => {
    expect(parseOrgInput(input)).toEqual({ ok: true, org });
  });

  it.each(['', 'https://gitlab.com/octo-org', 'https://github.com/enterprises/octo', 'octo org', 'https://github.com/'])(
    'rejects %j',
    (input) => {
      expect(parseOrgInput(input).ok).toBe(false);
    },
  );
});
