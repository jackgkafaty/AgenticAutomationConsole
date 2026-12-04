import type {
  Automation,
  AutomationPayload,
  AutomationType,
  TriggerConfig,
  TriggerDefinition,
  TriggerValue,
} from '../api/types';
import { findModel, type ModelOption, reasoningLabel } from './models';
import { cleanTriggers, REPO_LOCAL_FIELD, validateTriggerConfig } from './triggers';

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
 * True when an existing automation already has every setting this draft would create. GitHub may add default
 * fields to triggers, so only requested trigger fields are compared. Without the prompt, a match can't be proven.
 */
export function automationMatchesDraft(existing: Automation, draft: AutomationDraft): boolean {
  if (existing.name !== draft.name.trim()) return false;
  if ((existing.type ?? 'personal') !== draft.type) return false;
  if ((existing.enabled ?? true) !== draft.enabled) return false;
  if (existing.prompt === undefined || existing.prompt !== draft.prompt) return false;
  if ((existing.model ?? '') !== draft.model) return false;
  if (draft.model && (existing.reasoning_effort ?? '') !== draft.reasoningEffort) return false;
  if (!sameSet(existing.tools ?? [], draft.tools)) return false;
  if (
    draft.actorRequirement !== 'default' &&
    existing.require_actor_write_permission !== (draft.actorRequirement === 'required')
  ) {
    return false;
  }
  if ((existing.continuous_history ?? false) !== draft.continuousHistory) return false;

  const wanted = cleanTriggers(draft.triggers);
  const actual = existing.triggers ?? {};
  const ids = Object.keys(wanted);
  if (ids.length !== Object.keys(actual).length) return false;
  return ids.every((id) => {
    const config = actual[id];
    return (
      config !== undefined &&
      Object.entries(wanted[id] ?? {}).every(([field, value]) => valuesEqual(config[field], value))
    );
  });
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

export interface DraftValidation {
  name?: string;
  prompt?: string;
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
    requireKnownTriggers: boolean;
  },
): DraftValidation {
  const result: DraftValidation = { triggers: {}, unavailableTriggers: [], count: 0 };
  if (!draft.name.trim()) result.name = 'Enter a name.';
  if (!draft.prompt.trim()) result.prompt = 'Write the instructions Copilot should follow.';

  for (const [id, config] of Object.entries(draft.triggers)) {
    const definition = context.triggerDefinitions?.find((trigger) => trigger.id === id);
    if (!definition) {
      if (context.requireKnownTriggers) result.unavailableTriggers.push(id);
      continue;
    }
    const errors = validateTriggerConfig(definition, config);
    if (Object.keys(errors).length > 0) result.triggers[id] = errors;
  }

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
  if (!id) return 'Auto';
  return findModel(options, id)?.name ?? id;
}

export function effortLabel(draft: Pick<AutomationDraft, 'model' | 'reasoningEffort'>): string {
  if (!draft.model) return 'Chosen by Auto';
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
  const triggerList = (draft: AutomationDraft) => {
    const ids = Object.keys(cleanTriggers(draft.triggers));
    return ids.length > 0 ? ids.map(context.triggerTitle).join(', ') : 'None';
  };
  if (payload.name !== undefined) rows.push({ field: 'Name', before: original.name, after: payload.name });
  if (payload.enabled !== undefined) {
    rows.push({ field: 'Status', before: original.enabled ? 'Enabled' : 'Disabled', after: next.enabled ? 'Enabled' : 'Disabled' });
  }
  if (payload.triggers !== undefined) {
    rows.push({ field: 'Triggers', before: triggerList(original), after: `${triggerList(next)} (settings updated)` });
  }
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
