import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { OperationStepSchema } from '../../api/types';
import { FloatingRpcEditorModal } from './FloatingRpcEditorModal';

const SAMPLE_XML = `<config>
  <interfaces xmlns="http://openconfig.net/yang/interfaces">
    <interface>
      <name>eth0</name>
    </interface>
  </interfaces>
</config>`;

function ModalHarness({ initialSteps }: { initialSteps: OperationStepSchema[] }) {
  const [steps, setSteps] = useState<OperationStepSchema[]>(initialSteps);
  return (
    <FloatingRpcEditorModal
      open={true}
      protocol="netconf"
      steps={steps}
      selectedStepIndex={0}
      onSelectStep={() => {}}
      onChangeStep={(updated) => setSteps([updated])}
      onClose={() => {}}
    />
  );
}

describe('FloatingRpcEditorModal', () => {
  it('displays compact <xml_payload> placeholder in Live Step JSON and separate unescaped XML preview', async () => {
    const user = userEvent.setup();
    render(
      <ModalHarness
        initialSteps={[
          {
            op_type: 'edit_config',
            datastore: 'candidate',
            xml_payload: SAMPLE_XML,
            options: { default_operation: 'merge', commit: false },
          },
        ]}
      />,
    );

    const jsonPre = screen.getByTestId('floating-live-step-json');
    expect(jsonPre).toHaveTextContent('"xml_payload": "<xml_payload>"');
    expect(jsonPre).not.toHaveTextContent('http://openconfig.net/yang/interfaces');

    const xmlPre = screen.getByTestId('floating-xml-preview');
    expect(xmlPre.textContent).toBe(SAMPLE_XML);

    // Editing XML updates separate XML preview while keeping JSON compact
    await user.click(screen.getByRole('button', { name: /\+ hostname xml/i }));
    expect(xmlPre.textContent).toContain('<hostname>edge-router-01</hostname>');
    expect(jsonPre).toHaveTextContent('"xml_payload": "<xml_payload>"');

    // Toggle Raw XML inspects the actual inline string in Live Step JSON
    await user.click(screen.getByRole('button', { name: /^raw xml$/i }));
    expect(jsonPre.textContent).toContain('edge-router-01');
    await user.click(screen.getByRole('button', { name: /^compact$/i }));
    expect(jsonPre).toHaveTextContent('"xml_payload": "<xml_payload>"');

    // Switching to Structured Changes removes xml_payload from JSON and hides XML preview
    await user.click(screen.getByRole('button', { name: /structured changes/i }));
    expect(jsonPre.textContent).not.toContain('xml_payload');
    expect(screen.queryByTestId('floating-xml-preview')).not.toBeInTheDocument();
  });

  it('abbreviates XML subtree filter expressions and previews them cleanly', () => {
    const filterXml = `<interfaces xmlns="http://openconfig.net/yang/interfaces"/>`;
    render(
      <ModalHarness
        initialSteps={[
          {
            op_type: 'get_config',
            datastore: 'running',
            filter_type: 'subtree',
            filter_expression: filterXml,
          },
        ]}
      />,
    );

    expect(screen.getByTestId('floating-live-step-json')).toHaveTextContent(
      '"filter_expression": "<xml_subtree_filter>"',
    );
    expect(screen.getByText(/xml subtree filter preview/i)).toBeInTheDocument();
    expect(screen.getByTestId('floating-xml-preview').textContent).toBe(filterXml);
  });
});
