import { MarkGithubIcon } from '@primer/octicons-react';
import { Fragment, useState } from 'react';
import { GitHubClient } from '../../api/client';
import { describeError } from '../../api/errors';
import { getAuthenticatedUser } from '../../api/github';
import { type DeviceCode, type IssuedToken, renewGitHubSignIn } from '../../api/signIn';
import { Button } from '../../components/ui/Button';
import { Callout, Skeleton } from '../../components/ui/Feedback';
import { WorkingDots } from '../../components/ui/WorkingDots';
import { cx } from '../../lib/format';
import { type Account, tokenKind } from '../../state/session';
import { useDeviceSignIn } from '../../state/useDeviceSignIn';
import { useNow } from '../../state/useNow';
import styles from './Connect.module.scss';
import { Handshake } from './Handshake';

const countdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** The code GitHub gave, one box per character as GitHub's own device page shows it. */
function UserCode({ code }: { code: string }) {
  return (
    <p className={styles.code}>
      <span className="visually-hidden">{code}</span>
      {code.split('-').map((group, index) => (
        <Fragment key={index}>
          {index > 0 ? <span className={styles.codeDash} aria-hidden="true" /> : null}
          {[...group].map((character, position) => (
            <span key={position} className={styles.codeChar} aria-hidden="true">
              {character}
            </span>
          ))}
        </Fragment>
      ))}
    </p>
  );
}

/**
 * Signing in with GitHub's device flow: the console shows a code, the person enters it at github.com/login/device and
 * authorizes the console, and the console notices on its own. Nothing to copy back.
 */
export function GitHubSignIn({ onSignedIn, onBack }: { onSignedIn: (account: Account) => void; onBack: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<string>();
  const [opened, setOpened] = useState<{ copied: boolean } | null>(null);

  const finish = async ({ token, expiresIn, refreshToken }: IssuedToken) => {
    const client = new GitHubClient(token);
    // An OAuth App with expiring tokens issues one for eight hours; the console renews it before then.
    if (expiresIn && refreshToken) {
      client.renewWith({ refreshToken, expiresAt: Date.now() + expiresIn * 1000, renew: renewGitHubSignIn });
    }
    try {
      const { user, oauthScopes } = await getAuthenticatedUser(client, { rateLimitRetries: 0 });
      onSignedIn({ client, user, tokenKind: tokenKind(token), oauthScopes, via: 'github' });
    } catch (error) {
      setFailure(describeError(error));
    }
  };
  const signIn = useDeviceSignIn(attempt, (issued) => void finish(issued));
  const waiting = signIn.status === 'waiting' && !failure;
  const now = useNow(waiting);

  const again = () => {
    setFailure(undefined);
    setOpened(null);
    setAttempt((value) => value + 1);
  };

  // The code is copied first: once GitHub's page opens, this tab loses focus, and with it the clipboard.
  const copyAndOpen = async (code: DeviceCode) => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(code.userCode);
      copied = true;
    } catch {
      // The code is on screen to type in.
    }
    window.open(code.verificationUri, '_blank', 'noopener,noreferrer');
    setOpened({ copied });
  };

  const status = failure ? 'error' : signIn.status;
  const where = signIn.status === 'waiting' ? new URL(signIn.code.verificationUri) : undefined;
  const heading = {
    starting: { title: 'Connecting to GitHub', lede: 'Getting a sign-in code from GitHub.' },
    waiting: { title: 'Enter this code on GitHub', lede: 'GitHub asks for it to connect the console to your account.' },
    authorized: { title: 'Signed in to GitHub', lede: 'Getting your account.' },
    expired: { title: 'The code expired', lede: 'Codes from GitHub work for 15 minutes. Get a new one to try again.' },
    denied: { title: 'Sign-in was canceled', lede: 'Authorization was declined on GitHub, so the console isn’t connected.' },
    error: { title: 'Couldn’t sign in with GitHub', lede: 'Nothing was connected.' },
  }[status];

  return (
    <div className={styles.page}>
      <header className={styles.header} aria-live="polite">
        <Handshake state={status === 'authorized' ? 'linked' : status === 'starting' || waiting ? 'linking' : 'idle'} />
        <h1 className={styles.title}>{heading.title}</h1>
        <p className={styles.lede}>{heading.lede}</p>
      </header>

      {status === 'starting' || waiting ? (
        <div className={styles.codeCard}>
          {signIn.status === 'waiting' ? (
            <UserCode code={signIn.code.userCode} />
          ) : (
            <div className={styles.codePlaceholder} aria-busy="true" aria-label="Getting a code">
              <Skeleton />
            </div>
          )}
          <div className={styles.actions}>
            <Button
              className={cx(styles.wide, styles.github)}
              icon={<MarkGithubIcon size={20} />}
              disabled={signIn.status !== 'waiting'}
              onClick={() => {
                if (signIn.status === 'waiting') void copyAndOpen(signIn.code);
              }}
            >
              {opened ? 'Open GitHub again' : 'Copy code and open GitHub'}
            </Button>
          </div>
          {signIn.status === 'waiting' ? (
            <p className={styles.status} role="status">
              {opened ? (
                <span className={styles.waiting}>
                  {opened.copied ? 'Code copied. Waiting for you on GitHub' : 'Waiting for you on GitHub'}
                  <WorkingDots />
                </span>
              ) : (
                <span>
                  Or enter it at {where?.host}
                  {where?.pathname}
                </span>
              )}
              <span className={styles.expiry}>Expires in {countdown(signIn.expiresAt - now)}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {status === 'error' ? (
        <Callout tone="danger" live>
          {failure ?? (signIn.status === 'error' ? signIn.message : undefined)}
        </Callout>
      ) : null}

      {status === 'expired' || status === 'denied' || status === 'error' ? (
        <div className={styles.actions}>
          <Button className={cx(styles.wide, styles.github)} icon={<MarkGithubIcon size={20} />} onClick={again}>
            {status === 'expired' ? 'Get a new code' : 'Try again'}
          </Button>
        </div>
      ) : null}

      <button type="button" className={styles.textButton} onClick={onBack}>
        Other ways to sign in
      </button>
    </div>
  );
}
