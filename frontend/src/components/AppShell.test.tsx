import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AppShell, type ViewId } from './AppShell';
import { CodeViewer } from './CodeViewer';
import { ToastProvider, useToast } from './ToastProvider';
import { ThemeProvider } from '../theme/ThemeProvider';

function Harness({ initialView = 'overview' as ViewId }) {
  const [view, setView] = useState<ViewId>(initialView);
  const [target, setTarget] = useState('srlinux-spine-01');
  const { showToast } = useToast();

  return (
    <AppShell
      activeView={view}
      onSelectView={setView}
      targets={[
        { id: 'srlinux-spine-01', protocol: 'gnmi' },
        { id: 'ocnos-pe-01', protocol: 'netconf' },
      ]}
      selectedTargetId={target}
      onSelectTarget={setTarget}
      backendStatus="connected"
      deviceCount={2}
      activeLocksCount={1}
      activeStreamsCount={3}
    >
      <div data-testid="active-view-content">{view}</div>
      <div data-testid="active-target-content">{target}</div>
      <button
        type="button"
        onClick={() => showToast('Action Complete', 'Dispatched test toast.', 'success')}
      >
        Trigger Toast
      </button>
      <CodeViewer
        title="Sample XML"
        code={'<config><script>alert(1)</script></config>'}
        copyLabel="Copy XML"
      />
    </AppShell>
  );
}

function renderHarness() {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <Harness />
      </ToastProvider>
    </ThemeProvider>,
  );
}

describe('AppShell, CodeViewer & ToastProvider', () => {
  it('switches across all 4 views and updates aria-current and header metadata', async () => {
    const user = userEvent.setup();
    renderHarness();

    const nav = screen.getByRole('navigation', { name: 'Workspace' });
    expect(
      within(nav).getByRole('button', { name: /overview & devices/i }),
    ).toHaveAttribute('aria-current', 'page');

    await user.click(within(nav).getByRole('button', { name: /rpc workbench/i }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'RPC & Transaction Workbench',
    );
    expect(
      within(nav).getByRole('button', { name: /rpc workbench/i }),
    ).toHaveAttribute('aria-current', 'page');

    await user.click(within(nav).getByRole('button', { name: /yang explorer/i }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'YANG Schema Explorer & Validator',
    );

    await user.click(within(nav).getByRole('button', { name: /live telemetry/i }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Live Telemetry Studio',
    );
  });

  it('opens and closes mobile drawer via backdrop and Escape key', async () => {
    const user = userEvent.setup();
    renderHarness();

    await user.click(screen.getByRole('button', { name: /open navigation/i }));
    expect(screen.getByTestId('mobile-sidebar-backdrop')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('mobile-sidebar-backdrop')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /open navigation/i }));
    await user.click(screen.getByTestId('mobile-sidebar-backdrop'));
    expect(screen.queryByTestId('mobile-sidebar-backdrop')).not.toBeInTheDocument();
  });

  it('updates global target selection', async () => {
    const user = userEvent.setup();
    renderHarness();

    const select = screen.getByLabelText(/target:/i);
    await user.selectOptions(select, 'ocnos-pe-01');
    expect(screen.getByTestId('active-target-content')).toHaveTextContent(
      'ocnos-pe-01',
    );
  });

  it('renders code safely as literal text without injecting HTML and copies via clipboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { container } = renderHarness();
    expect(container.querySelector('pre script')).toBeNull();
    expect(
      screen.getByText('<config><script>alert(1)</script></config>'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /copy xml/i }));
    expect(writeText).toHaveBeenCalledWith(
      '<config><script>alert(1)</script></config>',
    );
    expect(
      await screen.findByRole('button', { name: /^copied$/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Sample XML copied to clipboard.'),
    ).toBeInTheDocument();
  });

  it('shows and dismisses toast notifications', async () => {
    const user = userEvent.setup();
    renderHarness();

    await user.click(screen.getByRole('button', { name: /trigger toast/i }));
    expect(await screen.findByText('Action Complete')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /dismiss action complete/i }));
    expect(screen.queryByText('Action Complete')).not.toBeInTheDocument();
  });

  it('collapses, expands, and resizes the desktop Workspace sidebar via the brand icon toggle', async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    renderHarness();

    const toggleBtns = screen.getAllByRole('button', {
      name: /collapse workspace sidebar/i,
    });
    expect(toggleBtns).toHaveLength(1);
    const toggleBtn = toggleBtns[0];
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveAttribute('title', 'Click to shrink Workspace');
    expect(
      screen.getByRole('separator', { name: 'Resize Workspace Sidebar' }),
    ).toBeInTheDocument();

    await user.click(toggleBtn);
    const expandBtn = screen.getByRole('button', {
      name: /expand workspace sidebar/i,
    });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    expect(expandBtn).toHaveAttribute('title', 'Click to expand Workspace');
    expect(
      screen.queryByRole('separator', { name: 'Resize Workspace Sidebar' }),
    ).not.toBeInTheDocument();

    await user.click(expandBtn);
    expect(
      screen.getByRole('button', { name: /collapse workspace sidebar/i }),
    ).toHaveAttribute('aria-expanded', 'true');
  });
});
