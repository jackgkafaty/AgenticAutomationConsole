interface Listed {
  id: number;
  full_name: string;
}

/** How far checking the repositories whose names match the search has got. */
export interface SearchFirstProgress {
  query: string;
  checked: number;
  total: number;
}

interface Matching<Repo> {
  needle: string;
  query: string;
  /** How many repositories were listed when this was worked out; more can arrive while checks run. */
  listed: number;
  repos: Repo[];
  index: number;
  checked: number;
}

const NO_MATCHING = { needle: '', query: '', listed: -1, repos: [], index: 0, checked: 0 };

/**
 * The order repositories are checked in while your automations load: the ones whose names match the search first, so a
 * search fills in within seconds, then the rest as listed. Each is checked once, however the search changes, and
 * repositories can keep arriving while checks run. One whose check fails can go once more, after all the rest.
 */
export class SearchFirstOrder<Repo extends Listed> {
  private readonly started = new Set<number>();
  private readonly finished = new Set<number>();
  private next = 0;
  private matching: Matching<Repo> = NO_MATCHING;
  private readonly retried = new Set<number>();
  private readonly again: Repo[] = [];

  /** The next repository to check, or undefined once every one listed has started. */
  take(repos: readonly Repo[], query: string): Repo | undefined {
    const matching = this.match(repos, query);
    while (matching.index < matching.repos.length) {
      const repo = matching.repos[matching.index];
      matching.index += 1;
      if (repo && !this.started.has(repo.id)) return this.start(repo);
    }
    while (this.next < repos.length) {
      const repo = repos[this.next];
      this.next += 1;
      if (repo && !this.started.has(repo.id)) return this.start(repo);
    }
    return this.again.shift();
  }

  /**
   * Puts a repository whose check failed back in line, after every other, so a passing problem such as a timeout
   * doesn't leave it out. Only once: false when it has already had its second try.
   */
  retry(repo: Repo): boolean {
    if (this.retried.has(repo.id)) return false;
    this.retried.add(repo.id);
    this.again.push(repo);
    return true;
  }

  /** Records a repository whose check has finished. */
  finish(repo: Repo): void {
    if (this.finished.has(repo.id)) return;
    this.finished.add(repo.id);
    if (this.matching.needle && repo.full_name.toLowerCase().includes(this.matching.needle)) this.matching.checked += 1;
  }

  /** Progress through the repositories matching the search, or null without one. */
  progress(): SearchFirstProgress | null {
    const { needle, query, checked, repos } = this.matching;
    return needle ? { query, checked, total: repos.length } : null;
  }

  private start(repo: Repo): Repo {
    this.started.add(repo.id);
    return repo;
  }

  private match(repos: readonly Repo[], query: string): Matching<Repo> {
    const needle = query.trim().toLowerCase();
    if (needle !== this.matching.needle || repos.length !== this.matching.listed) {
      const matched = needle ? repos.filter((repo) => repo.full_name.toLowerCase().includes(needle)) : [];
      this.matching = {
        needle,
        query: query.trim(),
        listed: repos.length,
        repos: matched,
        index: 0,
        checked: matched.filter((repo) => this.finished.has(repo.id)).length,
      };
    }
    return this.matching;
  }
}
