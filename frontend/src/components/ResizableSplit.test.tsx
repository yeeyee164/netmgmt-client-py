import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResizableSplit } from './ResizableSplit';

describe('ResizableSplit', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('resizes horizontally via keyboard arrows, persists ratio to localStorage, and resets on double-click', () => {
    render(
      <ResizableSplit
        direction="horizontal"
        storageKey="test_split_key"
        defaultRatio={0.4}
        minRatio={0.2}
        maxRatio={0.8}
        separatorLabel="Resize Test Panels"
        first={<div>Left Pane</div>}
        second={<div>Right Pane</div>}
      />,
    );

    const sep = screen.getByRole('separator', { name: 'Resize Test Panels' });
    expect(sep).toHaveAttribute('aria-valuenow', '40');

    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(sep).toHaveAttribute('aria-valuenow', '44');
    expect(window.localStorage.getItem('test_split_key')).toBe('0.4400');

    fireEvent.doubleClick(sep);
    expect(sep).toHaveAttribute('aria-valuenow', '40');
    expect(window.localStorage.getItem('test_split_key')).toBeNull();
  });

  it('resizes vertically 1:1 from actual rendered pane height without jumping and ignores stale ratio values', () => {
    window.localStorage.setItem('test_vert_key', '0.6200');

    render(
      <ResizableSplit
        direction="vertical"
        storageKey="test_vert_key"
        minHeightPx={180}
        maxHeightPx={900}
        separatorLabel="Resize Vertical Panels"
        first={<div data-testid="upper-pane">Upper Pane</div>}
        second={<div>Lower Pane</div>}
      />,
    );

    const upperWrapper = screen.getByTestId('upper-pane').parentElement as HTMLElement;
    expect(upperWrapper.style.height).toBe('');

    vi.spyOn(upperWrapper, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 80,
      top: 80,
      left: 0,
      bottom: 600,
      right: 800,
      width: 800,
      height: 520,
      toJSON: () => ({}),
    });

    const sep = screen.getByRole('separator', { name: 'Resize Vertical Panels' });
    fireEvent(
      sep,
      new MouseEvent('pointerdown', { clientY: 600, bubbles: true }),
    );
    fireEvent(
      window,
      new MouseEvent('pointermove', { clientY: 640, bubbles: true }),
    );
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));

    expect(upperWrapper.style.height).toBe('560px');
    expect(window.localStorage.getItem('test_vert_key')).toBe('560');
    expect(sep).toHaveAttribute('aria-valuenow', '560');

    fireEvent.doubleClick(sep);
    expect(upperWrapper.style.height).toBe('');
    expect(window.localStorage.getItem('test_vert_key')).toBeNull();
  });

  it('hides the separator when either pane is collapsed', () => {
    const { rerender } = render(
      <ResizableSplit
        direction="vertical"
        separatorLabel="Resize Vertical"
        firstCollapsed={true}
        first={<div>Top Bar</div>}
        second={<div>Bottom Body</div>}
      />,
    );

    expect(
      screen.queryByRole('separator', { name: 'Resize Vertical' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Bottom Body')).toBeInTheDocument();

    rerender(
      <ResizableSplit
        direction="vertical"
        separatorLabel="Resize Vertical"
        firstCollapsed={false}
        secondCollapsed={false}
        first={<div>Top Bar</div>}
        second={<div>Bottom Body</div>}
      />,
    );

    expect(
      screen.getByRole('separator', { name: 'Resize Vertical' }),
    ).toBeInTheDocument();
  });
});
