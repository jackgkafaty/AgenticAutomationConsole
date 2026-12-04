import { AlertIcon, PlusIcon, XIcon } from '@primer/octicons-react';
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
import { Callout, Skeleton } from '../ui/Feedback';
import { Checkbox, ChipInput, Field, Fieldset, Select, TextInput } from '../ui/Form';
import styles from './AutomationForm.module.scss';

const PLACEHOLDERS: Record<string, string> = {
  query: 'is:open label:bug',
  labels: 'bug',
  paths: 'src/**',
  workflows: 'CI',
  body_substring: '/triage',
  assignees: 'octocat',
  categories: 'Q&A',
  automation_ids: 'Automation ID',
};

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

function withoutKey(config: TriggerConfig, key: string): TriggerConfig {
  return Object.fromEntries(Object.entries(config).filter(([entry]) => entry !== key));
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
            <Select
              {...control}
              value={typeof value === 'number' ? String(value) : ''}
              onChange={(event) => onChange(event.target.value === '' ? undefined : Number(event.target.value))}
            >
              <option value="">{field.required ? 'Choose…' : 'GitHub default'}</option>
              {options.map((option) => (
                <option key={option} value={option}>
                  {formatOption(field.id, option)}
                </option>
              ))}
            </Select>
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
    return (
      <Field label={field.label} hint={hint} error={error} optional={!field.required}>
        {(control) => (
          <Select {...control} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value || undefined)}>
            <option value="">{field.required ? 'Choose…' : 'GitHub default'}</option>
            {schema.enum?.map((option) => (
              <option key={option} value={option}>
                {humanize(option)}
              </option>
            ))}
          </Select>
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
          icon={<XIcon size={16} />}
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
              <Select
                {...control}
                value={config[WRITE_SCOPE_FIELD] === 'repository' ? 'repository' : 'default'}
                onChange={(event) =>
                  setField(WRITE_SCOPE_FIELD, event.target.value === 'repository' ? 'repository' : undefined)
                }
              >
                <option value="default">Only the item that started the run</option>
                <option value="repository">Anything in this repository</option>
              </Select>
            )}
          </Field>
          <Field
            label={copilotEvents?.label ?? 'Copilot activity'}
            hint="Events from Copilot include other automations and Copilot sessions."
          >
            {(control) => (
              <Select
                {...control}
                value={config[COPILOT_EVENTS_FIELD] === true ? 'include' : 'exclude'}
                onChange={(event) => setField(COPILOT_EVENTS_FIELD, event.target.value === 'include' ? true : undefined)}
              >
                <option value="exclude">Ignore events Copilot creates</option>
                <option value="include">Also run on events Copilot creates</option>
              </Select>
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
  repoName,
  flagged,
  onRemove,
}: {
  id: string;
  config: TriggerConfig;
  repoName: string;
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
            <AlertIcon size={14} aria-hidden="true" /> GitHub doesn’t list this trigger for {repoName}. It can’t be
            edited here.
          </p>
        </div>
        <Button variant="ghost" size="sm" iconOnly aria-label={`Remove the ${humanize(id)} trigger`} icon={<XIcon size={16} />} onClick={onRemove} />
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
  repoName,
  triggers,
  onChange,
  errors,
  unavailable,
  automations,
}: {
  status: 'idle' | 'loading' | 'ready';
  definitions: TriggerDefinition[] | null;
  error?: string;
  repoName: string;
  triggers: Record<string, TriggerConfig>;
  onChange: (triggers: Record<string, TriggerConfig>) => void;
  errors: Record<string, Record<string, string>>;
  unavailable: string[];
  automations: Automation[] | null;
}) {
  if (status !== 'ready') {
    return (
      <div className={styles.loadingRows} aria-busy="true" aria-label="Loading triggers">
        <Skeleton width="40%" />
        <Skeleton width="85%" />
        <Skeleton width="65%" />
      </div>
    );
  }

  const selectedIds = Object.keys(triggers);
  const grouped = TRIGGER_CATEGORIES.map(
    (category) => [category, (definitions ?? []).filter((definition) => triggerCategory(definition.id) === category)] as const,
  ).filter(([, items]) => items.length > 0);

  const add = (id: string) => {
    const definition = definitions?.find((candidate) => candidate.id === id);
    if (!definition || id in triggers) return;
    onChange({ ...triggers, [id]: initialTriggerConfig(definition) });
  };
  const remove = (id: string) => onChange(Object.fromEntries(Object.entries(triggers).filter(([key]) => key !== id)));

  return (
    <div className={styles.triggers}>
      {definitions ? (
        <Field
          label="Add a trigger"
          hint={`GitHub lists ${definitions.length} triggers for ${repoName}. Add one or more.`}
          className={styles.addTrigger}
        >
          {(control) => (
            <Select {...control} value="" onChange={(event) => add(event.target.value)}>
              <option value="">Choose a trigger…</option>
              {grouped.map(([category, items]) => (
                <optgroup key={category} label={category}>
                  {items.map((definition) => (
                    <option key={definition.id} value={definition.id} disabled={definition.id in triggers}>
                      {definition.title}
                      {definition.id in triggers ? ' (added)' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          )}
        </Field>
      ) : (
        <Callout tone="danger" title={`Couldn’t load triggers for ${repoName}`}>
          {error} Choose another repository to load options from.
        </Callout>
      )}

      {selectedIds.length === 0 ? (
        <p className={styles.triggersEmpty}>
          No triggers yet. Without one, the automation only runs when someone starts it manually or through the API.
        </p>
      ) : (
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
                    repoName={repoName}
                    flagged={unavailable.includes(id)}
                    onRemove={() => remove(id)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
