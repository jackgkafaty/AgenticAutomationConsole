import type { AutomationDraft } from '../../lib/draft';
import { findModel, REASONING_LABELS, type ReasoningLevel, reasoningLabel } from '../../lib/models';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';
import styles from './AutomationForm.module.scss';
import { ProviderLogo } from './ProviderLogo';
import type { ModelCatalog } from './hooks';

/** The model and reasoning effort as compact pickers along the bottom of the prompt box, as GitHub shows them. */
export function ModelPicker({
  draft,
  onChange,
  catalog,
}: {
  draft: AutomationDraft;
  onChange: (draft: AutomationDraft) => void;
  catalog: ModelCatalog;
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

  // Grouping by provider keeps each provider's models together even if the catalog interleaves them.
  const providers = [...new Set(catalog.options.map((option) => option.provider))];
  const modelOptions: DropdownOption[] = [
    { value: '', label: 'Auto', description: 'GitHub picks the model for each run', icon: <ProviderLogo /> },
    ...providers.flatMap((provider) =>
      catalog.options
        .filter((option) => option.provider === provider)
        .map((option) => ({
          value: option.id,
          label: option.name,
          group: provider,
          icon: <ProviderLogo provider={option.provider} />,
        })),
    ),
    ...(listed ? [] : [{ value: draft.model, label: draft.model, hint: 'Current', icon: <ProviderLogo provider="" /> }]),
  ];
  const reasoningOptions: DropdownOption[] = [
    { value: '', label: 'Default', description: 'The model’s default reasoning effort' },
    ...levels.map((level) =>
      level in REASONING_LABELS ? { value: level, label: reasoningLabel(level) } : { value: level, label: level, hint: 'Current' },
    ),
  ];

  return (
    <>
      <Dropdown
        variant="inline"
        aria-label="Model"
        icon={<ProviderLogo provider={draft.model ? (model?.provider ?? '') : undefined} />}
        options={modelOptions}
        value={draft.model}
        onChange={setModel}
        searchLabel="Find a model"
        menuWidth={288}
      />
      {draft.model && levels.length > 0 ? (
        <Dropdown
          variant="inline"
          aria-label="Reasoning effort"
          options={reasoningOptions}
          value={draft.reasoningEffort}
          onChange={(reasoningEffort) => onChange({ ...draft, reasoningEffort })}
          menuWidth={224}
        />
      ) : null}
    </>
  );
}

/** Explains when the model list comes from GitHub's published list instead of the organization's policy. */
export function ModelNotices({ catalog }: { catalog: ModelCatalog }) {
  return (
    <>
      {catalog.notice ? <p className={styles.modelNotice}>{catalog.notice}</p> : null}
      {catalog.source === 'policy' && catalog.options.length === 0 ? (
        <p className={styles.modelNotice}>
          Your organization’s model policy doesn’t enable any model Copilot cloud agent supports, so runs will use Auto.
        </p>
      ) : null}
    </>
  );
}
