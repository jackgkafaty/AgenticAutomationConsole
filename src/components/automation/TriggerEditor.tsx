import { AlertIcon, ChevronDownIcon, ChevronUpIcon, InfoIcon, PlusIcon, SyncIcon, TrashIcon } from '@primer/octicons-react';
import { useId, useState } from 'react';
import type { Automation, TriggerConfig, TriggerDefinition, TriggerField, TriggerValue } from '../../api/types';
import { cx, localTimeFromUtc } from '../../lib/format';
import {
  COPILOT_EVENTS_FIELD,
  formatOption,
  formatTriggerValue,
  humanize,
  initialTriggerConfig,
  isEmptyValue,
  isFieldApplicable,
  isPermissionField,
  REPO_LOCAL_FIELD,
  SCHEDULE_TRIGGER,
  supportsTriggerPermissions,
  TRIGGER_CATEGORIES,
  triggerCategory,
  WRITE_SCOPE_FIELD,
} from '../../lib/triggers';
import { ActionMenu, type ActionMenuEntry } from '../ui/ActionMenu';
import { Button } from '../ui/Button';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';
import { Callout, Skeleton } from '../ui/Feedback';
import { Checkbox, ChipInput, Field, Fieldset, TextInput } from '../ui/Form';
import styles from './AutomationForm.module.scss';
import { CategoryIcon, TriggerGlyph, TriggerIcon } from './TriggerVisual';

// Describe the expected value rather than showing a made-up one.
const PLACEHOLDERS: Record<string, string> = {
  query: 'GitHub search syntax',
  labels: 'Label name',
  paths: 'Path or glob pattern',
  workflows: 'Workflow name',
  body_substring: 'Text to match',
  assignees: 'Username',
  categories: 'Category name',
  automation_ids: 'Automation ID',
};

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

function withoutKey(config: TriggerConfig, key: string): TriggerConfig {
  return Object.fromEntries(Object.entries(config).filter(([entry]) => entry !== key));
}

/** Optional enum fields offer an explicit way back to GitHub's default; required ones show a placeholder instead. */
function enumOptions(field: TriggerField, options: DropdownOption[]): DropdownOption[] {
  return field.required ? options : [{ value: '', label: 'GitHub default' }, ...options];
}

function OptionalMark({ field }: { field: TriggerField }) {
  return field.required ? null : <span className={styles.optional}> (optional)</span>;
}

function AutomationSuggestions({
  automations,
  values,
  onAdd,
}: {
  automations: Automation[];
  values: string[];
  onAdd: (id: string) => void;
}) {
  const available = automations.filter((automation) => !values.includes(automation.id)).slice(0, 8);
  if (available.length === 0) return null;
  return (
    <div className={styles.suggestions}>
      {available.map((automation) => (
        <button key={automation.id} type="button" className={styles.suggestion} onClick={() => onAdd(automation.id)}>
          <PlusIcon size={12} aria-hidden="true" />
          {automation.name}
        </button>
      ))}
    </div>
  );
}

