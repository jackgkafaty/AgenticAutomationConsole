import { ColumnsIcon } from '@primer/octicons-react';
import type { CustomPropertyDefinition } from '../../api/types';
import { VALUE_TYPE_LABELS } from '../../lib/customProperties';
import { Dropdown } from '../ui/Dropdown';

/** A menu of the organization's custom properties, each with a checkbox that shows or hides its column at once. */
export function PropertyColumnsButton({
  definitions,
  columns,
  onChoose,
}: {
  definitions: readonly CustomPropertyDefinition[];
  columns: readonly CustomPropertyDefinition[];
  onChoose: (names: string[]) => void;
}) {
  const shown = columns.map((definition) => definition.property_name);
  return (
    <Dropdown
      variant="button"
      multiple
      icon={<ColumnsIcon size={16} />}
      placeholder={columns.length > 0 ? `Columns (${columns.length})` : 'Columns'}
      aria-label="Choose custom property columns"
      title="Show as columns"
      options={definitions.map((definition) => ({
        value: definition.property_name,
        label: definition.property_name,
        description: VALUE_TYPE_LABELS[definition.value_type],
      }))}
      value=""
      checked={shown}
      menuWidth={256}
      align="end"
      onChange={(name) => {
        const next = shown.includes(name) ? shown.filter((entry) => entry !== name) : [...shown, name];
        // Columns keep the order of the organization's list.
        onChoose(definitions.map((definition) => definition.property_name).filter((entry) => next.includes(entry)));
      }}
    />
  );
}
