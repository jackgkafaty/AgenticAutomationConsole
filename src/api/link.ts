const BASE = 'https://api.github.com';

/** Parses an RFC 8288 `Link` header into a map of relation → URL. */
export function parseLinkHeader(header: string | null): Record<string, string> {
  const links: Record<string, string> = {};
  if (!header) return links;
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part.trim());
    if (!match) continue;
    const [, url, relations] = match;
    for (const relation of (relations ?? '').split(/\s+/)) {
      if (relation && url) links[relation] = url;
    }
  }
  return links;
}

/** Query parameters of a pagination link. Links may use a different path, such as `/organizations/{id}/repos`. */
export function linkQuery(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url, BASE).searchParams);
}

export function linkPage(url: string | undefined): number | undefined {
  if (!url) return undefined;
  const page = Number(new URL(url, BASE).searchParams.get('page'));
  return Number.isInteger(page) && page > 0 ? page : undefined;
}