function TriggerFieldControl({
  triggerId,
  field,
  config,
  onChange,
  error,
  automations,
}: {
  triggerId: string;
  field: TriggerField;
  config: TriggerConfig;
  onChange: (value: TriggerValue | undefined) => void;
  error?: string;
  automations: Automation[] | null;
}) {
  const schema = field.schema;
  const value = config[field.id];
  let hint = field.description;
  if (triggerId === 'interval' && field.id === 'hour_utc' && typeof value === 'number') {
    const minute = typeof config.minute_utc === 'number' ? config.minute_utc : 0;
    hint = `${hint ? `${hint} ` : ''}That’s ${localTimeFromUtc(value, minute)} for you.`;
  }

  if (schema.type === 'boolean') {
    return <Checkbox checked={value === true} onChange={(checked) => onChange(checked ? true : undefined)} label={field.label} description={hint} />;
  }

  if (schema.type === 'array') {
    const values = Array.isArray(value) ? value : [];
    const options = schema.items.enum;
    if (options && options.length > 0) {
      return (
        <Fieldset
          legend={
            <>
              {field.label}
              <OptionalMark field={field} />
            </>
          }
          hint={hint}
          error={error}
          className={styles.fieldWide}
        >
          <div className={styles.optionRow}>
            {options.map((option) => (
              <Checkbox
                key={option}
                checked={values.includes(option)}
                label={formatOption(field.id, option)}
                onChange={(checked) =>
                  onChange(checked ? [...values, option] : values.filter((entry) => entry !== option))
                }
              />
            ))}
          </div>
        </Fieldset>
      );
    }
    return (
      <Field label={field.label} hint={hint} error={error} optional={!field.required} className={styles.fieldWide}>
        {(control) => (
          <>
            <ChipInput
              id={control.id}
              describedBy={control['aria-describedby']}
              invalid={Boolean(error)}
              values={values}
              onChange={(next) => onChange(next)}
              placeholder={`${PLACEHOLDERS[field.id] ?? 'Type a value'}, then press Enter`}
            />
            {field.id === REPO_LOCAL_FIELD && automations ? (
              <AutomationSuggestions automations={automations} values={values} onAdd={(id) => onChange([...values, id])} />
            ) : null}
          </>
        )}
      </Field>
    );
  }

  if (schema.type === 'integer') {
    const { minimum, maximum } = schema;
    const options =
      schema.enum ??
      (minimum !== undefined && maximum !== undefined && maximum - minimum <= 60 ? range(minimum, maximum) : undefined);
    if (options) {
      return (
        <Field label={field.label} hint={hint} error={error} optional={!field.required}>
          {(control) => (
            <Dropdown
              {...control}
              options={enumOptions(
                field,
                options.map((option) => ({ value: String(option), label: formatOption(field.id, option) })),
              )}
              value={typeof value === 'number' ? String(value) : ''}
              onChange={(next) => onChange(next === '' ? undefined : Number(next))}
            />
          )}
        </Field>
      );
    }
    return (
      <Field label={field.label} hint={hint} error={error} optional={!field.required}>
        {(control) => (
          <TextInput
            {...control}
            type="number"
            inputMode="numeric"
            step={1}
            min={minimum}
            max={maximum}
            value={typeof value === 'number' ? value : ''}
            onChange={(event) => onChange(event.target.value === '' ? undefined : Number(event.target.value))}
          />
        )}
      </Field>
    );
  }

  if (schema.type === 'string' && schema.enum && schema.enum.length > 0) {
    const options = enumOptions(
      field,
      schema.enum.map((option) => ({ value: option, label: humanize(option) })),
    );
    return (
      <Field label={field.label} hint={hint} error={error} optional={!field.required}>
        {(control) => (
          <Dropdown
            {...control}
            options={options}
            value={typeof value === 'string' ? value : ''}
            onChange={(next) => onChange(next || undefined)}
          />
        )}
      </Field>
    );
  }

  return (
    <Field label={field.label} hint={hint} error={error} optional={!field.required} className={field.id === 'query' ? styles.fieldWide : undefined}>
      {(control) => (
        <TextInput
          {...control}
          value={typeof value === 'string' ? value : ''}
          placeholder={PLACEHOLDERS[field.id]}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/**
 * GitHub's "Choose a trigger" menu: a submenu per kind of event, each sorted by name, with Schedule on its own below.
 * Triggers already added drop out, and so does a submenu once all of its triggers are.
 */
function triggerMenu(definitions: readonly TriggerDefinition[], added: Record<string, TriggerConfig>): ActionMenuEntry[] {
  const available = definitions.filter((definition) => !(definition.id in added));
  const inCategory = (category: string) =>
    available
      .filter((definition) => triggerCategory(definition.id) === category)
      .sort((a, b) => a.title.localeCompare(b.title));
  const item = (definition: TriggerDefinition) => ({
    id: definition.id,
    label: definition.title,
    icon: <TriggerGlyph id={definition.id} />,
  });
  const events: ActionMenuEntry[] = TRIGGER_CATEGORIES.filter((category) => category !== 'Schedule').flatMap(
    (category) => {
      const items = inCategory(category);
      return items.length > 0
        ? [{ type: 'submenu' as const, id: category, label: category, icon: <CategoryIcon category={category} />, items: items.map(item) }]
        : [];
    },
  );
  const schedules: ActionMenuEntry[] = inCategory('Schedule').map((definition) => ({ type: 'item' as const, ...item(definition) }));
  return events.length > 0 && schedules.length > 0 ? [...events, { type: 'divider', id: 'divider' }, ...schedules] : [...events, ...schedules];
}

/** What a run's GitHub tools may change when limited to the trigger, in GitHub's wording. */
function scopeTarget(triggerId: string): string {
  if (triggerId.startsWith('pull_request')) return 'this pull request';
  if (triggerId.startsWith('issue_comment')) return 'this issue or pull request';
  if (triggerId.startsWith('issue') || triggerId.startsWith('sub_issue')) return 'this issue';
  if (triggerId.startsWith('discussion')) return 'this discussion';
  return 'the item that started the run';
}

function TriggerBlock({
  definition,
  config,
  onChange,
  onRemove,
  errors,
  automations,
}: {
  definition: TriggerDefinition;
  config: TriggerConfig;
  onChange: (config: TriggerConfig) => void;
  onRemove: () => void;
  errors: Record<string, string>;
  automations: Automation[] | null;
}) {
  const headingId = useId();
  const fieldsId = useId();
  const setField = (fieldId: string, value: TriggerValue | undefined) => {
    if (value === undefined || isEmptyValue(value)) onChange(withoutKey(config, fieldId));
    else onChange({ ...config, [fieldId]: value });
  };
  const applicable = definition.fields.filter(
    (field) => !isPermissionField(field.id) && isFieldApplicable(definition.id, field.id, config),
  );
  // A schedule's fields are its whole configuration; other triggers keep optional filters under "More options".
  const isSchedule = definition.id === SCHEDULE_TRIGGER;
  const primary = isSchedule ? applicable : applicable.filter((field) => field.required);
  const optional = isSchedule ? [] : applicable.filter((field) => !field.required);
  const [expanded, setExpanded] = useState(() => optional.some((field) => !isEmptyValue(config[field.id])));
  const showOptional = expanded || optional.some((field) => errors[field.id]);
  const permissions = supportsTriggerPermissions(definition.id);
  const scopeOptions: DropdownOption[] = [
    { value: 'repository', label: 'Anything in this repository' },
    {
      value: 'default',
      label: `Only ${scopeTarget(definition.id)}`,
      description: 'Plus issues and pull requests the run creates, but not ones from earlier runs.',
    },
  ];

  const renderField = (field: TriggerField) => (
    <TriggerFieldControl
      key={field.id}
      triggerId={definition.id}
      field={field}
      config={config}
      error={errors[field.id]}
      automations={automations}
      onChange={(value) => setField(field.id, value)}
    />
  );

  return (
    <section className={styles.trigger} aria-labelledby={headingId}>
      <div className={styles.triggerHeader}>
        <TriggerIcon id={definition.id} />
        <div className={styles.triggerHeading}>
          <h3 id={headingId} className={styles.triggerTitle}>
            {definition.title}
          </h3>
          {definition.description ? <p className={styles.triggerDescription}>{definition.description}</p> : null}
        </div>
        <div className={styles.triggerActions}>
          {optional.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showOptional}
              aria-controls={fieldsId}
              onClick={() => setExpanded(!showOptional)}
            >
              More options
              {showOptional ? <ChevronUpIcon size={16} /> : <ChevronDownIcon size={16} />}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`Remove the ${definition.title} trigger`}
            icon={<TrashIcon size={16} />}
            onClick={onRemove}
          />
        </div>
      </div>
      {primary.length > 0 || permissions || (showOptional && optional.length > 0) ? (
        <div className={styles.triggerBody}>
          {primary.length > 0 ? <div className={styles.triggerFields}>{primary.map(renderField)}</div> : null}
          {permissions ? (
            <>
              <div className={styles.inlineControl}>
                <span aria-hidden="true">Configured tools can change</span>
                <Dropdown
                  variant="button"
                  aria-label="Configured tools can change"
                  options={scopeOptions}
                  value={config[WRITE_SCOPE_FIELD] === 'repository' ? 'repository' : 'default'}
                  onChange={(next) => setField(WRITE_SCOPE_FIELD, next === 'repository' ? 'repository' : undefined)}
                  menuWidth={304}
                />
              </div>
              <Checkbox
                checked={config[COPILOT_EVENTS_FIELD] === true}
                onChange={(on) => setField(COPILOT_EVENTS_FIELD, on ? true : undefined)}
                label="Include activity from Copilot in the cloud, including automations"
              />
            </>
          ) : null}
          {showOptional && optional.length > 0 ? (
            <div id={fieldsId} className={styles.triggerFields}>
              {optional.map(renderField)}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function UnavailableTriggerBlock({
  id,
  config,
  flagged,
  onRemove,
}: {
  id: string;
  config: TriggerConfig;
  flagged: boolean;
  onRemove: () => void;
}) {
  const entries = Object.entries(config);
  return (
    <section className={cx(styles.trigger, flagged && styles.triggerFlagged)} aria-label={humanize(id)}>
      <div className={styles.triggerHeader}>
        <span className={styles.triggerIcon} aria-hidden="true">
          <AlertIcon size={16} />
        </span>
        <div className={styles.triggerHeading}>
          <h3 className={styles.triggerTitle}>{humanize(id)}</h3>
          <p className={styles.triggerDescription}>GitHub doesn’t currently offer this trigger, so it can’t be edited here.</p>
        </div>
        <div className={styles.triggerActions}>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`Remove the ${humanize(id)} trigger`}
            icon={<TrashIcon size={16} />}
            onClick={onRemove}
          />
        </div>
      </div>
      {entries.length > 0 ? (
        <p className={cx(styles.rawConfig, styles.triggerBody)}>
          {entries.map(([key, value]) => `${key}: ${formatTriggerValue(key, value)}`).join(' · ')}
        </p>
      ) : null}
    </section>
  );
}

export function TriggerEditor({
  status,
  definitions,
  error,
  triggers,
  onChange,
  errors,
  unavailable,
  automations,
  onRetry,
}: {
  status: 'idle' | 'loading' | 'ready';
  definitions: TriggerDefinition[] | null;
  error?: string;
  triggers: Record<string, TriggerConfig>;
  onChange: (triggers: Record<string, TriggerConfig>) => void;
  errors: Record<string, Record<string, string>>;
  unavailable: string[];
  automations: Automation[] | null;
  onRetry: () => void;
}) {
  const headingId = useId();
  const ready = status === 'ready';
  const selectedIds = Object.keys(triggers);

  const add = (id: string) => {
    const definition = definitions?.find((candidate) => candidate.id === id);
    if (!definition || id in triggers) return;
    onChange({ ...triggers, [id]: initialTriggerConfig(definition) });
  };
  const remove = (id: string) => onChange(Object.fromEntries(Object.entries(triggers).filter(([key]) => key !== id)));

  return (
    <section id="automation-triggers" className={styles.section} aria-labelledby={headingId}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeading}>
          <h2 id={headingId} className={styles.sectionTitle}>
            Triggers
          </h2>
          <p className={styles.sectionDescription}>Select which events cause this automation to run.</p>
        </div>
        {ready && definitions ? (
          <ActionMenu
            label="Choose a trigger"
            icon={<PlusIcon size={16} />}
            entries={triggerMenu(definitions, triggers)}
            onSelect={add}
          />
        ) : null}
      </div>

      {!ready ? (
        <div className={styles.loadingRows} aria-busy="true" aria-label="Loading triggers">
          <Skeleton width="40%" />
          <Skeleton width="85%" />
          <Skeleton width="65%" />
        </div>
      ) : null}
      {ready && !definitions ? (
        <Callout
          tone="danger"
          title="Couldn’t load triggers"
          action={
            <Button size="sm" icon={<SyncIcon size={16} />} onClick={onRetry}>
              Try again
            </Button>
          }
        >
          {error}
        </Callout>
      ) : null}

      {ready && selectedIds.length === 0 ? (
        <div className={styles.emptyBox}>
          <p className={styles.emptyText}>No triggers yet</p>
          <p className={styles.emptyNote}>
            <InfoIcon size={16} aria-hidden="true" />
            Every automation can also be run manually from this console or through the API.
          </p>
        </div>
      ) : null}
      {ready && selectedIds.length > 0 ? (
        <div className={styles.triggerBox}>
        <ul className={styles.triggerList}>
          {selectedIds.map((id) => {
            const definition = definitions?.find((candidate) => candidate.id === id);
            const config = triggers[id] ?? {};
            return (
              <li key={id}>
                {definition ? (
                  <TriggerBlock
                    definition={definition}
                    config={config}
                    errors={errors[id] ?? {}}
                    automations={automations}
                    onChange={(next) => onChange({ ...triggers, [id]: next })}
                    onRemove={() => remove(id)}
                  />
                ) : (
                  <UnavailableTriggerBlock
                    id={id}
                    config={config}
                    flagged={unavailable.includes(id)}
                    onRemove={() => remove(id)}
                  />
                )}
              </li>
            );
          })}
        </ul>
          <p className={styles.triggerNote}>
            <InfoIcon size={16} aria-hidden="true" />
            Every automation can also be run manually from this console or through the API.
          </p>
        </div>
      ) : null}
    </section>
  );
}
