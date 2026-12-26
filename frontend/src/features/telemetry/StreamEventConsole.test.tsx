import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StreamEventSchema } from '../../api/types';
import { StreamEventConsole } from './StreamEventConsole';

const SAMPLE_EVENTS: StreamEventSchema[] = [
  {
    session_id: 'sub-1',
    target: '10.0.0.1:57400',
    protocol: 'gnmi',
    subscription_name: 'if-counters',
    data: { interface: 'eth0', in_octets: 1200 },
    timestamp: 1700000001,
    is_sync_marker: false,
    error: null,
    sequence: 1,
  },
  {
    session_id: 'sub-1',
    target: '10.0.0.1:57400',
    protocol: 'gnmi',
    subscription_name: 'if-counters',
    data: { raw: '<script>alert(1)</script>' },
    timestamp: 1700000002,
    is_sync_marker: true,
    error: null,
    sequence: 2,
  },
];

describe('StreamEventConsole', () => {
  it('filters events by substring, handles pause/resume/clear, and renders payloads safely without HTML injection', () => {
    const onTogglePause = vi.fn();
    const onClear = vi.fn();

    const { container, rerender } = render(
      <StreamEventConsole
        subscriptionName="if-counters"
        status="open"
        events={SAMPLE_EVENTS}
        totalReceived={2}
        bufferedWhilePaused={0}
        paused={false}
        lastError={null}
        onTogglePause={onTogglePause}
        onClear={onClear}
      />
    );

    expect(screen.getByText(/Showing 2 \/ 2 buffered/i)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(screen.getByText('SYNC')).toBeInTheDocument();

    const filterInput = screen.getByLabelText(/filter stream events/i);
    fireEvent.change(filterInput, { target: { value: 'eth0' } });

    expect(screen.getByText(/Showing 1 \/ 2 buffered/i)).toBeInTheDocument();
    expect(screen.getByText(/1200/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /pause/i }));
    expect(onTogglePause).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(onClear).toHaveBeenCalledTimes(1);

    rerender(
      <StreamEventConsole
        subscriptionName="if-counters"
        status="open"
        events={SAMPLE_EVENTS}
        totalReceived={5}
        bufferedWhilePaused={3}
        paused={true}
        lastError={null}
        onTogglePause={onTogglePause}
        onClear={onClear}
      />
    );

    expect(screen.getByText('+3 buffered')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resume/i })).toBeInTheDocument();
  });
});
