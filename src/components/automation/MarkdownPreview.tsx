import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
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

/** Markdown as GitHub renders it. */
export default function MarkdownPreview({ source }: { source: string }) {
  return (
    <div className={styles.markdown}>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={COMPONENTS}>
        {source}
      </Markdown>
    </div>
  );
}
