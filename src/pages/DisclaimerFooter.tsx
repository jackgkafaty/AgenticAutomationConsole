import { XIcon } from '@primer/octicons-react';
import { useEffect, useRef } from 'react';
import { Button } from '../components/ui/Button';
import styles from './shell.module.scss';

/**
 * Pinned to the bottom of every page until closed: the app is educational and isn't an official GitHub product. Its
 * height is published as --cp-notice-height so the sidebar, sticky action bars, and focus scrolling stay above it.
 */
export function DisclaimerFooter({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const footer = ref.current;
    if (!footer) return undefined;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty('--cp-notice-height', `${footer.offsetHeight}px`);
    });
    observer.observe(footer);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--cp-notice-height');
    };
  }, []);

  const close = () => {
    // The button goes away with the notice, so keyboard focus moves to the page instead of being lost.
    document.getElementById('main')?.focus({ preventScroll: true });
    onClose();
  };

  return (
    <footer ref={ref} className={styles.disclaimer} aria-label="Educational content notice">
      <div className={styles.disclaimerInner}>
        <svg className={styles.disclaimerIcon} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
          <path
            fillRule="evenodd"
            d="M0 8a8 8 0 1 0 16 0A8 8 0 1 0 0 8Zm8-4.75a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2ZM7.1 7h1.8v5.25H7.1Z"
          />
        </svg>
        <p className={styles.disclaimerText}>
          <strong className={styles.disclaimerLabel}>Educational Content:</strong> This application is provided “as is” for
          educational purposes. It isn’t an official GitHub application, GitHub doesn’t provide support for it, and you use
          it at your own risk. For GitHub’s official documentation, pricing and offerings, please visit{' '}
          <a href="https://docs.github.com" target="_blank" rel="noopener noreferrer">
            GitHub Docs<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
          .
        </p>
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          aria-label="Close notice"
          title="Close until you next sign in"
          icon={<XIcon size={16} />}
          className={styles.disclaimerClose}
          onClick={close}
        />
      </div>
    </footer>
  );
}
