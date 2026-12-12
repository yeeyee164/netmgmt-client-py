import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useValidateSchema } from '../../api/schemas';
import type { SchemaTreeNodeSchema } from '../../api/types';

export interface LeafValidatorSandboxProps {
  profileId: string;
  selectedTargetId: string;
  node: SchemaTreeNodeSchema;
  value: string;
  onChangeValue: (val: string) => void;
}

function coerceLeafValue(raw: string, yangType: string | null): unknown {
  const t = (yangType ?? '').toLowerCase();
  if (
    t.startsWith('int') ||
    t.startsWith('uint')
  ) {
    if (raw.trim() !== '' && /^-?\d+$/.test(raw.trim())) {
      return Number(raw.trim());
    }
  } else if (t === 'boolean' || t === 'bool') {
    if (raw.trim().toLowerCase() === 'true') return true;
    if (raw.trim().toLowerCase() === 'false') return false;
  } else if (t === 'decimal64') {
    if (raw.trim() !== '' && !Number.isNaN(Number(raw.trim()))) {
      return Number(raw.trim());
    }
  }
  return raw;
}

export function LeafValidatorSandbox({
  profileId,
  selectedTargetId,
  node,
  value,
  onChangeValue,
}: LeafValidatorSandboxProps) {
  const validateMutation = useValidateSchema();
  const [status, setStatus] = useState<'idle' | 'valid' | 'invalid' | 'error'>(
    'idle',
  );
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    setStatus('idle');
    setErrors([]);
  }, [node.id, profileId]);

  const handleTest = async (event?: FormEvent) => {
    event?.preventDefault();
    setStatus('idle');
    setErrors([]);

    const coerced = coerceLeafValue(value, node.type);
    const payload = {
      ...(selectedTargetId
        ? { device_id: selectedTargetId }
        : {
            adhoc_endpoint: {
              target: '127.0.0.1:57400',
              protocol: 'gnmi' as const,
              insecure: true,
            },
          }),
      schema_profile_id: profileId,
      operations: [
        {
          op_type: 'set',
          changes: [
            {
              path: node.path,
              operation: 'replace' as const,
              value: coerced,
              ...(node.type ? { value_type: node.type } : {}),
            },
          ],
        },
      ],
    };

    try {
      const resp = await validateMutation.mutateAsync(payload);
      if (resp.valid) {
        setStatus('valid');
        setErrors([]);
      } else {
        setStatus('invalid');
        setErrors(resp.errors);
      }
    } catch (err) {
      setStatus('error');
      setErrors([
        err instanceof Error ? err.message : 'Schema validation request failed.',
      ]);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleTest(e)}
      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
          <ShieldCheck className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
          <span>
            Dry-Run Leaf Value Validator (<code>POST /api/v1/schemas/validate</code>)
          </span>
        </span>
        {status === 'valid' && (
          <span
            data-testid="leaf-validation-badge"
            className="text-[11px] font-mono text-emerald-500 font-semibold"
          >
            Valid ✓
          </span>
        )}
        {(status === 'invalid' || status === 'error') && (
          <span
            data-testid="leaf-validation-badge"
            className="text-[11px] font-mono text-rose-500 font-semibold"
          >
            Invalid ✕
          </span>
        )}
      </div>

      <div className="flex gap-2">
        <label htmlFor="leaf-sandbox-input" className="sr-only">
          Candidate Leaf Value
        </label>
        <input
          id="leaf-sandbox-input"
          type="text"
          value={value}
          onChange={(e) => onChangeValue(e.target.value)}
          placeholder={`Enter ${node.type ?? 'leaf'} value...`}
          className="flex-1 px-3 py-1.5 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-cyan-500"
        />
        <button
          type="submit"
          disabled={validateMutation.isPending}
          className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 disabled:opacity-60 text-xs font-semibold transition-colors"
        >
          {validateMutation.isPending ? 'Testing...' : 'Test Value'}
        </button>
      </div>

      {errors.length > 0 && (
        <ul
          role="alert"
          className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] font-mono text-rose-600 dark:text-rose-300 space-y-1"
        >
          {errors.map((err, idx) => (
            <li key={idx}>{err}</li>
          ))}
        </ul>
      )}
    </form>
  );
}
