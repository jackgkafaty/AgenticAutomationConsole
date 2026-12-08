import styles from './WorkingDots.module.scss';

/** An ellipsis whose three periods hop in turn, after text such as "Copilot is working". Still with reduced motion. */
export function WorkingDots() {
  return (
    <span className={styles.dots} aria-hidden="true">
      <span>.</span>
      <span>.</span>
      <span>.</span>
    </span>
  );
}
