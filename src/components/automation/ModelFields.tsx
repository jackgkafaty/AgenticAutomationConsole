import type { AutomationDraft } from '../../lib/draft';
import { findModel, type ModelOption, REASONING_LABELS, type ReasoningLevel, reasoningLabel } from '../../lib/models';
import { Callout } from '../ui/Feedback';
import { Field, Select } from '../ui/Form';
import type { ModelCatalog } from './hooks';
import styles from './AutomationForm.module.scss';

function byProvider(options: readonly ModelOption[]): [string, ModelOption[]][] {
  const groups = new Map<string, ModelOption[]>();
  for (const option of options) groups.set(option.provider, [...(groups.get(option.provider) ?? []), option]);
  return [...groups.entries()];
}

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
            <Select {...control} value={draft.model} onChange={(event) => setModel(event.target.value)}>
              <option value="">Auto (GitHub picks the model)</option>
              {byProvider(catalog.options).map(([provider, options]) => (
                <optgroup key={provider} label={provider}>
                  {options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              {!listed ? <option value={draft.model}>{draft.model} (current)</option> : null}
            </Select>
          )}
        </Field>
        <Field label="Reasoning effort" hint={reasoningHint} error={error}>
          {(control) => (
            <Select
              {...control}
              value={draft.model ? draft.reasoningEffort : ''}
              disabled={!draft.model || levels.length === 0}
              onChange={(event) => onChange({ ...draft, reasoningEffort: event.target.value })}
            >
              <option value="">{draft.model ? 'Model default' : 'Chosen by Auto'}</option>
              {levels.map((level) => (
                <option key={level} value={level}>
                  {level in REASONING_LABELS ? reasoningLabel(level) : `${level} (current)`}
                </option>
              ))}
            </Select>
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
