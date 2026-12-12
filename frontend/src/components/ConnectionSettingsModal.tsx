import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { KeyRound, ShieldAlert, X } from 'lucide-react';
import {
  clearAuthState,
  setAuthCredentials,
  useAuthState,
} from '../api/client';
import { useOptionalToast } from './ToastProvider';

export interface ConnectionSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function ConnectionSettingsModal({
  open,
  onClose,
  onSaved,
}: ConnectionSettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const apiKeyInputId = useId();
  const ownerInputId = useId();
  const auth = useAuthState();
  const toast = useOptionalToast();

  const [apiKeyInput, setApiKeyInput] = useState(auth.apiKey);
  const [ownerIdInput, setOwnerIdInput] = useState(auth.ownerId);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setApiKeyInput(auth.apiKey);
      setOwnerIdInput(auth.ownerId);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, auth.apiKey, auth.ownerId]);

  const handleDialogClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (open) {
      onClose();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthCredentials(apiKeyInput, ownerIdInput);
    toast?.showToast(
      'Connection Settings Updated',
      apiKeyInput.trim()
        ? 'API key stored in memory for this session.'
        : 'Cleared API key; using unauthenticated dev mode.',
      'success',
    );
    onSaved?.();
    onClose();
  };

  const handleClear = () => {
    setApiKeyInput('');
    setOwnerIdInput('');
    clearAuthState();
    toast?.showToast(
      'Credentials Cleared',
      'In-memory API credentials were removed.',
      'info',
    );
    onSaved?.();
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-md rounded-2xl bg-surface dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-2xl p-0 backdrop:bg-slate-950/70 backdrop:backdrop-blur-sm"
    >
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <KeyRound
            className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0"
            aria-hidden="true"
          />
          <h1 id={titleId} className="text-sm font-bold truncate">
            Backend Connection & API Auth
          </h1>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Connection Settings"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 flex items-start gap-2.5 text-xs">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            Credentials are stored in browser memory only — cleared on page
            reload and never written to <code>localStorage</code> or{' '}
            <code>sessionStorage</code>.
          </p>
        </div>

        <div>
          <label
            htmlFor={apiKeyInputId}
            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
          >
            API Key (<code>X-API-Key</code> / WS <code>?token=</code>)
          </label>
          <input
            id={apiKeyInputId}
            type="password"
            autoComplete="off"
            autoFocus
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder="Leave blank when NETMGMT_AUTH_ENABLED=false"
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>

        <div>
          <label
            htmlFor={ownerInputId}
            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
          >
            Dev Owner ID (optional <code>X-Owner-Id</code> when auth disabled)
          </label>
          <input
            id={ownerInputId}
            type="text"
            autoComplete="off"
            value={ownerIdInput}
            onChange={(e) => setOwnerIdInput(e.target.value)}
            placeholder="e.g. dev-operator"
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>

        <div className="pt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleClear}
            className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors"
          >
            Clear Credentials
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              Save in Memory
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
