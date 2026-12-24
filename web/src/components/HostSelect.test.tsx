import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HostSelect from './HostSelect';

afterEach(cleanup);

const hosts = ['sql01.internal', '172.0.2.162', '172.0.1.156'];

describe('HostSelect', () => {
  it('opens a listbox and selects an option with the keyboard', () => {
    const onChange = vi.fn();
    render(<HostSelect options={hosts} value={hosts[0]} onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Servidor o IP' });

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(screen.getByRole('listbox', { name: 'Hosts permitidos' })).toBeTruthy();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(hosts[2]);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('selects an option on click and marks the selected value', () => {
    const onChange = vi.fn();
    render(<HostSelect options={hosts} value={hosts[0]} onChange={onChange} />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Servidor o IP' }));
    fireEvent.click(screen.getByRole('option', { name: hosts[1] }));

    expect(onChange).toHaveBeenCalledWith(hosts[1]);
  });
});
