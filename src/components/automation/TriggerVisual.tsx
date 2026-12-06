import {
  AlertIcon,
  CheckCircleFillIcon,
  CheckCircleIcon,
  ClockIcon,
  CodeReviewIcon,
  CodescanIcon,
  CommentDiscussionIcon,
  CommentIcon,
  DependabotIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  IssueClosedIcon,
  IssueOpenedIcon,
  IssueReopenedIcon,
  KeyIcon,
  ShieldIcon,
  TagIcon,
  WorkflowIcon,
  XCircleFillIcon,
  XIcon,
  ZapIcon,
} from '@primer/octicons-react';
import { type TriggerCategory, triggerCategory } from '../../lib/triggers';
import styles from './AutomationForm.module.scss';

type Octicon = typeof ClockIcon;
/** GitHub's state colors: open is green, done purple, closed red, attention yellow, accent blue. */
type TriggerTone = 'open' | 'done' | 'closed' | 'attention' | 'accent' | 'muted';

// The icon and color GitHub's automation form gives each trigger.
const VISUALS: Record<string, readonly [Octicon, TriggerTone]> = {
  interval: [ClockIcon, 'muted'],
  issue_assigned: [IssueOpenedIcon, 'open'],
  issue_closed: [IssueClosedIcon, 'done'],
  issue_comment: [CommentIcon, 'muted'],
  issue_labeled: [TagIcon, 'accent'],
  issue_opened: [IssueOpenedIcon, 'open'],
  issue_reopened: [IssueReopenedIcon, 'open'],
  sub_issue_added: [IssueOpenedIcon, 'open'],
  pull_request_assigned: [GitPullRequestIcon, 'open'],
  pull_request_closed: [GitPullRequestClosedIcon, 'closed'],
  pull_request_comment: [CommentDiscussionIcon, 'muted'],
  pull_request_converted_to_draft: [GitPullRequestDraftIcon, 'muted'],
  pull_request_labeled: [TagIcon, 'accent'],
  pull_request_merge_conflict: [XCircleFillIcon, 'closed'],
  pull_request_merged: [GitPullRequestIcon, 'done'],
  pull_request_opened: [GitPullRequestIcon, 'open'],
  pull_request_ready_for_review: [GitPullRequestIcon, 'open'],
  pull_request_reopened: [GitPullRequestIcon, 'open'],
  pull_request_review_dismissed: [XIcon, 'muted'],
  pull_request_review_requested: [GitPullRequestIcon, 'attention'],
  pull_request_review_submitted: [CodeReviewIcon, 'done'],
  pull_request_synchronize: [GitPullRequestIcon, 'attention'],
  pull_request_review_thread_resolved: [CheckCircleFillIcon, 'done'],
  pull_request_review_thread_unresolved: [CheckCircleIcon, 'attention'],
  workflow_run: [XCircleFillIcon, 'muted'],
  discussion_opened: [CommentDiscussionIcon, 'open'],
  discussion_updated: [CommentDiscussionIcon, 'accent'],
  discussion_comment: [CommentIcon, 'muted'],
  code_scanning_alert: [CodescanIcon, 'open'],
  dependabot_alert: [DependabotIcon, 'open'],
  secret_scanning_alert: [KeyIcon, 'open'],
  automation_completed: [WorkflowIcon, 'done'],
  automation_failed: [AlertIcon, 'closed'],
};

const CATEGORY_ICONS: Record<TriggerCategory, Octicon> = {
  Issues: IssueOpenedIcon,
  'Pull requests': GitPullRequestIcon,
  Discussions: CommentDiscussionIcon,
  Security: ShieldIcon,
  Automations: WorkflowIcon,
  Other: ZapIcon,
  Schedule: ClockIcon,
};

function triggerVisual(id: string): { Icon: Octicon; tone: TriggerTone } {
  const known = VISUALS[id];
  return known ? { Icon: known[0], tone: known[1] } : { Icon: CATEGORY_ICONS[triggerCategory(id)], tone: 'muted' };
}

/** A trigger's icon in GitHub's color for it, as on each trigger card. */
export function TriggerIcon({ id }: { id: string }) {
  const { Icon, tone } = triggerVisual(id);
  return (
    <span className={styles.triggerIcon} data-tone={tone} aria-hidden="true">
      <Icon size={16} />
    </span>
  );
}

/** A trigger's icon without color, as in the "Choose a trigger" menu. */
export function TriggerGlyph({ id }: { id: string }) {
  const { Icon } = triggerVisual(id);
  return <Icon size={16} />;
}

export function CategoryIcon({ category }: { category: TriggerCategory }) {
  const Icon = CATEGORY_ICONS[category];
  return <Icon size={16} />;
}
