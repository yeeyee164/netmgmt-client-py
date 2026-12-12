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
    setProtocol(preset.protocol);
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
});
