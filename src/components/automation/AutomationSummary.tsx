import type { TriggerDefinition } from '../../api/types';
import {
  actorRequirementLabel,
  type AutomationDraft,
  effortLabel,
  modelLabel,
} from '../../lib/draft';
import type { ModelOption } from '../../lib/models';
import { cleanTriggers, formatTriggerValue, humanize } from '../../lib/triggers';
import { Badge } from '../ui/Feedback';
import { SummaryList } from '../ui/Layout';
import styles from './AutomationForm.module.scss';

/** Read-only description of exactly what a create request would configure. */
export function AutomationSummary({
  draft,
  models,
  definitions,
}: {
  draft: AutomationDraft;
  models: readonly ModelOption[];
  definitions: TriggerDefinition[] | null;
}) {
  const triggers = cleanTriggers(draft.triggers);
  const triggerIds = Object.keys(triggers);
  const definition = (id: string) => definitions?.find((candidate) => candidate.id === id);
  const fieldLabel = (triggerId: string, fieldId: string) =>
    definition(triggerId)?.fields.find((field) => field.id === fieldId)?.label ?? humanize(fieldId);

  return (
    <SummaryList
      items={[
        { term: 'Name', value: draft.name.trim() },
        {
          term: 'Type',
          value:
            draft.type === 'shared'
              ? 'Shared: belongs to each repository, and runs act as Copilot'
              : 'Personal: only you can see it, and runs act as you',
        },
        {
          term: 'Status',
          value: draft.enabled ? (
            <>
              <Badge tone="success">Enabled</Badge> Responds to triggers as soon as it’s created
            </>
          ) : (
            <>
              <Badge>Turned off</Badge> Nothing runs until it’s enabled
            </>
          ),
        },
        {
          term: 'Triggers',
          value:
            triggerIds.length > 0 ? (
              <ul className={styles.summaryTriggers}>
                {triggerIds.map((id) => {
                  const entries = Object.entries(triggers[id] ?? {});
                  return (
                    <li key={id}>
                      <strong>{definition(id)?.title ?? humanize(id)}</strong>
                      {entries.length > 0 ? (
                        <span className={styles.muted}>
                          {' '}
                          — {entries.map(([field, value]) => `${fieldLabel(id, field)}: ${formatTriggerValue(field, value)}`).join(' · ')}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              'None. Runs start only manually or through the API.'
            ),
        },
        { term: 'Model', value: modelLabel(draft.model, models) },
        { term: 'Reasoning effort', value: effortLabel(draft) },
        {
          term: 'Tools',
          value:
            draft.tools.length > 0
              ? `${draft.tools.length}: ${draft.tools.slice(0, 12).join(', ')}${draft.tools.length > 12 ? `, and ${draft.tools.length - 12} more` : ''}`
              : 'None',
        },
        { term: 'Who can start runs', value: actorRequirementLabel(draft.actorRequirement) },
        { term: 'Continuous history', value: draft.continuousHistory ? 'On' : 'Off' },
      ]}
    />
  );
}
