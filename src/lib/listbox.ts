import type { ReactNode } from 'react';

export interface ListOption {
  value: string;
  label: string;
  /** Shown before the label, such as a model provider's logo. */
  icon?: ReactNode;
  description?: string;
  /** Options sharing a group render under one heading; keep each group contiguous. */
  group?: string;
  /** Short trailing text, such as "Added". */
  hint?: string;
  disabled?: boolean;
}

export function firstEnabled(options: readonly ListOption[]): number {
  return options.findIndex((option) => !option.disabled);
}

export function lastEnabled(options: readonly ListOption[]): number {
  for (let index = options.length - 1; index >= 0; index -= 1) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

/** Moves to the next enabled option in a direction, staying put at either end. */
export function moveActive(options: readonly ListOption[], from: number, step: 1 | -1): number {
  if (from < 0) return step === 1 ? firstEnabled(options) : lastEnabled(options);
  for (let index = from + step; index >= 0 && index < options.length; index += step) {
    if (!options[index]?.disabled) return index;
  }
  return from;
}

export function filterOptions(options: readonly ListOption[], query: string): ListOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...options];
  return options.filter((option) =>
    [option.label, option.value, option.description ?? '', option.group ?? ''].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
}

/**
 * Finds the next enabled option whose label starts with the typed text, wrapping around. A single repeated
 * character cycles through matches; a longer query can stay on the current option if it still matches.
 */
export function typeaheadMatch(options: readonly ListOption[], text: string, from: number): number {
  const needle = text.toLowerCase();
  if (!needle || options.length === 0) return -1;
  const cycling = needle.length === 1 || [...needle].every((char) => char === needle[0]);
  const prefix = cycling ? needle[0] ?? '' : needle;
  const start = from < 0 ? 0 : from + (cycling ? 1 : 0);
  for (let step = 0; step < options.length; step += 1) {
    const index = (start + step) % options.length;
    const option = options[index];
    if (option && !option.disabled && option.label.toLowerCase().startsWith(prefix)) return index;
  }
  return -1;
}
