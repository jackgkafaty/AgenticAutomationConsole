import { CopilotIcon } from '@primer/octicons-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { cx } from '../../lib/format';
import styles from './CopilotAnimation.module.scss';

// The idle animation GitHub shows on github.com/copilot: 54 frames of the Copilot head in one strip, served by GitHub.
const SPRITE = 'https://github.githubassets.com/assets/Idle-0691251547e29bef.svg';

/**
 * GitHub Copilot looking around and blinking, as on github.com/copilot. Shows the still Copilot icon until the
 * animation loads, or if it can't; with reduced motion, it looks ahead without moving.
 */
export function CopilotAnimation({ size = 64, className }: { size?: number; className?: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    const sprite = new Image();
    // The strip paints through a CSS mask, which loads it the same way.
    sprite.crossOrigin = 'anonymous';
    sprite.onload = () => setState('ready');
    sprite.onerror = () => setState('failed');
    sprite.src = SPRITE;
    return () => {
      sprite.onload = null;
      sprite.onerror = null;
    };
  }, []);

  return (
    <span className={cx(styles.holder, className)} style={{ width: size, height: size }} aria-hidden="true">
      {state === 'ready' ? (
        <span className={styles.strip} style={{ '--copilot-sprite': `url("${SPRITE}")` } as CSSProperties} />
      ) : (
        <CopilotIcon size={size} />
      )}
    </span>
  );
}
