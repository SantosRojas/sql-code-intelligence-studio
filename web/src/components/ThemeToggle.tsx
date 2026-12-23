import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemePreference } from '../lib/theme';

const options: Array<{ value: ThemePreference; label: string; Icon: typeof Sun }> = [
  { value: 'light', label: 'Tema claro', Icon: Sun },
  { value: 'dark', label: 'Tema oscuro', Icon: Moon },
  { value: 'system', label: 'Tema del sistema', Icon: Monitor },
];

interface Props {
  value: ThemePreference;
  onChange: (value: ThemePreference) => void;
}

export default function ThemeToggle({ value, onChange }: Props) {
  return (
    <div className="theme-toggle" role="group" aria-label="Tema de la interfaz">
      {options.map(({ value: optionValue, label, Icon }) => (
        <button
          key={optionValue}
          type="button"
          className={optionValue === value ? 'theme-option active' : 'theme-option'}
          onClick={() => onChange(optionValue)}
          aria-label={label}
          aria-pressed={optionValue === value}
          title={label}
        >
          <Icon size={15} />
        </button>
      ))}
    </div>
  );
}
