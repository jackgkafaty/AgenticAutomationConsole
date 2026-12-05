import { describe, expect, it } from 'vitest';
import { linkPage, linkQuery, parseLinkHeader } from '../api/link';
import { markdownEdit } from './markdown';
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

describe('pagination links', () => {
  const header =
    '<https://api.github.com/organizations/9919/repos?per_page=100&page=2>; rel="next", <https://api.github.com/organizations/9919/repos?per_page=100&page=7>; rel="last"';

  it('reads the next query and last page even when GitHub links to an ID-based path', () => {
    const links = parseLinkHeader(header);
    expect(linkQuery(links.next ?? '')).toEqual({ per_page: '100', page: '2' });
    expect(linkPage(links.last)).toBe(7);
    expect(parseLinkHeader(null)).toEqual({});
  });
});

describe('markdownEdit', () => {
  it('wraps the selection for inline formats', () => {
    expect(markdownEdit('fix bugs', 4, 8, 'bold')).toMatchObject({ from: 4, to: 8, insert: '**bugs**' });
  });

  it('toggles list prefixes on every selected line', () => {
    const added = markdownEdit('one\ntwo', 0, 7, 'bullet');
    expect(added.insert).toBe('- one\n- two');
    expect(markdownEdit(added.insert, 0, added.insert.length, 'bullet').insert).toBe('one\ntwo');
    expect(markdownEdit('a\nb', 0, 3, 'numbered').insert).toBe('1. a\n2. b');
  });
});
