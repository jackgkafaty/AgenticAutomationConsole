import type { CustomPropertyDefinition, PropertyAssignment, PropertyValue, PropertyValueType, Repository } from '../api/types';
import type { ListOption } from './listbox';

/** GitHub's limits for custom property names, per its documentation. */
export const PROPERTY_NAME_MAX = 75;
export const MAX_ALLOWED_VALUES = 200;

export const VALUE_TYPE_LABELS: Record<PropertyValueType, string> = {
  string: 'Text',
  single_select: 'Single select',
  multi_select: 'Multi select',
  true_false: 'True or false',
  url: 'URL',
};

/** What's wrong with a new property's name, or null. Names can't contain spaces, unlike what GitHub shows elsewhere. */
export function propertyNameError(name: string, existing: readonly CustomPropertyDefinition[]): string | null {
  if (name === '') return 'Enter a name.';
  if (/\s/.test(name)) return `Names can’t contain spaces. Try “${name.trim().replace(/\s+/g, '-')}”.`;
  if (!/^[A-Za-z0-9_$#-]+$/.test(name)) return 'Use only letters, numbers, and _ - $ #.';
  if (name.length > PROPERTY_NAME_MAX) return `Names can be at most ${PROPERTY_NAME_MAX} characters.`;
  const taken = existing.find((definition) => definition.property_name.toLowerCase() === name.toLowerCase());
  return taken ? `${taken.property_name} already exists.` : null;
}

/** Values may hold any printable ASCII character except a double quote. */
export function textValueError(value: string): string | null {
  if (value === '') return 'Enter a value.';
  return /^[\x20\x21\x23-\x7e]+$/.test(value) ? null : 'Use printable ASCII characters only, without double quotes.';
}

function urlError(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? null : 'Enter an http or https URL.';
  } catch {
    return 'Enter a full URL, such as https://example.com.';
  }
}

/** Whether a value suits the property, checked here so a whole run isn't rejected by GitHub for it. */
export function assignmentError(definition: CustomPropertyDefinition, value: PropertyValue): string | null {
  if (value === null) return null;
  const allowed = definition.allowed_values ?? [];
  switch (definition.value_type) {
    case 'true_false':
      return value === 'true' || value === 'false' ? null : 'Choose true or false.';
    case 'single_select':
      return typeof value === 'string' && allowed.includes(value) ? null : 'Choose one of the allowed values.';
    case 'multi_select':
      if (!Array.isArray(value) || value.length === 0) return 'Choose at least one value.';
      return value.every((entry) => allowed.includes(entry)) ? null : 'Choose only allowed values.';
    case 'url':
      return typeof value === 'string' ? (textValueError(value) ?? urlError(value)) : 'Enter a URL.';
    case 'string':
      return typeof value === 'string' ? textValueError(value) : 'Enter text.';
  }
}

/** The value a repository lists for a property, including one inherited from a required property's default. */
export function currentValue(repo: Repository, name: string): PropertyValue {
  return repo.custom_properties?.[name] ?? null;
}

/** What a repository shows after a write: unsetting a required property brings back its default. */
export function effectiveValue(definition: CustomPropertyDefinition | undefined, value: PropertyValue): PropertyValue {
  if (value !== null) return value;
  return definition?.required ? (definition.default_value ?? null) : null;
}

/** Equal values, treating a multi select's choices as a set. */
export function sameValue(a: PropertyValue | undefined, b: PropertyValue | undefined): boolean {
  const left = a ?? null;
  const right = b ?? null;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    const set = new Set(left);
    return right.every((entry) => set.has(entry));
  }
  return left === right;
}

export function formatValue(value: PropertyValue | undefined): string {
  if (value === null || value === undefined) return '';
  return Array.isArray(value) ? value.join(', ') : value;
}

export interface ValuesPlan {
  /** Repositories where at least one value differs, so a request is needed. */
  change: Repository[];
  /** Repositories already showing every value, which need no request. */
  unchanged: Repository[];
}

/**
 * Splits the chosen repositories by whether the write would change anything they show. `includeUnchanged` writes them
 * anyway, to pin a value they only inherit from a default.
 */
export function planValueChanges(
  repos: readonly Repository[],
  assignments: readonly PropertyAssignment[],
  definitions: readonly CustomPropertyDefinition[],
  includeUnchanged = false,
): ValuesPlan {
  const byName = new Map(definitions.map((definition) => [definition.property_name, definition]));
  const plan: ValuesPlan = { change: [], unchanged: [] };
  for (const repo of repos) {
    const unchanged =
      !includeUnchanged &&
      assignments.every((assignment) =>
        sameValue(currentValue(repo, assignment.property_name), effectiveValue(byName.get(assignment.property_name), assignment.value)),
      );
    (unchanged ? plan.unchanged : plan.change).push(repo);
  }
  return plan;
}

