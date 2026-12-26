import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { OperationStepSchema, ProtocolLiteral } from '../../api/types';
import { OrderedStepsList, SavedPipelinesSidebar } from './PipelineBuilder';
import { StepEditor } from './StepEditor';
import {
  PIPELINE_PRESETS,
  createDefaultStep,
  type PipelinePreset,
} from './presets';

function BuilderHarness({ initialProto = 'gnmi' as ProtocolLiteral }) {
  const [protocol, setProtocol] = useState<ProtocolLiteral>(initialProto);
  const [steps, setSteps] = useState<OperationStepSchema[]>(
    PIPELINE_PRESETS[0].steps,
  );
  const [selectedIndex, setSelectedIndex] = useState(0);

  const handleLoadPreset = (preset: PipelinePreset) => {
    setProtocol(preset.protocol === 'netconf' ? 'netconf' : 'gnmi');
    setSteps(structuredClone(preset.steps));
    setSelectedIndex(0);
  };

  const handleAddStep = (opType: string) => {
    const next = [...steps, createDefaultStep(opType, protocol)];
    setSteps(next);
    setSelectedIndex(next.length - 1);
  };

  const handleMoveStep = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= steps.length) return;
    const copy = [...steps];
    [copy[index], copy[targetIdx]] = [copy[targetIdx], copy[index]];
    setSteps(copy);
    setSelectedIndex(targetIdx);
  };

  const handleRemoveStep = (index: number) => {
    const next = steps.filter((_, idx) => idx !== index);
    setSteps(next);
    setSelectedIndex(Math.max(0, Math.min(selectedIndex, next.length - 1)));
  };

  return (
    <div>
      <button type="button" onClick={() => setProtocol('netconf')}>
        Switch Protocol NETCONF
      </button>
      <SavedPipelinesSidebar
        protocol={protocol}
        onLoadPreset={handleLoadPreset}
        onAddStep={handleAddStep}
      />
      <OrderedStepsList
        steps={steps}
        selectedIndex={selectedIndex}
        onSelectStep={setSelectedIndex}
        onMoveStep={handleMoveStep}
        onRemoveStep={handleRemoveStep}
        onClearSteps={() => {
          setSteps([]);
          setSelectedIndex(0);
        }}
      />
      <StepEditor
        protocol={protocol}
        step={steps[selectedIndex]}
        stepIndex={selectedIndex}
        onChange={(updated) => {
          setSteps(steps.map((s, idx) => (idx === selectedIndex ? updated : s)));
        }}
      />
      <pre data-testid="steps-json">{JSON.stringify(steps)}</pre>
    </div>
  );
}

describe('PipelineBuilder & StepEditor', () => {
  it('gates quick-add operations by protocol and supports reordering/deleting steps', async () => {
    const user = userEvent.setup();
    render(<BuilderHarness />);

    const sidebar = screen.getByRole('complementary', { name: 'Saved Pipelines' });
    expect(within(sidebar).getByRole('button', { name: /^\+ set$/i })).toBeInTheDocument();
    expect(
      within(sidebar).queryByRole('button', { name: /^\+ edit_config$/i }),
    ).not.toBeInTheDocument();

    // Move step 1 down -> capability moves from index 0 to 1
    await user.click(screen.getByRole('button', { name: /move step 1 down/i }));
    let parsed = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(parsed.map((s) => s.op_type)).toEqual(['get', 'capability', 'set']);

    // Remove step 2 (capability)
    await user.click(screen.getByRole('button', { name: /remove step 2/i }));
    parsed = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(parsed.map((s) => s.op_type)).toEqual(['get', 'set']);

    // Load NETCONF preset -> sets edit_config commit: false by default
    await user.click(
      within(sidebar).getByRole('button', {
        name: /netconf candidate transaction/i,
      }),
    );
    expect(
      within(sidebar).getByRole('button', { name: /\+ edit_config/i }),
    ).toBeInTheDocument();
    parsed = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(parsed.map((s) => s.op_type)).toEqual([
      'lock',
      'edit_config',
      'validate',
      'commit',
      'unlock',
    ]);
    expect(parsed[1].options?.commit).toBe(false);
  });

  it('edits gNMI set change using merge operation and typed value', async () => {
    const user = userEvent.setup();
    render(<BuilderHarness />);

    // Select step 3 (set)
    await user.click(screen.getByRole('button', { name: /3 set/i }));
    const opSelect = screen.getByLabelText(/^operation$/i);
    expect(opSelect).toHaveValue('merge');

    await user.selectOptions(opSelect, 'replace');
    const parsed = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(parsed[2].changes?.[0].operation).toBe('replace');
  });

  it('supports extended NETCONF edit_config options and payload modes', async () => {
    const user = userEvent.setup();
    render(<BuilderHarness />);

    const sidebar = screen.getByRole('complementary', { name: 'Saved Pipelines' });
    await user.click(
      within(sidebar).getByRole('button', {
        name: /netconf candidate transaction/i,
      }),
    );

    // Select step 2 (edit_config)
    await user.click(screen.getByRole('button', { name: /2 edit_config/i }));
    await user.selectOptions(screen.getByLabelText(/test option/i), 'test-then-set');
    await user.selectOptions(
      screen.getByLabelText(/error option/i),
      'rollback-on-error',
    );
    await user.click(screen.getByLabelText(/lock target/i));

    const parsed = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(parsed[1].options?.test_option).toBe('test-then-set');
    expect(parsed[1].options?.error_option).toBe('rollback-on-error');
    expect(parsed[1].options?.lock_target).toBe(true);

    // Switch Payload Mode to Structured Changes, add a change, and verify xml_payload is removed and mode stays on Structured Changes
    await user.click(screen.getByRole('button', { name: /structured changes/i }));
    await user.click(screen.getByRole('button', { name: /add change/i }));

    expect(
      screen.getByRole('button', { name: /structured changes/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    let afterSwitch = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(afterSwitch[1].xml_payload).toBeUndefined();
    expect(afterSwitch[1].changes).toHaveLength(1);

    // Switch back to XML <config> and verify changes is cleared and XML draft is restored
    await user.click(screen.getByRole('button', { name: /xml <config>/i }));
    afterSwitch = JSON.parse(
      screen.getByTestId('steps-json').textContent ?? '[]',
    ) as OperationStepSchema[];
    expect(afterSwitch[1].changes).toBeUndefined();
    expect(afterSwitch[1].xml_payload).toContain('<interfaces');
  });

  it('preserves each step protocol badge and editor fields when switching the active palette tab', async () => {
    const user = userEvent.setup();
    render(<BuilderHarness initialProto="gnmi" />);

    // Select gNMI get step (index 1) and verify gNMI fields render
    await user.click(screen.getByRole('button', { name: /2 get/i }));
    expect(screen.getByLabelText(/data scope/i)).toBeInTheDocument();

    // Switch top tab to NETCONF and add a NETCONF edit_config step
    await user.click(screen.getByRole('button', { name: /switch protocol netconf/i }));
    const sidebar = screen.getByRole('complementary', { name: 'Saved Pipelines' });
    await user.click(within(sidebar).getByRole('button', { name: /^\+ edit_config$/i }));

    // Pipeline badge becomes GNMI+NETCONF
    expect(screen.getByTestId('ordered-steps-protocol-badge')).toHaveTextContent(
      'GNMI+NETCONF',
    );

    // Re-selecting step 2 (gNMI get) still shows gNMI Encoding / Data Scope fields
    await user.click(screen.getByRole('button', { name: /2 get/i }));
    expect(screen.getByLabelText(/data scope/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/source datastore/i)).not.toBeInTheDocument();
  });
});
