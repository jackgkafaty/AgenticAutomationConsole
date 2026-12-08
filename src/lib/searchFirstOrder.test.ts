import { describe, expect, it } from 'vitest';
import { SearchFirstOrder } from './searchFirstOrder';

type Listed = { id: number; full_name: string };
const repos: Listed[] = ['org/a', 'org/b-match', 'org/c', 'org/d-match', 'org/e'].map((full_name, index) => ({
  id: index + 1,
  full_name,
}));
const names = (taken: Listed[]) => taken.map((repo) => repo.full_name);

function takeAll(order: SearchFirstOrder<Listed>, list: Listed[], query: string) {
  const taken: Listed[] = [];
  for (let repo = order.take(list, query); repo; repo = order.take(list, query)) taken.push(repo);
  return taken;
}

describe('SearchFirstOrder', () => {
  it('checks repositories matching the search first, then the rest as listed, each once', () => {
    const order = new SearchFirstOrder<Listed>();
    order.finish(order.take(repos, '') as Listed);

    expect(names(takeAll(order, repos, ' MATCH '))).toEqual(['org/b-match', 'org/d-match', 'org/c', 'org/e']);
  });

  it('follows a changed search, and counts matching repositories already checked', () => {
    const order = new SearchFirstOrder<Listed>();
    order.finish(order.take(repos, 'b-match') as Listed);
    expect(order.progress()).toEqual({ query: 'b-match', checked: 1, total: 1 });

    const d = order.take(repos, 'match') as Listed;
    expect(d.full_name).toBe('org/d-match');
    expect(order.progress()).toEqual({ query: 'match', checked: 1, total: 2 });
    order.finish(d);
    expect(order.progress()).toEqual({ query: 'match', checked: 2, total: 2 });

    expect(names(takeAll(order, repos, ''))).toEqual(['org/a', 'org/c', 'org/e']);
    expect(order.progress()).toBeNull();
  });

  it('checks a failed repository once more, after all the rest', () => {
    const order = new SearchFirstOrder<Listed>();
    const a = order.take(repos, '') as Listed;
    expect(order.retry(a)).toBe(true);

    expect(names(takeAll(order, repos, ''))).toEqual(['org/b-match', 'org/c', 'org/d-match', 'org/e', 'org/a']);
    expect(order.retry(a)).toBe(false);
    expect(order.take(repos, '')).toBeUndefined();
  });

  it('picks up repositories listed after checking began', () => {
    const order = new SearchFirstOrder<Listed>();
    const early = repos.slice(0, 2);
    expect(names(takeAll(order, early, 'match'))).toEqual(['org/b-match', 'org/a']);

    expect(names(takeAll(order, repos, 'match'))).toEqual(['org/d-match', 'org/c', 'org/e']);
  });
});
