import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cx } from '../../lib/format';
import styles from './MarkdownPreview.module.scss';

// Raw HTML is skipped, links open safely, and images render as text so previews never fetch remote content.
const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
  img: ({ alt }) => <span>[image{alt ? `: ${alt}` : ''}]</span>,
};

/** Markdown as GitHub renders it. `wide` fills its container instead of keeping lines to a readable length. */
export default function MarkdownPreview({ source, wide = false }: { source: string; wide?: boolean }) {
  return (
    <div className={cx(styles.markdown, wide && styles.wide)}>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={COMPONENTS}>
        {source}
      </Markdown>
    </div>
  );
}
