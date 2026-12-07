import type { TriggerChoice } from '../api/copilot';
import type { TriggerConfig, TriggerDefinition, TriggerField, TriggerValue } from '../api/types';

export const SCHEDULE_TRIGGER = 'interval';
/** Per-trigger permission settings documented for every event trigger. */
export const WRITE_SCOPE_FIELD = 'write_scope';
export const COPILOT_EVENTS_FIELD = 'allow_copilot_triggers';
const PERMISSION_FIELDS = new Set([WRITE_SCOPE_FIELD, COPILOT_EVENTS_FIELD]);
/** Fields whose values only exist in one repository, such as upstream automation IDs. */
export const REPO_LOCAL_FIELD = 'automation_ids';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The submenus of GitHub's "Choose a trigger" menu, in its order. Schedule sits on its own below them. */
export const TRIGGER_CATEGORIES = [
  'Issues',
  'Pull requests',
  'Discussions',
  'Security',
  'Automations',
  'Other',
  'Schedule',
] as const;

export type TriggerCategory = (typeof TRIGGER_CATEGORIES)[number];

export function triggerCategory(id: string): TriggerCategory {
  if (id === SCHEDULE_TRIGGER) return 'Schedule';
  // GitHub lists "Workflow failed" with the pull request events.
  if (id.startsWith('pull_request') || id === 'workflow_run') return 'Pull requests';
  if (id.startsWith('issue') || id.startsWith('sub_issue')) return 'Issues';
  if (id.startsWith('discussion')) return 'Discussions';
  if (id.endsWith('_alert')) return 'Security';
  if (id.startsWith('automation_')) return 'Automations';
  return 'Other';
}

export function isPermissionField(fieldId: string): boolean {
  return PERMISSION_FIELDS.has(fieldId);
}

/** Scheduled runs always act on the whole repository and aren't started by events. */
export function supportsTriggerPermissions(triggerId: string): boolean {
  return triggerId !== SCHEDULE_TRIGGER;
}

/**
 * The automation's event triggers as Improve prompt reads them: each with its title and what its runs can change. A
 * trigger without an explicit repository-wide scope is limited to the item that started the run, GitHub's default.
 */
export function writeScopeChoices(
  triggers: Record<string, TriggerConfig>,
  definitions: readonly TriggerDefinition[] | null,
): TriggerChoice[] {
  return Object.entries(triggers)
    .filter(([id]) => supportsTriggerPermissions(id))
    .map(([id, config]) => ({
      id,
      title: definitions?.find((definition) => definition.id === id)?.title ?? id,
      writeScope: config[WRITE_SCOPE_FIELD] === 'repository' ? 'repository' : 'trigger',
    }));
}

/** The triggers, with the given event triggers' runs allowed to change anything in the repository. */
export function withRepositoryWrites(triggers: Record<string, TriggerConfig>, ids: readonly string[]): Record<string, TriggerConfig> {
  const next = { ...triggers };
  for (const id of ids) {
    const config = next[id];
    if (config && supportsTriggerPermissions(id)) next[id] = { ...config, [WRITE_SCOPE_FIELD]: 'repository' };
  }
  return next;
}

