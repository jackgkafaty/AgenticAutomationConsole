import { ArrowRightIcon, EyeClosedIcon, EyeIcon, LinkExternalIcon, LockIcon, OrganizationIcon } from '@primer/octicons-react';
import { type FormEvent, useState } from 'react';
import { GitHubApiError, GitHubClient } from '../../api/client';
import { describeError } from '../../api/errors';
import { getAuthenticatedUser, getOrganization } from '../../api/github';
import { Button } from '../../components/ui/Button';
import { Callout } from '../../components/ui/Feedback';
import { Field, TextInput } from '../../components/ui/Form';
import { Disclosure } from '../../components/ui/Layout';
import { cx } from '../../lib/format';
import { parseOrgInput } from '../../lib/org';
import { type Session, tokenKind } from '../../state/session';
import styles from './Connect.module.scss';

function tokenHint(token: string): string {
  const kind = tokenKind(token.trim());
  if (kind === 'fine-grained') return 'Fine-grained token. It needs Agent tasks: Read and write on the repositories you manage.';
  if (kind === 'classic') return 'Classic token. It needs the repo scope.';
  if (kind === 'oauth' || kind === 'github-app') return 'User token. It needs access to the repositories you manage.';
  return 'Paste a fine-grained or classic personal access token.';
}

