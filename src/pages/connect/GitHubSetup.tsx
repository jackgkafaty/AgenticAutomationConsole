import { LinkExternalIcon, MarkGithubIcon } from '@primer/octicons-react';
import { ButtonLink } from '../../components/ui/Button';
import { cx } from '../../lib/format';
import styles from './Connect.module.scss';
import { Handshake } from './Handshake';

// GitHub's form for a new OAuth App, filled in with the console's name and address.
const REGISTER_URL = `https://github.com/settings/applications/new?${new URLSearchParams({
  'oauth_application[name]': 'Agentic Automation Console',
  'oauth_application[url]': 'https://github.com/jackgkafaty/AgenticAutomation_CLI',
  'oauth_application[callback_url]': 'http://127.0.0.1:4173',
})}`;
const GUIDE_URL = 'https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/User-guide#set-up-login-with-github';

/** Login with GitHub before this console has an OAuth App: what to register on GitHub, and where its client ID goes. */
export function GitHubSetup({ onBack }: { onBack: () => void }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Handshake />
        <h1 className={styles.title}>Set up Login with GitHub</h1>
        <p className={styles.lede}>This console needs a GitHub OAuth App to log in with. Setting one up takes a minute, once.</p>
      </header>

      <ol className={styles.setupSteps}>
        <li>
          <strong>Register an OAuth App on GitHub.</strong> The link below fills in its name and addresses.
        </li>
        <li>
          <strong>Check Enable Device Flow</strong> and register it. It needs no client secret.
        </li>
        <li>
          <strong>Give the console its Client ID</strong> by starting it with <code>AAC_GITHUB_CLIENT_ID</code> set to it.{' '}
          <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">
            How <LinkExternalIcon size={12} />
          </a>
        </li>
      </ol>

      <div className={styles.actions}>
        <ButtonLink
          className={cx(styles.wide, styles.github)}
          href={REGISTER_URL}
          target="_blank"
          rel="noopener noreferrer"
          icon={<MarkGithubIcon size={20} />}
        >
          Register the OAuth App on GitHub
        </ButtonLink>
      </div>

      <button type="button" className={styles.textButton} onClick={onBack}>
        Other ways to sign in
      </button>
    </div>
  );
}
