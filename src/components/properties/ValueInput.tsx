import type { CustomPropertyDefinition } from '../../api/types';
import type { ValueDraft } from '../../lib/customProperties';
import { Dropdown } from '../ui/Dropdown';
import { Checkbox, type ControlProps, TextInput } from '../ui/Form';
import styles from './Properties.module.scss';

/** Edits one value in the form its type takes: a choice, several choices, or text. */
export function ValueInput({
  definition,
  draft,
  onChange,
  control,
  label,
}: {
  definition: Pick<CustomPropertyDefinition, 'value_type' | 'allowed_values'>;
  draft: ValueDraft;
  onChange: (draft: ValueDraft) => void;
  control?: ControlProps;
  /** Names the choices of a multi select for assistive technology. */
  label: string;
}) {
  const allowed = definition.allowed_values ?? [];
  if (definition.value_type === 'multi_select') {
    const chosen = Array.isArray(draft) ? draft : [];
    return (
      <div className={styles.choiceGrid} role="group" aria-label={label}>
        {allowed.map((option) => (
          <Checkbox
            key={option}
            label={option}
            checked={chosen.includes(option)}
            onChange={(on) => onChange(on ? [...chosen, option] : chosen.filter((entry) => entry !== option))}
          />
        ))}
      </div>
    );
  }
  const text = Array.isArray(draft) ? '' : draft;
  if (definition.value_type === 'true_false' || definition.value_type === 'single_select') {
    const options = (definition.value_type === 'true_false' ? ['true', 'false'] : allowed).map((value) => ({ value, label: value }));
    return <Dropdown {...control} aria-label={control ? undefined : label} options={options} value={text} onChange={onChange} />;
  }
  return (
    <TextInput
      {...control}
      aria-label={control ? undefined : label}
      type={definition.value_type === 'url' ? 'url' : 'text'}
      value={text}
      autoComplete="off"
      spellCheck={false}
      placeholder={definition.value_type === 'url' ? 'https://' : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