/** A repository's values once a write succeeded, so the list needn't be read again. */
export function valuesAfterWrite(
  current: Record<string, PropertyValue> | undefined,
  assignments: readonly PropertyAssignment[],
  definitions: readonly CustomPropertyDefinition[],
): Record<string, PropertyValue> {
  const byName = new Map(definitions.map((definition) => [definition.property_name, definition]));
  const next = { ...current };
  for (const assignment of assignments) {
    const value = effectiveValue(byName.get(assignment.property_name), assignment.value);
    if (value === null) delete next[assignment.property_name];
    else next[assignment.property_name] = value;
  }
  return next;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

/**
 * The repository GitHub named when it rejected a whole batch, such as "Repository name not found: app", so the rest
 * can be sent again without it. Only messages about a repository count, so a value error never blames one.
 */
export function rejectedRepository(message: string, names: readonly string[]): string | null {
  const notFound = /Repository name not found:\s*(\S+)/i.exec(message)?.[1];
  if (notFound) return names.find((name) => name.toLowerCase() === notFound.toLowerCase()) ?? null;
  if (!/repositor/i.test(message)) return null;
  return (
    names.find((name) => new RegExp(`(^|[^A-Za-z0-9._-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9._-])`, 'i').test(message)) ?? null
  );
}

export interface ValueCounts {
  /** Repositories showing any value for the property. */
  repos: number;
  /** Repositories showing each value; a multi select counts once for each of its choices. */
  values: Map<string, number>;
}

/** How many repositories show each value of every property, counted from the repository list already loaded. */
export function countValues(repos: readonly Repository[]): Map<string, ValueCounts> {
  const counts = new Map<string, ValueCounts>();
  for (const repo of repos) {
    for (const [name, value] of Object.entries(repo.custom_properties ?? {})) {
      const entries = value === null ? [] : Array.isArray(value) ? value : [value];
      if (entries.length === 0) continue;
      let count = counts.get(name);
      if (!count) {
        count = { repos: 0, values: new Map() };
        counts.set(name, count);
      }
      count.repos += 1;
      for (const entry of entries) count.values.set(entry, (count.values.get(entry) ?? 0) + 1);
    }
  }
  return counts;
}

/** The values a filter can offer: the allowed ones, true and false, or what repositories hold for free text. */
export function knownValues(definition: CustomPropertyDefinition, counts: ValueCounts | undefined, limit = 50): string[] {
  if (definition.value_type === 'true_false') return ['true', 'false'];
  if (definition.value_type === 'single_select' || definition.value_type === 'multi_select') return definition.allowed_values ?? [];
  return [...(counts?.values ?? [])]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value]) => value);
}

/** `null` matches repositories without a value; otherwise one value, or one of a multi select's choices. */
export function hasValue(repo: Repository, name: string, wanted: string | null): boolean {
  const value = currentValue(repo, name);
  if (wanted === null) return value === null || (Array.isArray(value) && value.length === 0);
  return Array.isArray(value) ? value.includes(wanted) : value === wanted;
}

/** A value being edited: text for every type except multi select, which holds its choices. */
export type ValueDraft = string | string[];

export function emptyDraft(definition: Pick<CustomPropertyDefinition, 'value_type' | 'allowed_values'>): ValueDraft {
  if (definition.value_type === 'multi_select') return [];
  if (definition.value_type === 'true_false') return 'true';
  if (definition.value_type === 'single_select') return definition.allowed_values?.[0] ?? '';
  return '';
}

/** A draft from a value GitHub returned, such as a property's default. */
export function draftFrom(definition: Pick<CustomPropertyDefinition, 'value_type' | 'allowed_values'>, value: PropertyValue | undefined): ValueDraft {
  if (value === null || value === undefined) return emptyDraft(definition);
  if (definition.value_type === 'multi_select') return Array.isArray(value) ? value : [value];
  return Array.isArray(value) ? (value[0] ?? '') : value;
}

export function draftValue(draft: ValueDraft): PropertyValue {
  return Array.isArray(draft) ? [...draft] : draft.trim();
}

/** The classic and OAuth scope GitHub requires to create properties or set their values. */
export const PROPERTY_WRITE_SCOPE = 'admin:org';

/**
 * Whether a sign-in is known to be unable to change custom properties: its scopes are listed and admin:org isn't among
 * them. Fine-grained tokens have no scopes, so GitHub's answer to a change is the only check for them.
 */
export function lacksPropertyScope(oauthScopes: readonly string[] | null): boolean {
  return oauthScopes !== null && !oauthScopes.includes(PROPERTY_WRITE_SCOPE);
}

/** A property's new value being chosen: left alone, unset, one of its listed values, or one typed or ticked. */
export interface PropertyChange {
  choice: string;
  draft: ValueDraft;
}

/** A chosen property and the value being set for it. */
export interface PropertyEntry {
  name: string;
  change: PropertyChange;
}

/** The values a list of chosen properties sets, leaving out any whose definition is gone. */
export function entryAssignments(
  entries: readonly PropertyEntry[],
  definitions: readonly CustomPropertyDefinition[],
): PropertyAssignment[] {
  return entries.flatMap((entry) => {
    const definition = definitions.find((candidate) => candidate.property_name === entry.name);
    const assignment = definition ? changeAssignment(definition, entry.change) : null;
    return assignment ? [assignment] : [];
  });
}

