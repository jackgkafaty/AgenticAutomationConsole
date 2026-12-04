import { lazy, Suspense } from 'react';
import { Skeleton } from '../ui/Feedback';

// The Markdown renderer is the largest dependency, so it loads only when a preview is shown.
const MarkdownPreview = lazy(() => import('./MarkdownPreview'));

export function LazyMarkdownPreview({ source }: { source: string }) {
  return (
    <Suspense fallback={<Skeleton width="60%" />}>
      <MarkdownPreview source={source} />
    </Suspense>
  );
}
