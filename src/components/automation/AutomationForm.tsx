import { OrganizationIcon, PersonIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import type { ActorRequirement, AutomationDraft, DraftValidation } from '../../lib/draft';
import { Panel } from '../ui/Layout';
import { ChoiceCards, Field, Select, Switch, TextInput } from '../ui/Form';
import styles from './AutomationForm.module.scss';
import type { ModelCatalog, RepoCapabilities } from './hooks';
import { MarkdownEditor } from './MarkdownEditor';
import { ModelFields } from './ModelFields';
import { ToolPicker } from './ToolPicker';
import { TriggerEditor } from './TriggerEditor';

const SECTIONS = [
  { id: 'automation-basics', label: 'Basics' },
  { id: 'automation-triggers', label: 'Triggers' },
  { id: 'automation-prompt', label: 'Prompt' },
  { id: 'automation-model', label: 'Model' },
  { id: 'automation-permissions', label: 'Permissions' },
] as const;

export function AutomationForm({
  mode,
  draft,
  onChange,
  validation,
  showErrors,
  capabilities,
  models,
  source,
}: {
  mode: 'create' | 'edit';
  draft: AutomationDraft;
  onChange: (draft: AutomationDraft) => void;
  validation: DraftValidation;
  showErrors: boolean;
  capabilities: RepoCapabilities;
  models: ModelCatalog;
  /** Create mode: the control that chooses which repository supplies trigger and tool options. */
  source?: ReactNode;
}) {
  const repoName = capabilities.repoName ?? 'the selected repository';
  const update = (patch: Partial<AutomationDraft>) => onChange({ ...draft, ...patch });
  const errors = showErrors ? validation : undefined;
  const sectionErrors: Record<(typeof SECTIONS)[number]['id'], number> = {
    'automation-basics': Number(Boolean(errors?.name)),
    'automation-triggers': errors
      ? errors.unavailableTriggers.length +
        Object.values(errors.triggers).reduce((total, fields) => total + Object.keys(fields).length, 0)
      : 0,
    'automation-prompt': Number(Boolean(errors?.prompt)),
    'automation-model': Number(Boolean(errors?.reasoning)),
    'automation-permissions': 0,
  };

  const actorOptions: { value: ActorRequirement; label: string }[] = [
    ...(mode === 'create' || draft.actorRequirement === 'default'
      ? [{ value: 'default' as const, label: 'Follow the organization or repository policy' }]
      : []),
    { value: 'required', label: 'Only people with write access' },
    { value: 'not-required', label: 'Anyone the policy allows, including read access' },
  ];

  return (
    <div className={styles.layout}>
      <nav className={styles.nav} aria-label="Automation sections">
        {SECTIONS.map((section) => (
          <button
            key={section.id}
            type="button"
            className={styles.navButton}
            onClick={() => document.getElementById(section.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            {section.label}
            {sectionErrors[section.id] > 0 ? (
              <span className={styles.navErrors} aria-label={`${sectionErrors[section.id]} issues`}>
                {sectionErrors[section.id]}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      <div className={styles.sections}>
        {source}

        <Panel id="automation-basics" title="Basics">
          <Field label="Name" error={errors?.name} hint="Shown in the Agents tab of each repository.">
            {(control) => (
              <TextInput
                {...control}
                value={draft.name}
                placeholder="Weekly dependency triage"
                autoComplete="off"
                onChange={(event) => update({ name: event.target.value })}
              />
            )}
          </Field>
          <ChoiceCards
            legend="Type"
            hint={mode === 'edit' ? 'The type is fixed when an automation is created.' : undefined}
            value={draft.type}
            disabled={mode === 'edit'}
            onChange={(type) => update({ type })}
            options={[
              {
                value: 'shared',
                title: 'Shared',
                icon: <OrganizationIcon size={16} />,
                description:
                  'Belongs to the repository. Anyone with read access sees it and anyone with write access manages it. Runs act as Copilot, and the organization pays for AI credits.',
              },
              {
                value: 'personal',
                title: 'Personal',
                icon: <PersonIcon size={16} />,
                description: 'Only you can see it. Runs act as you, and AI credits are charged to you.',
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
        </Panel>

        <Panel
          id="automation-triggers"
          title="Triggers"
          description="Choose the events or schedule that start a run. Filters narrow which events count."
        >
          <TriggerEditor
            status={capabilities.status}
            definitions={capabilities.triggers}
            error={capabilities.triggersError}
            repoName={repoName}
            triggers={draft.triggers}
            onChange={(triggers) => update({ triggers })}
            errors={errors?.triggers ?? {}}
            unavailable={errors?.unavailableTriggers ?? []}
            automations={capabilities.automations}
          />
        </Panel>

        <Panel
          id="automation-prompt"
          title="Prompt"
          description="Tell Copilot what to do on each run. Sessions are visible to people with access to the repository, so don’t include secrets."
        >
          <Field label="Instructions" error={errors?.prompt}>
            {(control) => (
              <MarkdownEditor
                id={control.id}
                describedBy={control['aria-describedby']}
                invalid={Boolean(errors?.prompt)}
                value={draft.prompt}
                onChange={(prompt) => update({ prompt })}
                placeholder={'## Goal\nTriage new issues: add labels, ask for missing details, and flag duplicates.'}
              />
            )}
          </Field>
        </Panel>

        <Panel id="automation-model" title="Model" description="Choose the model and reasoning effort for each run.">
          <ModelFields draft={draft} onChange={onChange} catalog={models} error={errors?.reasoning} />
        </Panel>

        <Panel
          id="automation-permissions"
          title="Permissions"
          description="Choose the tools Copilot can use and who can start event-triggered runs."
        >
          <ToolPicker
            status={capabilities.status}
            catalog={capabilities.tools}
            error={capabilities.toolsError}
            repoName={repoName}
            selected={draft.tools}
            onChange={(tools) => update({ tools })}
          />
          <div className={styles.permissionRows}>
            <Field
              label="Who can start runs from events"
              hint="Scheduled runs always act as the automation owner."
              className={styles.narrowField}
            >
              {(control) => (
                <Select
                  {...control}
                  value={draft.actorRequirement}
                  onChange={(event) => update({ actorRequirement: event.target.value as ActorRequirement })}
                >
                  {actorOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Switch
              checked={draft.continuousHistory}
              onChange={(continuousHistory) => update({ continuousHistory })}
              label="Continuous history"
              description="Each run builds on earlier runs’ session history, and runs never overlap."
            />
          </div>
        </Panel>
      </div>
    </div>
  );
}
