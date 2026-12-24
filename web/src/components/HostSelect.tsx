import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface HostSelectProps {
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  invalid?: boolean;
}

export default function HostSelect({
  options,
  value,
  onChange,
  triggerRef,
  invalid = false,
}: HostSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const id = useId();
  const listboxId = `host-options-${id}`;
  const selectedIndex = options.indexOf(value);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [isOpen]);

  const openMenu = (index = selectedIndex >= 0 ? selectedIndex : 0) => {
    setActiveIndex(index);
    setIsOpen(true);
  };

  const selectOption = (option: string) => {
    onChange(option);
    setIsOpen(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      if (!isOpen) {
        openMenu();
        return;
      }
      setActiveIndex((current) => (current + direction + options.length) % options.length);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      openMenu(event.key === 'Home' ? 0 : options.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!isOpen) {
        openMenu();
      } else if (options[activeIndex]) {
        selectOption(options[activeIndex]);
      }
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      setIsOpen(false);
    }
  };

  return (
    <div className="connection-host-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="connection-host-trigger"
        role="combobox"
        aria-label="Servidor o IP"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={isOpen ? `${listboxId}-${activeIndex}` : undefined}
        aria-required="true"
        aria-invalid={invalid}
        onClick={() => (isOpen ? setIsOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span>{selectedIndex >= 0 ? value : 'Selecciona un host permitido'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div
        className="connection-host-menu"
        id={listboxId}
        role="listbox"
        aria-label="Hosts permitidos"
        hidden={!isOpen}
      >
        {options.map((option, index) => (
          <div
            key={option}
            id={`${listboxId}-${index}`}
            className="connection-host-option"
            role="option"
            tabIndex={-1}
            aria-selected={option === value}
            data-active={activeIndex === index}
            onPointerDown={(event) => event.preventDefault()}
            onMouseMove={() => setActiveIndex(index)}
            onClick={() => selectOption(option)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectOption(option);
              }
            }}
          >
            <span>{option}</span>
            {option === value && <Check size={14} aria-hidden="true" />}
          </div>
        ))}
      </div>
    </div>
  );
}
