import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  CheckCircle2,
  FileCode2,
  FolderOpen,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { ApiError } from '../../api/client';
import { useImportDevices } from '../../api/devices';
import type { DeviceImportResponseSchema } from '../../api/types';
import { useOptionalToast } from '../../components/ToastProvider';

export interface ImportDevicesModalProps {
  open: boolean;
  onClose: () => void;
  onImported?: (result: DeviceImportResponseSchema) => void;
}

type ImportMode = 'upload' | 'server_path';

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () =>
      reject(reader.error ?? new Error('Failed to read selected file.'));
    reader.readAsText(file);
  });
}

function inferDefaultFilename(content: string): string {
  const trimmed = content.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'devices.json';
  }
  return 'devices.yaml';
}

export function ImportDevicesModal({
  open,
  onClose,
  onImported,
}: ImportDevicesModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const fileInputId = useId();
  const filenameInputId = useId();
  const contentInputId = useId();
  const serverPathInputId = useId();

  const toast = useOptionalToast();
  const importMutation = useImportDevices();

  const [mode, setMode] = useState<ImportMode>('upload');
  const [filename, setFilename] = useState('testing_env.json');
  const [content, setContent] = useState('');
  const [serverFilePath, setServerFilePath] = useState('tests/testing_env.json');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isPathPolicyError, setIsPathPolicyError] = useState(false);
  const [importResult, setImportResult] =
    useState<DeviceImportResponseSchema | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setFormError(null);
      setIsPathPolicyError(false);
      setImportResult(null);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    // Never keep uploaded credentials/content lingering after modal close
    setContent('');
    setFormError(null);
    setIsPathPolicyError(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    onClose();
  };

  const handleDialogClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (open) {
      handleClose();
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setImportResult(null);
    try {
      const text = await readFileAsText(file);
      setFilename(file.name);
      setContent(text);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to read selected file.';
      setFormError(message);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setIsPathPolicyError(false);
    setImportResult(null);

    if (mode === 'upload') {
      if (!content.trim()) {
        setFormError(
          'Select a JSON/YAML device config file or paste its contents before importing.',
        );
        return;
      }
      const resolvedFilename =
        filename.trim() || inferDefaultFilename(content);
      try {
        const res = await importMutation.mutateAsync({
          content,
          filename: resolvedFilename,
          replace_existing: replaceExisting,
        });
        setImportResult(res);
        setContent('');
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
        toast?.showToast(
          'Devices Imported',
          `Loaded ${res.imported_count} device(s)${
            res.skipped.length > 0 ? ` (${res.skipped.length} skipped)` : ''
          }.`,
          res.imported_count > 0 ? 'success' : 'warning',
        );
        onImported?.(res);
      } catch (err) {
        if (err instanceof ApiError) {
          setFormError(err.message);
          setIsPathPolicyError(err.errorCode === 'FORBIDDEN_FILESYSTEM_PATH');
          toast?.showToast('Import Failed', err.message, 'error');
        } else {
          const msg =
            err instanceof Error ? err.message : 'Failed to import devices.';
          setFormError(msg);
          toast?.showToast('Import Failed', msg, 'error');
        }
      }
      return;
    }

    const trimmedPath = serverFilePath.trim();
    if (!trimmedPath) {
      setFormError('Enter a server-accessible config file path.');
      return;
    }

    try {
      const res = await importMutation.mutateAsync({
        server_file_path: trimmedPath,
        replace_existing: replaceExisting,
      });
      setImportResult(res);
      toast?.showToast(
        'Devices Imported',
        `Loaded ${res.imported_count} device(s) from ${trimmedPath}.`,
        res.imported_count > 0 ? 'success' : 'warning',
      );
      onImported?.(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
        setIsPathPolicyError(err.errorCode === 'FORBIDDEN_FILESYSTEM_PATH');
        toast?.showToast('Import Failed', err.message, 'error');
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to import devices from server path.';
        setFormError(msg);
        toast?.showToast('Import Failed', msg, 'error');
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-xl rounded-2xl bg-surface dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-2xl p-0 backdrop:bg-slate-950/70 backdrop:backdrop-blur-sm"
    >
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Upload
            className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0"
            aria-hidden="true"
          />
          <h1 id={titleId} className="text-sm font-bold truncate">
            Import Host Device Configs
          </h1>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close Import Devices Modal"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-5 space-y-4 max-h-[82vh] overflow-y-auto"
      >
        <div
          role="tablist"
          aria-label="Device import method"
          className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'upload'}
            onClick={() => {
              setMode('upload');
              setFormError(null);
              setIsPathPolicyError(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'upload'
                ? 'bg-surface dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Upload Config File</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'server_path'}
            onClick={() => {
              setMode('server_path');
              setFormError(null);
              setIsPathPolicyError(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'server_path'
                ? 'bg-surface dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Load from Server Path</span>
          </button>
        </div>

        {formError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs space-y-2"
          >
            <div className="flex items-start gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
            {isPathPolicyError && (
              <div className="pl-6 space-y-2 text-[11px] text-rose-600 dark:text-rose-200">
                <p>
                  Server filesystem path loading is disabled by default security
                  policy (<code>NETMGMT_ALLOW_CLIENT_PATHS=false</code>). Use{' '}
                  <strong>Upload Config File</strong> to upload your{' '}
                  <code>testing_env.json</code> or YAML file from your browser
                  instead.
                </p>
                {mode === 'server_path' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('upload');
                      setFormError(null);
                      setIsPathPolicyError(false);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-rose-400/50 text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/10"
                  >
                    Switch to File Upload
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {importResult && (
          <div
            role="status"
            className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs space-y-1.5"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Imported {importResult.imported_count}{' '}
                {importResult.imported_count === 1 ? 'device' : 'devices'}
              </span>
            </div>
            {importResult.devices.length > 0 && (
              <div className="pl-6 flex flex-wrap gap-1.5 font-mono text-[11px]">
                {importResult.devices.map((d) => (
                  <span
                    key={d.device_id}
                    className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-emerald-500/30"
                  >
                    {d.device_id} ({d.protocol})
                  </span>
                ))}
              </div>
            )}
            {importResult.skipped.length > 0 && (
              <div className="pl-6 text-[11px] text-amber-700 dark:text-amber-300">
                Skipped ({importResult.skipped.length}):{' '}
                <code>{importResult.skipped.join(', ')}</code>
              </div>
            )}
          </div>
        )}

        {mode === 'upload' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor={fileInputId}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Choose Local File (<code>.json</code> / <code>.yaml</code>)
                </label>
                <input
                  ref={fileInputRef}
                  id={fileInputId}
                  aria-label="Select device config file"
                  type="file"
                  accept=".json,.yaml,.yml"
                  onChange={handleFileChange}
                  className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-100 dark:file:bg-slate-800 file:text-slate-700 dark:file:text-slate-200 hover:file:bg-slate-200 dark:hover:file:bg-slate-700 cursor-pointer"
                />
              </div>

              <div>
                <label
                  htmlFor={filenameInputId}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Filename Format Hint
                </label>
                <input
                  id={filenameInputId}
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder="testing_env.json or devices.yaml"
                  className="w-full px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor={contentInputId}
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Config Content (JSON or YAML)
              </label>
              <textarea
                id={contentInputId}
                aria-label="Device Config Content"
                rows={8}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={`{\n  "leaf-01": {\n    "credentials": { "user": "admin", "password": "secret" },\n    "protocols": { "gnmi": "172.20.20.2:57400", "netconf": "172.20.20.2:830" }\n  }\n}`}
                className="w-full p-3 rounded-xl bg-term text-term-text term-surface border border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Supports <code>testing_env.json</code> (per-device{' '}
                <code>credentials</code> / <code>protocols</code> blocks) and CLI
                YAML manifests with top-level <code>devices:</code>. Uploaded
                credentials are kept only in FastAPI memory and never cached in
                browser storage.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label
                htmlFor={serverPathInputId}
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Server-Accessible Config File Path
              </label>
              <input
                id={serverPathInputId}
                aria-label="Server File Path"
                type="text"
                value={serverFilePath}
                onChange={(e) => setServerFilePath(e.target.value)}
                placeholder="tests/testing_env.json"
                className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Requires <code>NETMGMT_ALLOW_CLIENT_PATHS=true</code> on the FastAPI
              server. Relative paths resolve from the backend working directory.
            </p>
          </div>
        )}

        <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={replaceExisting}
            onChange={(e) => setReplaceExisting(e.target.checked)}
            className="rounded accent-cyan-600"
          />
          <span>Overwrite / replace devices with matching IDs</span>
        </label>

        <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold transition-colors"
          >
            {importResult ? 'Done' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={importMutation.isPending}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {importMutation.isPending ? 'Importing...' : 'Import Devices'}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}