/** Signing in with a token: the organization, then a token for it. Both are checked with GitHub before the console opens. */
export function TokenSignIn({ onConnected, onBack }: { onConnected: (session: Session) => void; onBack: () => void }) {
  const [step, setStep] = useState<'org' | 'token'>('org');
  const [orgInput, setOrgInput] = useState('');
  const [org, setOrg] = useState('');
  const [orgError, setOrgError] = useState<string>();
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState<string>();
  const [revealed, setRevealed] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [failure, setFailure] = useState<{ message: string; ssoUrl?: string } | null>(null);

  const submitOrg = (event: FormEvent) => {
    event.preventDefault();
    const result = parseOrgInput(orgInput);
    if (!result.ok) {
      setOrgError(result.error);
      return;
    }
    setOrg(result.org);
    setOrgError(undefined);
    setFailure(null);
    setStep('token');
  };

  const submitToken = async (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (!value) {
      setTokenError('Paste a token to continue.');
      return;
    }
    if (/\s/.test(value)) {
      setTokenError('Tokens don’t contain spaces. Check what you pasted.');
      return;
    }
    setTokenError(undefined);
    setFailure(null);
    setVerifying(true);
    const client = new GitHubClient(value);
    try {
      // Signing in never waits out a rate limit, which can take up to an hour; it says when to try again instead.
      const { user, oauthScopes } = await getAuthenticatedUser(client, { rateLimitRetries: 0 });
      const organization = await getOrganization(client, org, { rateLimitRetries: 0 });
      setToken('');
      onConnected({ client, user, org: organization, tokenKind: tokenKind(value), oauthScopes, via: 'token' });
    } catch (error) {
      setFailure({
        message: describeError(error, 'organization'),
        ssoUrl: error instanceof GitHubApiError ? error.ssoUrl : undefined,
      });
      setVerifying(false);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Login with a token</h1>
        <p className={styles.lede}>Enter the organization, then a personal access token for it.</p>
      </header>

      <section className={styles.panel} aria-label="Login with a token">
        <ol className={styles.steps} aria-label="Sign-in steps">
          <li
            className={cx(styles.step, step === 'org' ? styles.stepActive : styles.stepDone)}
            aria-current={step === 'org' ? 'step' : undefined}
          >
            Organization
          </li>
          <li className={cx(styles.step, step === 'token' && styles.stepActive)} aria-current={step === 'token' ? 'step' : undefined}>
            Token
          </li>
        </ol>

        {step === 'org' ? (
          <form className={styles.form} onSubmit={submitOrg} noValidate>
            <div className={styles.formHeading}>
              <h2>Which organization?</h2>
              <p>Enter its name or paste its GitHub URL.</p>
            </div>
            <Field label="Organization name or URL" error={orgError} hint="The name in its github.com address, or the whole address.">
              {(control) => (
                <TextInput
                  {...control}
                  value={orgInput}
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  onChange={(event) => setOrgInput(event.target.value)}
                />
              )}
            </Field>
            <div className={styles.formActions}>
              <Button type="submit" variant="primary">
                Continue
                <ArrowRightIcon size={16} />
              </Button>
            </div>
          </form>
        ) : (
          <form className={styles.form} onSubmit={(event) => void submitToken(event)} noValidate>
            <div className={styles.formHeading}>
              <h2>Add a token</h2>
              <p>
                For{' '}
                <span className={styles.orgPill}>
                  <OrganizationIcon size={16} aria-hidden="true" />
                  {org}
                </span>
              </p>
            </div>
            <Field label="Personal access token" error={tokenError} hint={tokenHint(token)}>
              {(control) => (
                <div className={styles.tokenRow}>
                  <TextInput
                    {...control}
                    type={revealed ? 'text' : 'password'}
                    value={token}
                    autoFocus
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-1p-ignore=""
                    data-lpignore="true"
                    onChange={(event) => setToken(event.target.value)}
                  />
                  <Button
                    iconOnly
                    aria-label={revealed ? 'Hide token' : 'Show token'}
                    aria-pressed={revealed}
                    icon={revealed ? <EyeClosedIcon size={16} /> : <EyeIcon size={16} />}
                    onClick={() => setRevealed((value) => !value)}
                  />
                </div>
              )}
            </Field>

            <Disclosure summary="Which token permissions are needed?">
              <ul className={styles.requirements}>
                <li>
                  <strong>Fine-grained token (recommended):</strong> set the resource owner to {org}, give it access to the
                  repositories you manage, and grant <strong>Agent tasks: Read and write</strong>. To manage custom properties,
                  also grant <strong>Custom properties: Admin</strong> under organization permissions.{' '}
                  <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">
                    Create one <LinkExternalIcon size={12} />
                  </a>
                </li>
                <li>
                  <strong>Classic token:</strong> the <code>repo</code> scope, and <code>admin:org</code> to manage custom
                  properties.{' '}
                  <a
                    href="https://github.com/settings/tokens/new?scopes=repo,admin:org&description=Agentic%20Automation%20Console"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Create one <LinkExternalIcon size={12} />
                  </a>
                </li>
                <li>If {org} uses SAML single sign-on, authorize the token for it.</li>
                <li>
                  To gray out the models {org} disabled, the token must belong to an organization owner. Fine-grained tokens
                  also need <strong>Administration: Read and write</strong> under organization permissions; the classic{' '}
                  <code>repo</code> scope already covers it.
                </li>
              </ul>
            </Disclosure>

            {failure ? (
              <Callout tone="danger" live title="Couldn’t connect">
                {failure.message}{' '}
                {failure.ssoUrl ? (
                  <a href={failure.ssoUrl} target="_blank" rel="noopener noreferrer">
                    Authorize this token for single sign-on <LinkExternalIcon size={12} />
                  </a>
                ) : null}
              </Callout>
            ) : null}

            <div className={styles.formActions}>
              <Button
                variant="ghost"
                disabled={verifying}
                onClick={() => {
                  setFailure(null);
                  setStep('org');
                }}
              >
                Change organization
              </Button>
              <Button type="submit" variant="primary" loading={verifying}>
                {verifying ? 'Verifying…' : 'Connect'}
              </Button>
            </div>
          </form>
        )}
      </section>

      <p className={styles.privacy}>
        <LockIcon size={16} aria-hidden="true" />
        Your token stays in this tab’s memory and is never saved.
      </p>

      <button type="button" className={styles.textButton} disabled={verifying} onClick={onBack}>
        Other ways to sign in
      </button>
    </div>
  );
}