export function isEmptyValue(value: TriggerValue | undefined): boolean {
  return value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

/** Schedule anchors depend on cadence: minutes must be omitted whenever the cadence includes hourly runs. */
export function isFieldApplicable(triggerId: string, fieldId: string, config: TriggerConfig): boolean {
  if (triggerId !== SCHEDULE_TRIGGER) return true;
  const cadence = Array.isArray(config.cadence) ? config.cadence : [];
  const anchored = cadence.includes('daily') || cadence.includes('weekly');
  if (fieldId === 'hour_utc') return anchored;
  if (fieldId === 'day_of_week') return cadence.includes('weekly');
  if (fieldId === 'minute_utc') return anchored && !cadence.includes('hourly');
  return true;
}

export function cleanTriggerConfig(triggerId: string, config: TriggerConfig): TriggerConfig {
  const result: TriggerConfig = {};
  for (const [key, value] of Object.entries(config)) {
    if (isEmptyValue(value) || !isFieldApplicable(triggerId, key, config)) continue;
    result[key] = Array.isArray(value) ? [...value] : value;
  }
  return result;
}

export function cleanTriggers(triggers: Record<string, TriggerConfig>): Record<string, TriggerConfig> {
  return Object.fromEntries(Object.entries(triggers).map(([id, config]) => [id, cleanTriggerConfig(id, config)]));
}

/** Preselects required options that have exactly one allowed value, such as workflow conclusion `failure`. */
export function initialTriggerConfig(definition: TriggerDefinition): TriggerConfig {
  const config: TriggerConfig = {};
  for (const field of definition.fields) {
    if (!field.required) continue;
    const schema = field.schema;
    if (schema.type === 'array' && schema.items.enum?.length === 1) config[field.id] = [schema.items.enum[0] ?? ''];
    if (schema.type === 'string' && schema.enum?.length === 1) config[field.id] = schema.enum[0] ?? '';
  }
  return config;
}

function validateField(field: TriggerField, value: TriggerValue): string | undefined {
  const schema = field.schema;
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return 'Enter text.';
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return `Use at least ${schema.minLength} characters.`;
      }
      if (schema.enum && !schema.enum.includes(value)) return 'Choose one of the listed options.';
      return undefined;
    case 'array': {
      if (!Array.isArray(value)) return 'Add at least one value.';
      if (schema.minItems !== undefined && value.length < schema.minItems) return `Add at least ${schema.minItems}.`;
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return `Use at most ${schema.maxItems}.`;
      const allowed = schema.items.enum;
      if (allowed && value.some((entry) => !allowed.includes(entry))) return 'Choose only the listed options.';
      const minLength = schema.items.minLength;
      if (minLength !== undefined && value.some((entry) => entry.length < minLength)) return 'Values can’t be empty.';
      if (schema.uniqueItems && new Set(value).size !== value.length) return 'Remove duplicate values.';
      return undefined;
    }
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return 'Enter a whole number.';
      if (schema.minimum !== undefined && value < schema.minimum) return `Use ${schema.minimum} or more.`;
      if (schema.maximum !== undefined && value > schema.maximum) return `Use ${schema.maximum} or less.`;
      if (schema.enum && !schema.enum.includes(value)) return 'Choose one of the listed options.';
      return undefined;
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'Choose yes or no.';
  }
}

/** Validates a trigger against the field schema GitHub returned for the repository. */
export function validateTriggerConfig(definition: TriggerDefinition, config: TriggerConfig): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of definition.fields) {
    if (!isFieldApplicable(definition.id, field.id, config)) continue;
    const value = config[field.id];
    if (value === undefined || isEmptyValue(value)) {
      if (field.required) errors[field.id] = `${field.label} is required.`;
      continue;
    }
    const error = validateField(field, value);
    if (error) errors[field.id] = error;
  }
  return errors;
}

export function humanize(value: string): string {
  const spaced = value.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function formatOption(fieldId: string, value: string | number): string {
  if (typeof value === 'number') {
    if (fieldId === 'day_of_week') return DAYS[value] ?? String(value);
    if (fieldId === 'hour_utc') return `${String(value).padStart(2, '0')}:00 UTC`;
    if (fieldId === 'minute_utc') return `:${String(value).padStart(2, '0')}`;
    return String(value);
  }
  return humanize(value);
}

export function formatTriggerValue(fieldId: string, value: TriggerValue): string {
  if (Array.isArray(value)) return value.map((entry) => formatOption(fieldId, entry)).join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (fieldId === WRITE_SCOPE_FIELD) return value === 'repository' ? 'Anything in this repository' : 'Triggering item only';
  return formatOption(fieldId, value);
}
