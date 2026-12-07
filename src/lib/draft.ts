import type {
  Automation,
  AutomationPayload,
  AutomationType,
  TriggerConfig,
  TriggerDefinition,
  TriggerValue,
} from '../api/types';
import { AUTO_MODEL_NAME, findModel, type ModelOption, reasoningLabel } from './models';
import {
  cleanTriggers,
  COPILOT_EVENTS_FIELD,
  formatTriggerValue,
  humanize,
  REPO_LOCAL_FIELD,
  validateTriggerConfig,
  WRITE_SCOPE_FIELD,
} from './triggers';

export type ActorRequirement = 'default' | 'required' | 'not-required';

/** Form state for an automation. Empty `model` means Auto; empty `reasoningEffort` means the model default. */
export interface AutomationDraft {
  name: string;
  enabled: boolean;
  type: AutomationType;
  triggers: Record<string, TriggerConfig>;
  prompt: string;
  model: string;
  reasoningEffort: string;
  tools: string[];
  actorRequirement: ActorRequirement;
  continuousHistory: boolean;
}

export function createEmptyDraft(): AutomationDraft {
  return {
    name: '',
    enabled: true,
    type: 'shared',
    triggers: {},
    prompt: '',
    model: '',
    reasoningEffort: '',
    tools: [],
    actorRequirement: 'default',
    continuousHistory: false,
  };
}

function cloneTriggers(triggers: Record<string, TriggerConfig>): Record<string, TriggerConfig> {
  return Object.fromEntries(
    Object.entries(triggers).map(([id, config]) => [
      id,
      Object.fromEntries(Object.entries(config ?? {}).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value])),
    ]),
  );
}

export function draftFromAutomation(automation: Automation): AutomationDraft {
  const actor = automation.require_actor_write_permission;
  return {
    name: automation.name,
    enabled: automation.enabled ?? true,
    type: automation.type ?? 'personal',
    triggers: cloneTriggers(automation.triggers ?? {}),
    prompt: automation.prompt ?? '',
    model: automation.model ?? '',
    reasoningEffort: automation.reasoning_effort ?? '',
    tools: [...(automation.tools ?? [])],
    actorRequirement: actor === undefined ? 'default' : actor ? 'required' : 'not-required',
    continuousHistory: automation.continuous_history ?? false,
  };
}

export function buildCreatePayload(draft: AutomationDraft): AutomationPayload {
  const payload: AutomationPayload = {
    name: draft.name.trim(),
    prompt: draft.prompt,
    enabled: draft.enabled,
    type: draft.type,
  };
  const triggers = cleanTriggers(draft.triggers);
  if (Object.keys(triggers).length > 0) payload.triggers = triggers;
  if (draft.model) {
    payload.model = draft.model;
    if (draft.reasoningEffort) payload.reasoning_effort = draft.reasoningEffort;
  }
  if (draft.tools.length > 0) payload.tools = [...draft.tools];
  if (draft.actorRequirement !== 'default') {
    payload.require_actor_write_permission = draft.actorRequirement === 'required';
  }
  if (draft.continuousHistory) payload.continuous_history = true;
  return payload;
}

export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

function valuesEqual(a: TriggerValue | undefined, b: TriggerValue | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return sameSet(a, b);
  return a === b;
}

function configsEqual(a: TriggerConfig, b: TriggerConfig): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => valuesEqual(a[key], b[key]));
}

function triggersEqual(a: Record<string, TriggerConfig>, b: Record<string, TriggerConfig>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => key in b && configsEqual(a[key] ?? {}, b[key] ?? {}));
}

/** PATCH semantics: send only changed fields. Triggers and tools are replaced as a whole. */
export function buildUpdatePayload(original: AutomationDraft, next: AutomationDraft): AutomationPayload {
  const payload: AutomationPayload = {};
  const name = next.name.trim();
  if (name !== original.name) payload.name = name;
  if (next.prompt !== original.prompt) payload.prompt = next.prompt;
  if (next.enabled !== original.enabled) payload.enabled = next.enabled;
  const triggers = cleanTriggers(next.triggers);
  if (!triggersEqual(cleanTriggers(original.triggers), triggers)) payload.triggers = triggers;
  if (next.model !== original.model) payload.model = next.model;
  const effort = next.model ? next.reasoningEffort : '';
  if (effort !== original.reasoningEffort) payload.reasoning_effort = effort;
  if (!sameSet(next.tools, original.tools)) payload.tools = [...next.tools];
  if (next.actorRequirement !== original.actorRequirement && next.actorRequirement !== 'default') {
    payload.require_actor_write_permission = next.actorRequirement === 'required';
  }
  if (next.continuousHistory !== original.continuousHistory) payload.continuous_history = next.continuousHistory;
  return payload;
}

/**
 * The fields whose stored values differ between two versions of an automation, by the names an update request uses.
 * Values are compared as stored, not as an edit would send them, so even an actor requirement that went back to its
 * default counts.
 */
