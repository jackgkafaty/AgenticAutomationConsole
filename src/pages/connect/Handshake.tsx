import { MarkGithubIcon } from '@primer/octicons-react';
import { avatarUrl, cx } from '../../lib/format';
import { BrandMark } from '../AppHeader';
import styles from './Connect.module.scss';

/**
 * The console and GitHub side by side, joined by a dotted line, as on GitHub's own authorization page. The dots travel
 * toward GitHub while sign-in waits, and turn green once connected, when the signed-in account's avatar can stand in
 * for GitHub's mark.
 */
export function Handshake({ state = 'idle', avatar }: { state?: 'idle' | 'linking' | 'linked'; avatar?: string }) {
  return (
    <div className={cx(styles.handshake, state === 'linking' && styles.linking, state === 'linked' && styles.linked)} aria-hidden="true">
      <BrandMark large />
      <span className={styles.dots}>
        <span />
        <span />
        <span />
        <span />
        <span />
      </span>
      <span className={styles.tile}>
        {avatar ? (
          <img src={avatarUrl(avatar, 96)} alt="" width={48} height={48} referrerPolicy="no-referrer" />
        ) : (
          <MarkGithubIcon size={28} />
        )}
      </span>
    </div>
  );
}
