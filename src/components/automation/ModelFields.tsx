import type { AutomationDraft } from '../../lib/draft';
import {
  AUTO_MODEL_NAME,
  findModel,
  formatCredits,
  formatTokenCount,
  MODEL_CATEGORIES,
  type ModelOption,
  REASONING_DESCRIPTIONS,
  REASONING_LABELS,
  type ReasoningLevel,
} from '../../lib/models';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';
import styles from './AutomationForm.module.scss';
import { ProviderLogo } from './ProviderLogo';
import type { ModelCatalog } from '../../state/modelCatalog';


/** What GitHub's model picker shows on hover: the cost per 1M tokens and the largest context window. */
function ModelDetails({ model }: { model: ModelOption }) {
  const { pricing } = model;
  return (
    <div className={styles.modelCard}>
      <p className={styles.modelCardTitle}>{model.name}</p>
      <p className={styles.modelCardHeading}>Cost / 1M tokens</p>
      <dl className={styles.modelCardRows}>
        <dt>Input:</dt>
        <dd>{formatCredits(pricing.input)}</dd>
        <dt>Cached input:</dt>
        <dd>{formatCredits(pricing.cachedInput)}</dd>
        <dt>Output:</dt>
        <dd>{formatCredits(pricing.output)}</dd>
      </dl>
      {model.promotion ? <p className={styles.modelCardNote}>Promotional price {model.promotion}.</p> : null}
      {model.maxContext ? (
        <>
          <p className={styles.modelCardHeading}>Max context</p>
          <p className={styles.modelCardValue}>{formatTokenCount(model.maxContext)}</p>
        </>
      ) : null}
    </div>
  );
}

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
  const known = (id: string) =>
    catalog.options.some((option) => option.id === id) || catalog.disabled.some((option) => option.id === id);
  const listed = !draft.model || known(draft.model);
  const levels: string[] = [...(model?.reasoning ?? [])];
  if (draft.reasoningEffort && !levels.includes(draft.reasoningEffort)) levels.push(draft.reasoningEffort);

  const setModel = (id: string) => {
    const next = id ? findModel(catalog.options, id) : undefined;
    const keep = Boolean(next?.reasoning.includes(draft.reasoningEffort as ReasoningLevel));
    onChange({ ...draft, model: id, reasoningEffort: keep ? draft.reasoningEffort : '' });
  };

  const modelOptions: DropdownOption[] = [
    { value: '', label: AUTO_MODEL_NAME, description: 'GitHub picks the model for each run', icon: <ProviderLogo size={18} /> },
    ...MODEL_CATEGORIES.flatMap((category) =>
      catalog.options
        .filter((option) => option.category === category.id)
        .map((option) => ({
          value: option.id,
          label: option.name,
          group: category.label,
          icon: <ProviderLogo provider={option.provider} size={18} />,
        })),
    ),
    // Shown so people can see the policy at work, but they can't be chosen.
    ...catalog.disabled.map((option) => ({
      value: option.id,
      label: option.name,
      group: catalog.source === 'enterprise' ? 'Not enabled by your enterprise' : 'Disabled by your organization',
      icon: <ProviderLogo provider={option.provider} size={18} />,
      disabled: true,
    })),
    ...(listed
      ? []
      : [
          {
            value: draft.model,
            label: draft.model === 'auto' ? AUTO_MODEL_NAME : draft.model,
            hint: 'Current',
            icon: draft.model === 'auto' ? <ProviderLogo size={18} /> : <ProviderLogo provider="" size={18} />,
          },
        ]),
  ];
  const reasoningOptions: DropdownOption[] = [
    { value: '', label: 'Default', description: 'Let the model pick its default reasoning effort' },
    ...levels.map((level) =>
      level in REASONING_LABELS
        ? {
            value: level,
            label: REASONING_LABELS[level as ReasoningLevel],
            description: REASONING_DESCRIPTIONS[level as ReasoningLevel],
          }
        : { value: level, label: level, hint: 'Current' },
    ),
  ];

  return (
    <>
      <Dropdown
        variant="inline"
        aria-label="Model"
        title="Models"
        icon={<ProviderLogo provider={draft.model && draft.model !== 'auto' ? (model?.provider ?? '') : undefined} />}
        options={modelOptions}
        value={draft.model}
        onChange={setModel}
        searchable={false}
        menuWidth={320}
        renderDetails={(option) => {
          const details = option.value ? catalog.options.find((entry) => entry.id === option.value) : undefined;
          return details ? <ModelDetails model={details} /> : null;
        }}
      />
      {draft.model && levels.length > 0 ? (
        <Dropdown
          variant="inline"
          aria-label="Reasoning effort"
          title="Reasoning effort"
          options={reasoningOptions}
          value={draft.reasoningEffort}
          onChange={(reasoningEffort) => onChange({ ...draft, reasoningEffort })}
          searchable={false}
          menuWidth={288}
        />
      ) : null}
    </>
  );
}

/** Explains models the organization disabled, and when the list comes from GitHub's published list instead of the policy. */
export function ModelNotices({ catalog, model }: { catalog: ModelCatalog; model: string }) {
  const disabled = model ? catalog.disabled.find((option) => option.id === model) : undefined;
  return (
    <>
      {disabled ? (
        <p className={styles.modelWarning}>
          {catalog.source === 'enterprise'
            ? `${disabled.name} isn’t enabled across the ${catalog.enterprise ?? ''} enterprise. Choose an enabled model, or ask an enterprise owner to enable it.`
            : `${disabled.name} is disabled by your organization’s model policy. Choose an enabled model, or ask an organization owner to enable it.`}
        </p>
      ) : null}
      {catalog.notice ? <p className={styles.modelNotice}>{catalog.notice}</p> : null}
      {catalog.source !== 'published' && catalog.options.length === 0 ? (
        <p className={styles.modelNotice}>
          Your organization’s model policy doesn’t enable any model Copilot cloud agent supports, so runs will use{' '}
          {AUTO_MODEL_NAME}.
        </p>
      ) : null}
    </>
  );
}
