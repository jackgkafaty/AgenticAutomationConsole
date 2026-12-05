import { ArrowRightIcon, EyeClosedIcon, EyeIcon, LinkExternalIcon, LockIcon, OrganizationIcon } from '@primer/octicons-react';
import { type FormEvent, useState } from 'react';
import {
  companionOrigin,
  GitHubApiError,
  GitHubClient,
  isHostedCopy,
  normalizeCompanion,
  probeCompanion,
  setCompanionOrigin,
} from '../api/client';
import { describeError } from '../api/errors';
import { getAuthenticatedUser, getOrganization } from '../api/github';
import { Button } from '../components/ui/Button';
import { Callout } from '../components/ui/Feedback';
import { Field, TextInput } from '../components/ui/Form';
import { Disclosure } from '../components/ui/Layout';
import { cx } from '../lib/format';
import { parseOrgInput } from '../lib/org';
import { type Session, tokenKind } from '../state/session';
import { BrandMark } from './AppHeader';
import styles from './shell.module.scss';

function tokenHint(token: string): string {
  const kind = tokenKind(token.trim());
  if (kind === 'fine-grained') return 'Fine-grained token. It needs Agent tasks: Read and write on the repositories you manage.';
  if (kind === 'classic') return 'Classic token. It needs the repo scope.';
  if (kind === 'oauth' || kind === 'github-app') return 'User token. It needs access to the repositories you manage.';
  return 'Paste a fine-grained or classic personal access token.';
}

/** Two steps: the organization, then a token. Both are verified with GitHub before the app opens. */
export function ConnectPage({ onConnected }: { onConnected: (session: Session) => void }) {
  const hosted = isHostedCopy();
  const [step, setStep] = useState<'org' | 'token'>('org');
  const [orgInput, setOrgInput] = useState('');
  const [org, setOrg] = useState('');
  const [orgError, setOrgError] = useState<string>();
  const [companionInput, setCompanionInput] = useState(companionOrigin);
  const [companionError, setCompanionError] = useState<string>();
  const [checkingCompanion, setCheckingCompanion] = useState(false);
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState<string>();
  const [revealed, setRevealed] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [failure, setFailure] = useState<{ message: string; ssoUrl?: string } | null>(null);

  const submitOrg = async (event: FormEvent) => {
    event.preventDefault();
    const result = parseOrgInput(orgInput);
    if (!result.ok) {
      setOrgError(result.error);
      return;
    }
    setOrgError(undefined);
    if (hosted) {
      const origin = normalizeCompanion(companionInput);
      if (!origin) {
        setCompanionError('Enter an address on this computer, such as http://127.0.0.1:4173.');
        return;
      }
      setCompanionError(undefined);
      setCheckingCompanion(true);
      const reachable = await probeCompanion(origin);
      setCheckingCompanion(false);
      if (!reachable) {
        setCompanionError(
          `Nothing answered at ${origin}. Start the companion with npm run local, and allow access to apps on this device if your browser asks.`,
        );
        return;
      }
      setCompanionOrigin(origin);
    }
    setOrg(result.org);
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
      const { user, oauthScopes } = await getAuthenticatedUser(client);
      const organization = await getOrganization(client, org);
      setToken('');
      onConnected({ client, user, org: organization, tokenKind: tokenKind(value), oauthScopes });
    } catch (error) {
      setFailure({
        message: describeError(error, 'organization'),
        ssoUrl: error instanceof GitHubApiError ? error.ssoUrl : undefined,
      });
      setVerifying(false);
    }
  };

  return (
    <div className={styles.connect}>
      <div className={styles.connectIntro}>
        <BrandMark large />
        <h1>Agentic Automation Console</h1>
        <p>Create, edit, and remove Copilot agent automations across your organization’s repositories.</p>
      </div>

      <section className={styles.connectPanel} aria-label="Connect to GitHub">
        <ol className={styles.connectSteps} aria-label="Connection steps">
          <li
            className={cx(styles.connectStep, step === 'org' ? styles.connectStepActive : styles.connectStepDone)}
            aria-current={step === 'org' ? 'step' : undefined}
          >
            Organization
          </li>
          <li
            className={cx(styles.connectStep, step === 'token' && styles.connectStepActive)}
            aria-current={step === 'token' ? 'step' : undefined}
          >
            Token
          </li>
        </ol>

        {step === 'org' ? (
          <form className={styles.connectForm} onSubmit={(event) => void submitOrg(event)} noValidate>
            <div className={styles.connectHeading}>
              <h2>Which organization?</h2>
              <p>Enter its name or paste its GitHub URL.</p>
            </div>
            <Field label="Organization name or URL" error={orgError} hint="For example octo-org or https://github.com/octo-org">
              {(control) => (
                <TextInput
                  {...control}
                  value={orgInput}
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="octo-org"
                  onChange={(event) => setOrgInput(event.target.value)}
                />
              )}
            </Field>
            {hosted ? (
              <>
                <Callout tone="info" title="This copy works through your computer">
                  GitHub’s agent automation API doesn’t accept requests straight from a web page, so this hosted copy
                  sends them through the API companion on your computer. Run <code>npm run local</code> in the project
                  folder first.
                </Callout>
                <Field
                  label="Companion address"
                  error={companionError}
                  hint="Where npm run local serves the app. Use http://127.0.0.1:5173 if you run npm run dev instead."
                >
                  {(control) => (
                    <TextInput
                      {...control}
                      value={companionInput}
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      inputMode="url"
                      onChange={(event) => setCompanionInput(event.target.value)}
                    />
                  )}
                </Field>
              </>
            ) : null}
            <div className={styles.formActions}>
              <Button type="submit" variant="primary" loading={checkingCompanion}>
                {checkingCompanion ? 'Checking the companion…' : 'Continue'}
                {checkingCompanion ? null : <ArrowRightIcon size={16} />}
              </Button>
            </div>
          </form>
        ) : (
          <form className={styles.connectForm} onSubmit={(event) => void submitToken(event)} noValidate>
            <div className={styles.connectHeading}>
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
                    placeholder="github_pat_…"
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
                  repositories you manage, and grant <strong>Agent tasks: Read and write</strong>.{' '}
                  <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">
                    Create one <LinkExternalIcon size={12} />
                  </a>
                </li>
                <li>
                  <strong>Classic token:</strong> the <code>repo</code> scope.{' '}
                  <a
                    href="https://github.com/settings/tokens/new?scopes=repo&description=Agentic%20Automation%20Console"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Create one <LinkExternalIcon size={12} />
                  </a>
                </li>
                <li>If {org} uses SAML single sign-on, authorize the token for it.</li>
                <li>Organization owners also see which models the organization’s policy allows.</li>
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
        Your token stays in this tab’s memory and is never saved. The companion on your computer forwards it only to
        api.github.com. Refreshing the page signs you out.
      </p>
    </div>
  );
}
