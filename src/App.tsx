import { useEffect, useState } from 'react';
import { AppHeader } from './pages/AppHeader';
import { ConnectPage } from './pages/ConnectPage';
import { DisclaimerFooter } from './pages/DisclaimerFooter';
import styles from './pages/shell.module.scss';
import { type Destination, Workspace } from './pages/Workspace';
import type { Session } from './state/session';
import { SessionProvider } from './state/SessionProvider';
import { useTheme } from './state/theme';

/** Install shortcuts open `?action=view|create`; that page opens right after connecting. Older edit and delete shortcuts open the list. */
function launchDestination(): Destination | null {
  const action = new URLSearchParams(window.location.search).get('action');
  if (action === 'create') return 'create';
  if (action === 'view' || action === 'edit' || action === 'delete') return 'automations';
  return null;
}

export default function App() {
  const { theme, toggle } = useTheme();
  const [session, setSession] = useState<Session | null>(null);
  const [launch, setLaunch] = useState<Destination | null>(launchDestination);
  const [busy, setBusy] = useState(false);
  // Closing the notice lasts until the next sign-in or sign-out; it always comes back after either.
  const [noticeOpen, setNoticeOpen] = useState(true);

  // Warn before a reload or tab close would abandon a running bulk change (and the in-memory token).
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const connect = (next: Session) => {
    setSession(next);
    setNoticeOpen(true);
  };

  const signOut = () => {
    setSession(null);
    setLaunch(null);
    setNoticeOpen(true);
  };

  return (
    <div className={styles.app}>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      {session ? (
        <SessionProvider key={`${session.user.login}@${session.org.login}`} session={session} setBusy={setBusy}>
          <Workspace theme={theme} onToggleTheme={toggle} busy={busy} start={launch ?? 'overview'} onSignOut={signOut} />
        </SessionProvider>
      ) : (
        <>
          <AppHeader theme={theme} onToggleTheme={toggle} />
          <main id="main" className={styles.connectMain} tabIndex={-1}>
            <ConnectPage onConnected={connect} />
          </main>
        </>
      )}
      {noticeOpen ? <DisclaimerFooter onClose={() => setNoticeOpen(false)} /> : null}
    </div>
  );
}
