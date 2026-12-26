import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useOptionalToast } from './ToastProvider';

export interface CodeViewerProps {
  code: string;
  title?: string;
  copyLabel?: string;
  maxHeightClassName?: string;
  className?: string;
  textClassName?: string;
}

export function CodeViewer({
  code,
  title,
  copyLabel = 'Copy',
  maxHeightClassName = 'max-h-72',
  className = '',
  textClassName = 'text-term-text',
}: CodeViewerProps) {
  const toast = useOptionalToast();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(code);
      } else {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      toast?.showToast('Copied', `${title ?? 'Content'} copied to clipboard.`, 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast?.showToast('Copy Failed', 'Could not access clipboard.', 'error');
    }
  };

  return (
    <div className={`space-y-2 ${className}`}>
      {title !== undefined && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">{title}</span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : copyLabel}</span>
          </button>
        </div>
      )}
      <pre
        className={`term-surface p-3.5 rounded-xl bg-term ${textClassName} font-mono text-xs overflow-x-auto ${maxHeightClassName} leading-relaxed`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
