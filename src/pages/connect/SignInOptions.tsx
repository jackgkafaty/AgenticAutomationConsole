import { KeyIcon, LockIcon, MarkGithubIcon } from '@primer/octicons-react';
import { Button } from '../../components/ui/Button';
import { cx } from '../../lib/format';
import styles from './Connect.module.scss';

/** The first screen, under the console's name and what it does: login with GitHub, or with an organization and a token. */
export function SignInOptions({ onGitHub, onToken }: { onGitHub: () => void; onToken: () => void }) {
  return (
    <div className={styles.page}>
      <div className={styles.actions}>
        <Button className={cx(styles.wide, styles.github)} icon={<MarkGithubIcon size={20} />} autoFocus onClick={onGitHub}>
          Login with GitHub
        </Button>
        <div className={styles.divider} role="separator">
          or
        </div>
        <Button className={styles.wide} icon={<KeyIcon size={16} />} onClick={onToken}>
          Login with a token
        </Button>
      </div>

      <p className={styles.privacy}>
        <LockIcon size={16} aria-hidden="true" />
        Your sign-in stays in this tab’s memory and is never saved.
      </p>
    </div>
  );
}
