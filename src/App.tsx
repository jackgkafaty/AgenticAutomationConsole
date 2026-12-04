import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppHeader } from './pages/AppHeader';
import { ConnectPage } from './pages/ConnectPage';
import { CreateFlow } from './pages/create/CreateFlow';
import { DeleteFlow } from './pages/delete/DeleteFlow';
import { EditFlow } from './pages/edit/EditFlow';
import { type ActionView, HomePage } from './pages/HomePage';
import styles from './pages/shell.module.scss';
import type { Session } from './state/session';
import { SessionProvider } from './state/SessionProvider';
import { useTheme } from './state/theme';

type View = 'home' | ActionView;

export default function App() {
  const { theme, toggle } = useTheme();
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<View>('home');
  const [busy, setBusy] = useState(false);

  // Warn before a reload or tab close would abandon a running bulk change (and the in-memory token).
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const goHome = useCallback(() => setView('home'), []);
  const signOut = () => {
    setSession(null);
    setView('home');
  };

  return (
    <div className={styles.app}>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <AppHeader theme={theme} onToggleTheme={toggle} session={session} busy={busy} onHome={goHome} onSignOut={signOut} />
      <main id="main" className={styles.main} tabIndex={-1}>
        {session ? (
          <SessionProvider key={`${session.user.login}@${session.org.login}`} session={session} setBusy={setBusy}>
            <ErrorBoundary key={view} onReset={goHome}>
              {view === 'home' ? <HomePage onSelect={setView} /> : null}
              {view === 'create' ? <CreateFlow onExit={goHome} /> : null}
              {view === 'edit' ? <EditFlow onExit={goHome} /> : null}
              {view === 'delete' ? <DeleteFlow onExit={goHome} /> : null}
            </ErrorBoundary>
          </SessionProvider>
        ) : (
          <ConnectPage
            onConnected={(next) => {
              setSession(next);
              setView('home');
            }}
          />
        )}
      </main>
    </div>
  );
}
