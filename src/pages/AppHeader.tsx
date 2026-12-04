import { DownloadIcon, MoonIcon, SignOutIcon, SunIcon } from '@primer/octicons-react';
import { avatarUrl, cx } from '../lib/format';
import { useInstallPrompt } from '../state/pwa';
import type { Session } from '../state/session';
import type { Theme } from '../state/theme';
import { Button } from '../components/ui/Button';
import styles from './shell.module.scss';

export function BrandMark({ large = false }: { large?: boolean }) {
  return (
    <span className={cx(styles.mark, large && styles.markLarge)} aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 21.5 14 16l-5-5.5" />
        <path d="M16.5 21.5H23" />
      </svg>
    </span>
  );
}

export function AppHeader({
  theme,
  onToggleTheme,
  session,
  busy,
  onHome,
  onSignOut,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  session: Session | null;
  busy: boolean;
  onHome: () => void;
  onSignOut: () => void;
}) {
  const busyHint = busy ? 'Finish or stop the current run first' : undefined;
  const { canInstall, install } = useInstallPrompt();
  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <button
          type="button"
          className={styles.brand}
          onClick={onHome}
          disabled={!session || busy}
          title={busyHint}
          aria-label="Agentic Automation Console, all actions"
        >
          <BrandMark />
          <span className={styles.brandName}>Agentic Automation Console</span>
        </button>
        {session ? (
          <>
            <span className={styles.separator} aria-hidden="true">
              /
            </span>
            <span className={styles.orgChip}>
              <img src={avatarUrl(session.org.avatar_url, 40)} alt="" width={20} height={20} referrerPolicy="no-referrer" />
              <span>{session.org.login}</span>
            </span>
          </>
        ) : null}
        <div className={styles.headerActions}>
          {canInstall ? (
            <Button variant="ghost" size="sm" icon={<DownloadIcon size={16} />} onClick={() => void install()}>
              Install app
            </Button>
          ) : null}
          {session ? (
            <>
              <span className={styles.userChip}>
                <img src={avatarUrl(session.user.avatar_url, 40)} alt="" width={20} height={20} referrerPolicy="no-referrer" />
                <span>{session.user.login}</span>
              </span>
              <Button variant="ghost" size="sm" icon={<SignOutIcon size={16} />} onClick={onSignOut} disabled={busy} title={busyHint}>
                Sign out
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            icon={theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            onClick={onToggleTheme}
          />
        </div>
      </div>
    </header>
  );
}
