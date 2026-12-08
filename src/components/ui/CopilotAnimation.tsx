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
export function CopilotAnimation({
  size = 64,
  className,
  mood = 'idle',
  greetAfter,
}: {
  size?: number;
  className?: string;
  /** `working`: looks around quickly and bobs, for while the console waits on something. */
  mood?: 'idle' | 'working';
  /** Holds still this many milliseconds, then hops and looks around: a hello. */
  greetAfter?: number;
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [greeted, setGreeted] = useState(greetAfter === undefined);

  useEffect(() => {
    if (greeted || greetAfter === undefined) return undefined;
    const timer = window.setTimeout(() => setGreeted(true), greetAfter);
    return () => window.clearTimeout(timer);
  }, [greeted, greetAfter]);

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
    <span
      className={cx(
        styles.holder,
        mood === 'working' ? styles.working : !greeted ? styles.still : greetAfter !== undefined && styles.greeting,
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {state === 'ready' ? (
        <span className={styles.strip} style={{ '--copilot-sprite': `url("${SPRITE}")` } as CSSProperties} />
      ) : (
        <CopilotIcon size={size} />
      )}
    </span>
  );
}
