import { ArrowSwitchIcon, DownloadIcon, MoonIcon, SignOutIcon, SunIcon } from '@primer/octicons-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Button } from '../components/ui/Button';
import { avatarUrl, cx } from '../lib/format';
import { useInstallPrompt } from '../state/pwa';
import { type Session, TOKEN_KIND_LABELS } from '../state/session';
import type { Theme } from '../state/theme';
import styles from './shell.module.scss';

export function BrandMark({ large = false, className }: { large?: boolean; className?: string }) {
  return (
    <span className={cx(styles.mark, large && styles.markLarge, className)} aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 21.5 14 16l-5-5.5" />
        <path d="M16.5 21.5H23" />
      </svg>
    </span>
  );
}

/** The signed-in user's avatar, opening who is signed in and how, Switch organization, and Sign out. */
function UserMenu({
  session,
  busy,
  onSwitchOrganization,
  onSignOut,
}: {
  session: Session;
  busy: boolean;
  onSwitchOrganization?: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div className={styles.userMenu} ref={wrapper}>
      <button
        ref={trigger}
        type="button"
        className={styles.avatarButton}
        aria-label={`Signed in as ${session.user.login}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <img src={avatarUrl(session.user.avatar_url, 64)} alt="" width={32} height={32} referrerPolicy="no-referrer" />
      </button>
      {open ? (
        <div id={panelId} className={styles.userPanel}>
          <div className={styles.userIdentity}>
            <img src={avatarUrl(session.user.avatar_url, 64)} alt="" width={32} height={32} referrerPolicy="no-referrer" />
            <div>
              <p className={styles.userLogin}>{session.user.login}</p>
              {session.user.name ? <p className={styles.userMeta}>{session.user.name}</p> : null}
            </div>
          </div>
          <p className={styles.userMeta}>
            {session.via === 'github' ? 'Signed in with GitHub' : TOKEN_KIND_LABELS[session.tokenKind]}, kept in this tab’s memory
            only.
          </p>
          <div className={styles.userDivider} role="presentation" />
          {onSwitchOrganization ? (
            <button
              type="button"
              className={styles.userAction}
              disabled={busy}
              title={busy ? 'Finish or stop the current run first' : undefined}
              onClick={() => {
                setOpen(false);
                onSwitchOrganization();
              }}
            >
              <ArrowSwitchIcon size={16} />
              Switch organization
            </button>
          ) : null}
          <button
            type="button"
            className={styles.userAction}
            disabled={busy}
            title={busy ? 'Finish or stop the current run first' : undefined}
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            <SignOutIcon size={16} />
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** GitHub's global header: the app and organization on the left, theme and account on the right, then the tabs. */
export function AppHeader({
  theme,
  onToggleTheme,
  session = null,
  busy = false,
  onHome,
  onSwitchOrganization,
  onSignOut,
  nav,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  session?: Session | null;
  busy?: boolean;
  onHome?: () => void;
  onSwitchOrganization?: () => void;
  onSignOut?: () => void;
  /** The tab bar shown under the header row. */
  nav?: ReactNode;
}) {
  const { canInstall, install } = useInstallPrompt();
  return (
    <header className={styles.header}>
      <div className={styles.headerTop}>
        <button
          type="button"
          className={styles.brand}
          onClick={onHome}
          disabled={!onHome || busy}
          title={busy ? 'Finish or stop the current run first' : undefined}
          aria-label="Agentic Automation Console, automations"
        >
          <BrandMark />
          {/* Signing in, the console's name is the page's own heading, so the header shows only the mark. */}
          {session ? <span className={styles.brandName}>Agentic Automation Console</span> : null}
        </button>
        {session ? (
          <>
            <span className={styles.separator} aria-hidden="true">
              /
            </span>
            <a className={styles.orgLink} href={session.org.html_url} target="_blank" rel="noopener noreferrer">
              <img src={avatarUrl(session.org.avatar_url, 40)} alt="" width={20} height={20} referrerPolicy="no-referrer" />
              <span>{session.org.login}</span>
            </a>
          </>
        ) : null}
        <div className={styles.headerActions}>
          {canInstall ? (
            <Button size="sm" icon={<DownloadIcon size={16} />} onClick={() => void install()}>
              Install app
            </Button>
          ) : null}
          <Button
            iconOnly
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            icon={theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            onClick={onToggleTheme}
          />
          {session && onSignOut ? (
            <UserMenu session={session} busy={busy} onSwitchOrganization={onSwitchOrganization} onSignOut={onSignOut} />
          ) : null}
        </div>
      </div>
      {nav}
    </header>
  );
}
