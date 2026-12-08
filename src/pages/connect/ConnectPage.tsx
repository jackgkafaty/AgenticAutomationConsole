import { useEffect, useState } from 'react';
import { isAbortError } from '../../api/client';
import { isGitHubSignInAvailable } from '../../api/signIn';
import type { Account, Session } from '../../state/session';
import { GitHubSetup } from './GitHubSetup';
import { GitHubSignIn } from './GitHubSignIn';
import { OrganizationPicker } from './OrganizationPicker';
import { SignInOptions } from './SignInOptions';
import { TokenSignIn } from './TokenSignIn';

/**
 * Signing in: with GitHub, then choosing an organization, or with an organization name and a token. An account that's
 * already signed in, such as one switching organizations, starts at choosing the organization.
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
  const [view, setView] = useState<'options' | 'github' | 'token'>('options');
  const [githubAvailable, setGitHubAvailable] = useState<boolean>();

  useEffect(() => {
    const controller = new AbortController();
    isGitHubSignInAvailable(controller.signal).then(setGitHubAvailable, (error: unknown) => {
      if (!isAbortError(error)) setGitHubAvailable(false);
    });
    return () => controller.abort();
  }, []);

  if (account) {
    return (
      <OrganizationPicker
        account={account}
        onConnected={onConnected}
        onSignOut={() => {
          setView('options');
          onAccount(null);
        }}
      />
    );
  }
  if (view === 'github') {
    return githubAvailable === false ? (
      <GitHubSetup onBack={() => setView('options')} />
    ) : (
      <GitHubSignIn onSignedIn={onAccount} onBack={() => setView('options')} />
    );
  }
  if (view === 'token') return <TokenSignIn onConnected={onConnected} onBack={() => setView('options')} />;
  return <SignInOptions onGitHub={() => setView('github')} onToken={() => setView('token')} />;
}
