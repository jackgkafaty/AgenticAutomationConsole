import { type ReactNode, useId } from 'react';
import { type ActorRequirement, type AutomationDraft, type DraftValidation, NAME_LIMIT, PROMPT_LIMIT } from '../../lib/draft';
import { Dropdown } from '../ui/Dropdown';
import { Field, RadioList, Switch, TextInput } from '../ui/Form';
import styles from './AutomationForm.module.scss';
import type { ModelCatalog } from '../../state/modelCatalog';
import type { RepoCapabilities } from './hooks';
import { ModelNotices, ModelPicker } from './ModelFields';
import { withRepositoryWrites, writeScopeChoices } from '../../lib/triggers';
import { PromptImprover } from './PromptImprover';
import { PromptInput } from './PromptInput';
import { ToolPicker } from './ToolPicker';
import { TriggerEditor } from './TriggerEditor';

function Required() {
  return (
    <span className={styles.required} aria-hidden="true">
      {' '}
      *
    </span>
  );
}

/** A section heading with its description, and optional actions at the right, as on GitHub's forms. */
function FormSection({
  id,
  title,
  description,
  actions,
  children,
}: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section id={id} className={styles.section} aria-labelledby={headingId}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeading}>
          <h2 id={headingId} className={styles.sectionTitle}>
            {title}
          </h2>
          {description ? <p className={styles.sectionDescription}>{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** One column, like GitHub's new automation form: name, type, triggers, the prompt with its model, then permissions. */
export function AutomationForm({
  mode,
  draft,
  onChange,
  validation,
  showErrors,
  capabilities,
  models,
}: {
  mode: 'create' | 'edit';
  draft: AutomationDraft;
  onChange: (draft: AutomationDraft) => void;
  validation: DraftValidation;
  showErrors: boolean;
  capabilities: RepoCapabilities;
  models: ModelCatalog;
}) {
  const update = (patch: Partial<AutomationDraft>) => onChange({ ...draft, ...patch });
  const errors = showErrors ? validation : undefined;
  // Like GitHub's form, going over a length limit is flagged while typing rather than cut off.
  const nameError = errors?.name ?? (draft.name.trim().length > NAME_LIMIT ? validation.name : undefined);
  const promptError =
    errors?.prompt ??
    (draft.prompt.length > PROMPT_LIMIT ? validation.prompt : undefined) ??
    errors?.model ??
    errors?.reasoning;

  const actorOptions: { value: ActorRequirement; label: string }[] = [
    ...(mode === 'create' || draft.actorRequirement === 'default'
      ? [{ value: 'default' as const, label: 'Follow the organization or repository policy' }]
      : []),
    { value: 'required', label: 'Only people with write access' },
    { value: 'not-required', label: 'Anyone the policy allows, including read access' },
  ];

  return (
    <div className={styles.form}>
      <div id="automation-basics" className={styles.basics}>
        <Field
          label={
            <>
              Name
              <Required />
            </>
          }
          error={nameError}
          hint={`${Math.max(0, NAME_LIMIT - draft.name.length)} characters remaining`}
        >
          {(control) => (
            <TextInput
              {...control}
              value={draft.name}
              required
              autoComplete="off"
              placeholder="Enter a short name"
              onChange={(event) => update({ name: event.target.value })}
            />
          )}
        </Field>

        <RadioList
          columns
          legend="Type"
          hint={mode === 'edit' ? 'The type is fixed when an automation is created.' : undefined}
          value={draft.type}
          disabled={mode === 'edit'}
          onChange={(type) => update({ type })}
          options={[
            {
              value: 'personal',
              title: 'Personal',
              description:
                'Only you can see this automation. AI credits are charged to your user. Actions taken on GitHub use your identity.',
            },
            {
              value: 'shared',
              title: 'Shared',
              description:
                'Visible to everyone with access to the repository. AI credits are charged to the repository owner. Actions taken on GitHub use Copilot’s identity.',
            },
          ]}
        />

        <Switch
          checked={draft.enabled}
          onChange={(enabled) => update({ enabled })}
          label="Enabled"
          description={
            draft.enabled
              ? 'Triggers start runs as soon as the automation is saved.'
              : 'Saved turned off. Nothing runs until it’s enabled.'
          }
        />
      </div>

      <TriggerEditor
        status={capabilities.status}
        definitions={capabilities.triggers}
        error={capabilities.triggersError}
        triggers={draft.triggers}
        onChange={(triggers) => update({ triggers })}
        errors={errors?.triggers ?? {}}
        unavailable={errors?.unavailableTriggers ?? []}
        automations={capabilities.automations}
        onRetry={capabilities.retry}
      />

      <div id="automation-prompt" className={styles.prompt}>
        <Field
          label={
            <>
              Prompt
              <Required />
            </>
          }
          error={promptError}
          hint={`${Math.max(0, PROMPT_LIMIT - draft.prompt.length).toLocaleString()} characters remaining`}
        >
          {(control) => (
            <PromptInput
              control={control}
              invalid={Boolean(promptError)}
              value={draft.prompt}
              placeholder="Describe what the agent should do"
              onChange={(prompt) => update({ prompt })}
              footer={
                <>
                  <ModelPicker draft={draft} onChange={onChange} catalog={models} />
                  <PromptImprover
                    prompt={draft.prompt}
                    name={draft.name}
                    catalog={capabilities.status === 'ready' ? capabilities.tools : null}
                    selectedTools={draft.tools}
                    triggers={writeScopeChoices(draft.triggers, capabilities.triggers)}
                    onApply={({ prompt, tools, widenTriggers }) =>
                      update({
                        prompt,
                        tools: [...new Set([...draft.tools, ...tools])],
                        triggers: withRepositoryWrites(draft.triggers, widenTriggers),
                      })
                    }
                  />
                </>
              }
            />
          )}
        </Field>
        <ModelNotices catalog={models} model={draft.model} />
      </div>

      <FormSection
        id="automation-permissions"
        title="Permissions"
        description="Choose the tools Copilot can use and who can start event-triggered runs."
      >
        <ToolPicker
          status={capabilities.status}
          catalog={capabilities.tools}
          error={capabilities.toolsError}
          selected={draft.tools}
          onChange={(tools) => update({ tools })}
          onRetry={capabilities.retry}
        />
        <div className={styles.permissionRows}>
          <Field
            label="Who can start runs from events"
            hint="Scheduled runs always act as the automation owner."
            className={styles.narrowField}
          >
            {(control) => (
              <Dropdown
                {...control}
                options={actorOptions}
                value={draft.actorRequirement}
                onChange={(next) => update({ actorRequirement: next as ActorRequirement })}
              />
            )}
          </Field>
          <Switch
            checked={draft.continuousHistory}
            onChange={(continuousHistory) => update({ continuousHistory })}
            label="Continuous history"
            description="Each run builds on earlier runs’ session history, and runs never overlap."
          />
        </div>
      </FormSection>
    </div>
  );
}
