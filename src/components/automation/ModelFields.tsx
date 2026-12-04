import type { AutomationDraft } from '../../lib/draft';
import { findModel, REASONING_LABELS, type ReasoningLevel, reasoningLabel } from '../../lib/models';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';
import { Callout } from '../ui/Feedback';
import { Field } from '../ui/Form';
import type { ModelCatalog } from './hooks';
import styles from './AutomationForm.module.scss';

export function ModelFields({
  draft,
  onChange,
  catalog,
  error,
}: {
  draft: AutomationDraft;
  onChange: (draft: AutomationDraft) => void;
  catalog: ModelCatalog;
  error?: string;
}) {
  const model = draft.model ? findModel(catalog.options, draft.model) : undefined;
  const listed = !draft.model || catalog.options.some((option) => option.id === draft.model);
  const levels: string[] = [...(model?.reasoning ?? [])];
  if (draft.reasoningEffort && !levels.includes(draft.reasoningEffort)) levels.push(draft.reasoningEffort);

  const setModel = (id: string) => {
    const next = id ? findModel(catalog.options, id) : undefined;
    const keep = Boolean(next?.reasoning.includes(draft.reasoningEffort as ReasoningLevel));
    onChange({ ...draft, model: id, reasoningEffort: keep ? draft.reasoningEffort : '' });
  };

  const reasoningHint = !draft.model
    ? 'Auto picks the reasoning level along with the model.'
    : model && model.reasoning.length === 0
      ? `${model.name} doesn’t support configurable reasoning.`
      : 'Higher levels can improve complex work but take longer and use more AI credits.';

  // Grouping by provider keeps each provider's models together even if the catalog interleaves them.
  const providers = [...new Set(catalog.options.map((option) => option.provider))];
  const modelOptions: DropdownOption[] = [
    { value: '', label: 'Auto', description: 'GitHub picks the model for each run' },
    ...providers.flatMap((provider) =>
      catalog.options
        .filter((option) => option.provider === provider)
        .map((option) => ({ value: option.id, label: option.name, group: provider })),
    ),
    ...(listed ? [] : [{ value: draft.model, label: draft.model, hint: 'Current' }]),
  ];
  const reasoningOptions: DropdownOption[] = [
    { value: '', label: draft.model ? 'Model default' : 'Chosen by Auto' },
    ...levels.map((level) =>
      level in REASONING_LABELS ? { value: level, label: reasoningLabel(level) } : { value: level, label: level, hint: 'Current' },
    ),
  ];

  return (
    <>
      <div className={styles.twoColumn}>
        <Field
          label="Model"
          hint={
            catalog.source === 'policy'
              ? 'Models your organization’s policy enables for Copilot cloud agent.'
              : 'Models GitHub supports for Copilot cloud agent.'
          }
        >
          {(control) => (
            <Dropdown {...control} options={modelOptions} value={draft.model} onChange={setModel} searchLabel="Find a model" />
          )}
        </Field>
        <Field label="Reasoning effort" hint={reasoningHint} error={error}>
          {(control) => (
            <Dropdown
              {...control}
              options={reasoningOptions}
              value={draft.model ? draft.reasoningEffort : ''}
              disabled={!draft.model || levels.length === 0}
              onChange={(reasoningEffort) => onChange({ ...draft, reasoningEffort })}
            />
          )}
        </Field>
      </div>
      {catalog.notice ? <Callout tone="info">{catalog.notice}</Callout> : null}
      {catalog.source === 'policy' && catalog.options.length === 0 ? (
        <Callout tone="warning">
          Your organization’s model policy doesn’t enable any model Copilot cloud agent supports, so runs will use Auto.
        </Callout>
      ) : null}
    </>
  );
}