/** Whether every value suits its property, so nothing is sent that GitHub would reject for every repository. */
export function assignmentsValid(assignments: readonly PropertyAssignment[], definitions: readonly CustomPropertyDefinition[]): boolean {
  return assignments.every((assignment) => {
    const definition = definitions.find((candidate) => candidate.property_name === assignment.property_name);
    return definition !== undefined && assignmentError(definition, assignment.value) === null;
  });
}

export const KEEP_VALUE = 'keep';
export const UNSET_VALUE = 'unset';
/** Text, URL, and multi select values are typed or ticked below the choice. */
export const TYPED_VALUE = 'set';
/** True or false and single select values are chosen directly, prefixed so none can collide with the choices above. */
const LISTED_PREFIX = '=';

function listedValues(definition: CustomPropertyDefinition): string[] | null {
  if (definition.value_type === 'true_false') return ['true', 'false'];
  if (definition.value_type === 'single_select') return definition.allowed_values ?? [];
  return null;
}

/** The choices for a property's new value. `keep` adds No change, for changing several properties at once. */
export function changeChoices(definition: CustomPropertyDefinition, keep: boolean): ListOption[] {
  const listed = listedValues(definition);
  const fallback = effectiveValue(definition, null);
  return [
    ...(keep ? [{ value: KEEP_VALUE, label: 'No change' }] : []),
    ...(listed
      ? listed.map((value) => ({ value: `${LISTED_PREFIX}${value}`, label: value }))
      : [{ value: TYPED_VALUE, label: definition.value_type === 'multi_select' ? 'Choose values…' : 'Enter a value…' }]),
    {
      value: UNSET_VALUE,
      label: 'Unset',
      description: fallback === null ? 'Removes the value.' : `Removes the value; the default “${formatValue(fallback)}” shows instead.`,
    },
  ];
}

/** Where a change starts: No change, or else the first listed value, ready to deploy as is. */
export function initialChange(definition: CustomPropertyDefinition, keep: boolean): PropertyChange {
  const first = listedValues(definition)?.[0];
  const choice = keep ? KEEP_VALUE : first !== undefined ? `${LISTED_PREFIX}${first}` : TYPED_VALUE;
  return { choice, draft: emptyDraft(definition) };
}

/** The value a change sets, or null when it leaves the property alone. */
export function changeAssignment(definition: CustomPropertyDefinition, change: PropertyChange): PropertyAssignment | null {
  if (change.choice === KEEP_VALUE) return null;
  const property_name = definition.property_name;
  if (change.choice === UNSET_VALUE) return { property_name, value: null };
  if (change.choice.startsWith(LISTED_PREFIX)) return { property_name, value: change.choice.slice(LISTED_PREFIX.length) };
  return { property_name, value: draftValue(change.draft) };
}

/** What the repositories show now for a property: one value, not set, or the most common values with counts. */
export function describeCurrent(definition: CustomPropertyDefinition, repos: readonly Repository[]): string {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    const key = formatValue(currentValue(repo, definition.property_name));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const describe = (value: string) => (value === '' ? 'not set' : `“${value}”`);
  if (counts.size <= 1) return `Currently ${describe([...counts.keys()][0] ?? '')}`;
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = ranked.slice(0, 3).map(([value, count]) => `${describe(value)} on ${count.toLocaleString()}`);
  const more = ranked.length > 3 ? `, and ${ranked.length - 3} other ${ranked.length - 3 === 1 ? 'value' : 'values'}` : '';
  return `Currently ${shown.join(', ')}${more}`;
}


/** Tag colors in the theme; properties take them in turn, so a handful never share one. */
export const TAG_COLORS = 8;

/** The tag color of the property at `index` in the organization's list of properties. */
export function propertyColor(index: number): number {
  return ((index % TAG_COLORS) + TAG_COLORS) % TAG_COLORS;
}

/** Filters a list by one property's value: `property` empty for any, `value` NOT_SET for repositories without one. */
export interface PropertyFilterValue {
  property: string;
  value: string;
}

export const NOT_SET_VALUE = '\u0000not-set';
export const NO_PROPERTY_FILTER: PropertyFilterValue = { property: '', value: NOT_SET_VALUE };

/** Whether a repository passes the filter. A filter on a property the organization no longer has passes everything. */
export function matchesPropertyFilter(
  repo: Repository,
  filter: PropertyFilterValue,
  definitions: readonly CustomPropertyDefinition[],
): boolean {
  if (!filter.property || !definitions.some((definition) => definition.property_name === filter.property)) return true;
  return hasValue(repo, filter.property, filter.value === NOT_SET_VALUE ? null : filter.value);
}

/** The value a property filter starts at: the one most repositories have, or Not set when none has one. */
export function startingFilterValue(counts: ValueCounts | undefined): string {
  const [top] = [...(counts?.values ?? [])].sort((a, b) => b[1] - a[1]);
  return top ? top[0] : NOT_SET_VALUE;
}
