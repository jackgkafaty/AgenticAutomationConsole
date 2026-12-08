import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { isAbortError } from '../../api/client';
import { isGitHubSignInAvailable } from '../../api/signIn';
import { CopilotAnimation } from '../../components/ui/CopilotAnimation';
import type { Account, Session } from '../../state/session';
import styles from './Connect.module.scss';
import { GitHubSetup } from './GitHubSetup';
import { GitHubSignIn } from './GitHubSignIn';
import { OrganizationPicker } from './OrganizationPicker';
import { SignInOptions } from './SignInOptions';
import { TokenSignIn } from './TokenSignIn';

type View = 'options' | 'github' | 'token';

// Copilot looks ahead for a moment, then says hello.
const GREET_AFTER_MS = 3000;
// Picking a way to log in sets Copilot to work for this long before the next step comes in.
const PROCEED_MS = 600;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Moves between steps in a view transition where the browser has them: the first screen fades into the next. */
function inViewTransition(update: () => void) {
  if (typeof document.startViewTransition !== 'function' || reducedMotion()) {
    update();
    return;
  }
  document.startViewTransition(() => flushSync(update));
}

/**
 * Signing in: with GitHub, then choosing an organization, or with an organization name and a token. An account that's
 * already signed in, such as one switching organizations, starts at choosing the organization. The first screen has
 * Copilot over the console's name: it says hello, and works for a moment when a way to log in is picked.
 */
export function ConnectPage({
  account,
  onAccount,
  onConnected,
}: {
  account: Account | null;
  /** Signed in, or signed out before choosing an organization. */
  onAccount: (account: Account | null) => void;
  onConnected: (session: Session) => void;
}) {
  const [view, setView] = useState<View>('options');
  const [githubAvailable, setGitHubAvailable] = useState<boolean>();
  const [proceeding, setProceeding] = useState<View | null>(null);
  const timer = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    isGitHubSignInAvailable(controller.signal).then(setGitHubAvailable, (error: unknown) => {
      if (!isAbortError(error)) setGitHubAvailable(false);
    });
    return () => {
      controller.abort();
      window.clearTimeout(timer.current);
    };
  }, []);

  const go = (next: View) => inViewTransition(() => setView(next));

  // Copilot works for a beat, then the chosen way to log in comes in. Without motion, it comes in at once.
  const proceed = (next: View) => {
    if (proceeding) return;
    if (reducedMotion()) {
      setView(next);
      return;
    }
    setProceeding(next);
    timer.current = window.setTimeout(() => {
      setProceeding(null);
      go(next);
    }, PROCEED_MS);
  };
  const back = () => go('options');

  let step: ReactNode;
  if (account) {
    step = (
      <OrganizationPicker
        account={account}
        onConnected={onConnected}
        onSignOut={() => {
          setView('options');
          onAccount(null);
        }}
      />
    );
  } else if (view === 'github') {
    step = githubAvailable === false ? <GitHubSetup onBack={back} /> : <GitHubSignIn onSignedIn={onAccount} onBack={back} />;
  } else if (view === 'token') {
    step = <TokenSignIn onConnected={onConnected} onBack={back} />;
  } else {
    step = <SignInOptions onGitHub={() => proceed('github')} onToken={() => proceed('token')} />;
  }

  const landing = !account && view === 'options';
  return (
    <div className={styles.screen}>
      {landing ? (
        <div className={styles.hero}>
          <CopilotAnimation
            size={96}
            mood={proceeding ? 'working' : 'idle'}
            greetAfter={GREET_AFTER_MS}
            className={styles.heroMark}
          />
          <h1 className={styles.wordmark}>Agentic Automation Console</h1>
          <p className={styles.tagline}>
            Manage and mass deploy Copilot agent automations across your organization’s repositories.
          </p>
        </div>
      ) : null}
      {step}
    </div>
  );
}
