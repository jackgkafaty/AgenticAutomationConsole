const ORG_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const BARE_GITHUB_URL = /^(?:www\.)?github\.com(?:[/?#]|$)/i;

export type OrgInputResult = { ok: true; org: string } | { ok: false; error: string };

/** Accepts `octo-org`, `@octo-org`, or a github.com organization/repository URL. */
export function parseOrgInput(input: string): OrgInputResult {
  let value = input.trim().replace(/^@/, '');
  if (!value) return { ok: false, error: 'Enter an organization name or URL.' };

  if (SCHEME.test(value) || BARE_GITHUB_URL.test(value)) {
    let url: URL;
    try {
      url = new URL(SCHEME.test(value) ? value : `https://${value}`);
    } catch {
      return { ok: false, error: 'That URL isn’t valid.' };
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { ok: false, error: 'Use a https://github.com URL.' };
    }
    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return { ok: false, error: 'Only organizations on github.com are supported.' };
    }
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] === 'enterprises') {
      return { ok: false, error: 'That’s an enterprise URL. Enter one of its organizations instead.' };
    }
    const candidate = segments[0] === 'orgs' ? segments[1] : segments[0];
    if (!candidate) return { ok: false, error: 'The URL doesn’t include an organization name.' };
    value = candidate;
  }

  if (!ORG_NAME.test(value)) {
    return { ok: false, error: 'Organization names use letters, numbers, and hyphens, up to 39 characters.' };
  }
  return { ok: true, org: value };
}
