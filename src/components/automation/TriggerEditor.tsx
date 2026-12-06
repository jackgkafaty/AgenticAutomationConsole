import { AlertIcon, InfoIcon, PlusIcon, SyncIcon, TrashIcon } from '@primer/octicons-react';
import { useId } from 'react';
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
  supportsTriggerPermissions,
  TRIGGER_CATEGORIES,
  triggerCategory,
  WRITE_SCOPE_FIELD,
} from '../../lib/triggers';
import { Button } from '../ui/Button';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';
import { Callout, Skeleton } from '../ui/Feedback';
import { Checkbox, ChipInput, Field, Fieldset, TextInput } from '../ui/Form';
import styles from './AutomationForm.module.scss';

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

const WRITE_SCOPE_OPTIONS: DropdownOption[] = [
  { value: 'default', label: 'Only the item that started the run' },
  { value: 'repository', label: 'Anything in this repository' },
];

const COPILOT_EVENT_OPTIONS: DropdownOption[] = [
  { value: 'exclude', label: 'Ignore events Copilot creates' },
  { value: 'include', label: 'Also run on events Copilot creates' },
];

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
  const setField = (fieldId: string, value: TriggerValue | undefined) => {
    if (value === undefined || isEmptyValue(value)) onChange(withoutKey(config, fieldId));
    else onChange({ ...config, [fieldId]: value });
  };
  const fields = definition.fields.filter(
    (field) => !isPermissionField(field.id) && isFieldApplicable(definition.id, field.id, config),
  );
  const writeScope = definition.fields.find((field) => field.id === WRITE_SCOPE_FIELD);
  const copilotEvents = definition.fields.find((field) => field.id === COPILOT_EVENTS_FIELD);

  return (
    <section className={styles.trigger} aria-labelledby={headingId}>
      <header className={styles.triggerHeader}>
        <div>
          <h3 id={headingId} className={styles.triggerTitle}>
            {definition.title}
          </h3>
          {definition.description ? <p className={styles.triggerDescription}>{definition.description}</p> : null}
        </div>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={`Remove the ${definition.title} trigger`}
          icon={<TrashIcon size={16} />}
          onClick={onRemove}
        />
      </header>
      {fields.length > 0 ? (
        <div className={styles.triggerFields}>
          {fields.map((field) => (
            <TriggerFieldControl
              key={field.id}
              triggerId={definition.id}
              field={field}
              config={config}
              error={errors[field.id]}
              automations={automations}
              onChange={(value) => setField(field.id, value)}
            />
          ))}
        </div>
      ) : (
        <p className={styles.muted}>This trigger has no filters. It runs for every matching event.</p>
      )}
      {supportsTriggerPermissions(definition.id) ? (
        <div className={styles.triggerPermissions}>
          <p className={styles.permissionsHeading}>Run permissions</p>
          <Field
            label={writeScope?.label ?? 'Tools can change'}
            hint="Applies to GitHub tools. Organization or repository policy may limit runs to the triggering item."
          >
            {(control) => (
              <Dropdown
                {...control}
                options={WRITE_SCOPE_OPTIONS}
                value={config[WRITE_SCOPE_FIELD] === 'repository' ? 'repository' : 'default'}
                onChange={(next) => setField(WRITE_SCOPE_FIELD, next === 'repository' ? 'repository' : undefined)}
              />
            )}
          </Field>
          <Field
            label={copilotEvents?.label ?? 'Copilot activity'}
            hint="Events from Copilot include other automations and Copilot sessions."
          >
            {(control) => (
              <Dropdown
                {...control}
                options={COPILOT_EVENT_OPTIONS}
                value={config[COPILOT_EVENTS_FIELD] === true ? 'include' : 'exclude'}
                onChange={(next) => setField(COPILOT_EVENTS_FIELD, next === 'include' ? true : undefined)}
              />
            )}
          </Field>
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
      <header className={styles.triggerHeader}>
        <div>
          <h3 className={styles.triggerTitle}>{humanize(id)}</h3>
          <p className={styles.triggerDescription}>
            <AlertIcon size={14} aria-hidden="true" /> GitHub doesn’t currently offer this trigger, so it can’t be
            edited here.
          </p>
        </div>
        <Button variant="ghost" size="sm" iconOnly aria-label={`Remove the ${humanize(id)} trigger`} icon={<TrashIcon size={16} />} onClick={onRemove} />
      </header>
      {entries.length > 0 ? (
        <p className={styles.rawConfig}>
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
  const triggerOptions: DropdownOption[] = TRIGGER_CATEGORIES.flatMap((category) =>
    (definitions ?? [])
      .filter((definition) => triggerCategory(definition.id) === category)
      .map((definition) => ({
        value: definition.id,
        label: definition.title,
        group: category,
        disabled: definition.id in triggers,
        hint: definition.id in triggers ? 'Added' : undefined,
      })),
  );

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
          <Dropdown
            variant="button"
            icon={<PlusIcon size={16} />}
            aria-label="Choose a trigger"
            options={triggerOptions}
            value=""
            placeholder="Choose a trigger"
            searchLabel="Find a trigger"
            menuWidth={320}
            align="end"
            onChange={add}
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
      ) : null}
    </section>
  );
}