export function differingFields(before: AutomationDraft, after: AutomationDraft): (keyof AutomationPayload)[] {
  const fields: (keyof AutomationPayload)[] = [];
  if (before.name !== after.name) fields.push('name');
  if (before.prompt !== after.prompt) fields.push('prompt');
  if (before.enabled !== after.enabled) fields.push('enabled');
  if (!triggersEqual(before.triggers, after.triggers)) fields.push('triggers');
  if (before.model !== after.model) fields.push('model');
  if (before.reasoningEffort !== after.reasoningEffort) fields.push('reasoning_effort');
  if (!sameSet(before.tools, after.tools)) fields.push('tools');
  if (before.actorRequirement !== after.actorRequirement) fields.push('require_actor_write_permission');
  if (before.continuousHistory !== after.continuousHistory) fields.push('continuous_history');
  return fields;
}

// GitHub doesn't return continuous history, and reads an actor requirement that was never set as not required.
function asStored(draft: AutomationDraft): AutomationDraft {
  return {
    ...draft,
    continuousHistory: false,
    actorRequirement: draft.actorRequirement === 'default' ? 'not-required' : draft.actorRequirement,
  };
}

/** `differingFields` for versions GitHub stored, such as two revisions. */
export function storedDifferences(before: AutomationDraft, after: AutomationDraft): (keyof AutomationPayload)[] {
  return differingFields(asStored(before), asStored(after));
}

/**
 * Whether an automation GitHub stored holds the values `expected` has in `fields`. Triggers count by which ones are
 * used, since GitHub can store a trigger's settings differently from how they were sent or returned.
 */
export function holdsValues(
  stored: AutomationDraft,
  expected: AutomationDraft,
  fields: readonly (keyof AutomationPayload)[],
): boolean {
  const differing = new Set<keyof AutomationPayload>(storedDifferences(stored, expected));
  differing.delete('triggers');
  if (fields.some((field) => differing.has(field))) return false;
  return !fields.includes('triggers') || sameSet(Object.keys(stored.triggers), Object.keys(expected.triggers));
}

const TRIGGER_SETTING_LABELS: Record<string, string> = {
  [WRITE_SCOPE_FIELD]: 'Configured tools can change',
  [COPILOT_EVENTS_FIELD]: 'Include Copilot activity',
};

function triggerSettingValue(fieldId: string, value: TriggerValue | undefined): string {
  if (value === undefined) {
    if (fieldId === WRITE_SCOPE_FIELD) return `${formatTriggerValue(fieldId, 'trigger')} (default)`;
    if (fieldId === COPILOT_EVENTS_FIELD) return 'No (default)';
    return 'Not set';
  }
  return formatTriggerValue(fieldId, value);
}

/**
 * Each trigger added, removed, or changed, setting by setting, so a change to what a trigger's runs may write is
 * spelled out rather than summed up as "settings updated".
 */
function describeTriggerChanges(
  original: AutomationDraft,
  next: AutomationDraft,
  triggerTitle: (id: string) => string,
): ChangeRow[] {
  const before = cleanTriggers(original.triggers);
  const after = cleanTriggers(next.triggers);
  const rows: ChangeRow[] = [];
  const setting = (title: string, fieldId: string, from: TriggerValue | undefined, to: TriggerValue | undefined) =>
    rows.push({
      field: `${title}: ${TRIGGER_SETTING_LABELS[fieldId] ?? humanize(fieldId)}`,
      before: triggerSettingValue(fieldId, from),
      after: triggerSettingValue(fieldId, to),
    });
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const title = triggerTitle(id);
    const was = before[id];
    const now = after[id];
    if (!was || !now) {
      rows.push({ field: `Trigger: ${title}`, before: was ? 'Used' : 'Not used', after: was ? 'Removed' : 'Added' });
      // A new trigger's permissions are worth seeing even when nothing else about it is.
      if (now) {
        for (const fieldId of [WRITE_SCOPE_FIELD, COPILOT_EVENTS_FIELD]) {
          if (now[fieldId] !== undefined) setting(title, fieldId, undefined, now[fieldId]);
        }
      }
      continue;
    }
    for (const fieldId of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (!valuesEqual(was[fieldId], now[fieldId])) setting(title, fieldId, was[fieldId], now[fieldId]);
    }
  }
  return rows;
}

