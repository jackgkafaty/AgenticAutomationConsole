import { useMemo } from 'react';
import type { CustomPropertyDefinition, Repository } from '../../api/types';
import {
  countValues,
  knownValues,
  NOT_SET_VALUE,
  type PropertyFilterValue,
  startingFilterValue,
} from '../../lib/customProperties';
import { Dropdown, type DropdownOption } from '../ui/Dropdown';

/** Filters by a custom property's value: one button to choose the property, then one for the value. */
export function PropertyFilter({
  definitions,
  repos,
  filter,
  onChange,
}: {
  definitions: readonly CustomPropertyDefinition[];
  /** The repositories being filtered, to offer the values they hold. */
  repos: readonly Repository[];
  filter: PropertyFilterValue;
  onChange: (filter: PropertyFilterValue) => void;
}) {
  const counts = useMemo(() => countValues(repos), [repos]);
  const property = definitions.find((definition) => definition.property_name === filter.property);
  const propertyOptions = useMemo<DropdownOption[]>(
    () => [{ value: '', label: 'Any' }, ...definitions.map((definition) => ({ value: definition.property_name, label: definition.property_name }))],
    [definitions],
  );
  const valueOptions = useMemo<DropdownOption[]>(
    () =>
      property
        ? [
            { value: NOT_SET_VALUE, label: 'Not set' },
            ...knownValues(property, counts.get(property.property_name)).map((value) => ({ value, label: value })),
          ]
        : [],
    [property, counts],
  );
  if (definitions.length === 0) return null;
  return (
    <>
      <Dropdown
        variant="button"
        prefix="Property:"
        aria-label="Filter by custom property"
        title="Custom property"
        options={propertyOptions}
        value={property ? filter.property : ''}
        menuWidth={256}
        onChange={(next) => onChange({ property: next, value: startingFilterValue(counts.get(next)) })}
      />
      {property ? (
        <Dropdown
          variant="button"
          prefix="Value:"
          aria-label={`Filter by the value of ${property.property_name}`}
          title={property.property_name}
          options={valueOptions}
          value={filter.value}
          menuWidth={256}
          onChange={(value) => onChange({ ...filter, value })}
        />
      ) : null}
    </>
  );
}
