import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  LogIn,
  LogOut,
  RefreshCw,
  Terminal,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { CliAccountStatus } from '@/types/study';
import { getStudyAPI } from '@/lib/studyApiClient';

interface CliAccountModalProps {
  isOpen: boolean;
  status: CliAccountStatus | null;
  onStatusUpdated: (next: CliAccountStatus) => void;
  onClose: () => void;
}

export const CliAccountModal: React.FC<CliAccountModalProps> = ({
  isOpen,
  status,
  onStatusUpdated,
  onClose,
}) => {
  const [labelDraft, setLabelDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLabelDraft(status?.accountLabel ?? '');
      setNotice(null);
    }
  }, [isOpen, status?.accountLabel]);

  if (!isOpen) return null;

  const refresh = async (force = true) => {
    setBusy(true);
    try {
      const next = await getStudyAPI().cliAccount.getStatus(force);
      onStatusUpdated(next);
      setNotice(next.message || 'CLI status refreshed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const next = await getStudyAPI().cliAccount.setLabel(labelDraft);
      onStatusUpdated(next);
      setNotice('Saved account display label.');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchOrLogin = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await getStudyAPI().cliAccount.openLogin();
      setNotice(res.message || 'Opened interactive agy CLI terminal.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const next = await getStudyAPI().cliAccount.logout();
      onStatusUpdated(next);
      setNotice('Sent /logout to agy CLI and refreshed session status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-md sm:p-5"
      onClick={onClose}
    >
      <div
        className="animate-scale-in flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#14161b] px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              <Terminal className="h-3.5 w-3.5 text-[#6094ff]" />
            </div>
            <h3 className="font-display text-[15px] font-semibold tracking-tight text-white">
              CLI Account (`agy`)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* Status Summary Card */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-10 w-10 items-center justify-center rounded-xl border ${
                  status?.signedIn
                    ? 'border-emerald-500/30 bg-emerald-500/12 text-[#34d399]'
                    : 'border-amber-500/30 bg-amber-500/12 text-[#fbbf24]'
                }`}
              >
                {status?.signedIn ? <UserCheck className="h-5 w-5" /> : <UserX className="h-5 w-5" />}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">
                    {status?.accountLabel || (status?.signedIn ? 'Signed In to agy' : 'Not Signed In')}
                  </span>
                  {status?.version && (
                    <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10.5px] font-medium tabular-nums text-[#9ca3af]">
                      v{status.version}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-[#9ca3af]">
                  {status?.message || 'Checking CLI authentication...'}
                </div>
                {status?.gcpProject && (
                  <div className="mt-0.5 text-[11px] text-[#71717a]">
                    Project: {status.gcpProject}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => void refresh(true)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white disabled:opacity-40"
              title="Refresh CLI status"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin text-[#6094ff]' : ''}`} />
            </button>
          </div>

          {/* Friendly Account Display Name */}
          <form onSubmit={handleSaveLabel} className="space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
            <label className="block text-xs font-medium text-stone-200">
              Topbar Account Tag (Optional)
            </label>
            <div className="flex gap-2">
              <input
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                placeholder="e.g. shireesh@gmail.com (Pro)"
                className="h-9 flex-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3.5 text-xs font-medium text-white hover:bg-white/[0.09] disabled:opacity-50"
              >
                Save Tag
              </button>
            </div>
          </form>

          {notice && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-[#34d399]">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* Switch / Login / Logout Actions */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleSwitchOrLogin}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition hover:brightness-110 disabled:opacity-50"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>{status?.signedIn ? 'Switch / Open CLI Login' : 'Sign In via agy CLI'}</span>
            </button>

            <button
              type="button"
              disabled={busy || !status?.installed}
              onClick={handleLogout}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-40"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Logout CLI</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