/** Upstream automation IDs used by `automation_completed`-style triggers. They only exist in one repository. */
export function referencedAutomationIds(draft: AutomationDraft): string[] {
  const ids = new Set<string>();
  for (const config of Object.values(draft.triggers)) {
    const value = config[REPO_LOCAL_FIELD];
    if (Array.isArray(value)) value.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** The limits GitHub's own automation form enforces. */
export const NAME_LIMIT = 70;
export const PROMPT_LIMIT = 10_000;

export interface DraftValidation {
  name?: string;
  prompt?: string;
  model?: string;
  reasoning?: string;
  triggers: Record<string, Record<string, string>>;
  unavailableTriggers: string[];
  count: number;
}

export function validateDraft(
  draft: AutomationDraft,
  context: {
    triggerDefinitions: readonly TriggerDefinition[] | null;
    models: readonly ModelOption[];
    /** Models the organization's policy disables, which this draft may not choose. */
    disabledModels?: readonly ModelOption[];
    requireKnownTriggers: boolean;
  },
): DraftValidation {
  const result: DraftValidation = { triggers: {}, unavailableTriggers: [], count: 0 };
  const name = draft.name.trim();
  if (!name) result.name = 'Enter a name.';
  else if (name.length > NAME_LIMIT) result.name = `Name is too long (maximum is ${NAME_LIMIT} characters).`;
  if (!draft.prompt.trim()) result.prompt = 'Write the instructions Copilot should follow.';
  else if (draft.prompt.length > PROMPT_LIMIT) {
    result.prompt = `Prompt must be ${PROMPT_LIMIT.toLocaleString('en-US')} characters or fewer.`;
  }

  for (const [id, config] of Object.entries(draft.triggers)) {
    const definition = context.triggerDefinitions?.find((trigger) => trigger.id === id);
    if (!definition) {
      if (context.requireKnownTriggers) result.unavailableTriggers.push(id);
      continue;
    }
    const errors = validateTriggerConfig(definition, config);
    if (Object.keys(errors).length > 0) result.triggers[id] = errors;
  }

  const disabledModel = context.disabledModels?.find((model) => model.id === draft.model);
  if (disabledModel) result.model = `${disabledModel.name} is disabled by your organization’s model policy. Choose another model.`;

  if (draft.reasoningEffort) {
    const model = draft.model ? findModel(context.models, draft.model) : undefined;
    if (!draft.model) result.reasoning = 'Choose a model before setting reasoning effort.';
    else if (model && !model.reasoning.includes(draft.reasoningEffort as never)) {
      result.reasoning = `${model.name} doesn’t support ${reasoningLabel(draft.reasoningEffort)} reasoning.`;
    }
  }

  result.count =
    Number(Boolean(result.name)) +
    Number(Boolean(result.prompt)) +
    Number(Boolean(result.model)) +
    Number(Boolean(result.reasoning)) +
    result.unavailableTriggers.length +
    Object.values(result.triggers).reduce((total, errors) => total + Object.keys(errors).length, 0);
  return result;
}

export function actorRequirementLabel(value: ActorRequirement): string {
  if (value === 'required') return 'Only people with write access';
  if (value === 'not-required') return 'Anyone the repository policy allows, including read access';
  return 'Organization or repository default';
}

export function modelLabel(id: string, options: readonly ModelOption[]): string {
  if (!id || id === 'auto') return AUTO_MODEL_NAME;
  return findModel(options, id)?.name ?? id;
}

export function effortLabel(draft: Pick<AutomationDraft, 'model' | 'reasoningEffort'>): string {
  if (!draft.model) return `Chosen by ${AUTO_MODEL_NAME}`;
  return draft.reasoningEffort ? reasoningLabel(draft.reasoningEffort) : 'Model default';
}

export interface ChangeRow {
  field: string;
  before: string;
  after: string;
}

/** Human-readable before/after rows for the fields an update would send. */
export function describeChanges(
  original: AutomationDraft,
  next: AutomationDraft,
  context: { triggerTitle: (id: string) => string; models: readonly ModelOption[] },
): ChangeRow[] {
  const payload = buildUpdatePayload(original, next);
  const rows: ChangeRow[] = [];
  if (payload.name !== undefined) rows.push({ field: 'Name', before: original.name, after: payload.name });
  if (payload.enabled !== undefined) {
    rows.push({ field: 'Status', before: original.enabled ? 'Enabled' : 'Disabled', after: next.enabled ? 'Enabled' : 'Disabled' });
  }
  if (payload.triggers !== undefined) rows.push(...describeTriggerChanges(original, next, context.triggerTitle));
  if (payload.prompt !== undefined) {
    rows.push({
      field: 'Prompt',
      before: `${original.prompt.length.toLocaleString()} characters`,
      after: `${next.prompt.length.toLocaleString()} characters`,
    });
  }
  if (payload.model !== undefined) {
    rows.push({ field: 'Model', before: modelLabel(original.model, context.models), after: modelLabel(next.model, context.models) });
  }
  if (payload.reasoning_effort !== undefined) {
    rows.push({ field: 'Reasoning effort', before: effortLabel(original), after: effortLabel(next) });
  }
  if (payload.tools !== undefined) {
    const added = next.tools.filter((tool) => !original.tools.includes(tool));
    const removed = original.tools.filter((tool) => !next.tools.includes(tool));
    const parts = [added.length ? `+${added.length} added` : '', removed.length ? `−${removed.length} removed` : ''];
    rows.push({
      field: 'Tools',
      before: `${original.tools.length} selected`,
      after: `${next.tools.length} selected (${parts.filter(Boolean).join(', ')})`,
    });
  }
  if (payload.require_actor_write_permission !== undefined) {
    rows.push({
      field: 'Who can trigger runs',
      before: actorRequirementLabel(original.actorRequirement),
      after: actorRequirementLabel(next.actorRequirement),
    });
  }
  if (payload.continuous_history !== undefined) {
    rows.push({
      field: 'Continuous history',
      before: original.continuousHistory ? 'On' : 'Off',
      after: next.continuousHistory ? 'On' : 'Off',
    });
  }
  return rows;
}
