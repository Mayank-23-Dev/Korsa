import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Laptop,
  Server,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { AiEngineType, AiProviderConfig } from '@/types/study';
import { GEMINI_PRESET_MODELS, OPENAI_COMPAT_PRESETS } from '@/lib/aiStreamClient';
import { getStudyAPI, isElectronDesktop } from '@/lib/studyApiClient';

interface AiEngineSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigSaved: (cfg: AiProviderConfig) => void;
}

export const AiEngineSettingsModal: React.FC<AiEngineSettingsModalProps> = ({
  isOpen,
  onClose,
  onConfigSaved,
}) => {
  const isDesktop = isElectronDesktop();
  const [cfg, setCfg] = useState<AiProviderConfig>({
    activeEngine: isDesktop ? 'agy' : 'gemini',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    openaiBaseUrl: 'https://api.groq.com/openai/v1',
    openaiApiKey: '',
    openaiModel: 'llama-3.3-70b-versatile',
    shareKeysWithPhone: true,
  });
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    models?: string[];
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTestResult(null);
    getStudyAPI()
      .aiSettings.get()
      .then((loaded) => setCfg(loaded))
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const setEngine = (activeEngine: AiEngineType) => {
    setTestResult(null);
    setCfg((c) => ({ ...c, activeEngine }));
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await getStudyAPI().aiSettings.test(cfg);
      setTestResult({ ok: res.ok, message: res.message, models: res.models });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await getStudyAPI().aiSettings.save(cfg);
      try {
        window.dispatchEvent(new CustomEvent('korsa-ai-config-changed', { detail: saved }));
      } catch {
        // ignore
      }
      onConfigSaved(saved);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-md sm:p-5"
      onClick={onClose}
    >
      <div
        className="animate-scale-in flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#14161b] px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              <Cpu className="h-3.5 w-3.5 text-[#6094ff]" />
            </div>
            <h3 className="font-display text-[15px] font-semibold tracking-tight text-white">
              AI Engine &amp; API Keys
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
          {/* Engine Switcher */}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-white/[0.08] bg-[#0d0e12] p-1">
            <button
              type="button"
              onClick={() => setEngine('agy')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                cfg.activeEngine === 'agy'
                  ? 'border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              <Laptop className="h-3.5 w-3.5 text-[#6094ff]" />
              <span>agy CLI</span>
            </button>
            <button
              type="button"
              onClick={() => setEngine('gemini')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                cfg.activeEngine === 'gemini'
                  ? 'border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-[#34d399]" />
              <span>Gemini API</span>
            </button>
            <button
              type="button"
              onClick={() => setEngine('openai-compat')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                cfg.activeEngine === 'openai-compat'
                  ? 'border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              <Server className="h-3.5 w-3.5 text-[#fbbf24]" />
              <span>Groq / Ollama</span>
            </button>
          </div>

          {cfg.activeEngine === 'agy' && (
            <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 text-xs text-[#9ca3af]">
              <div className="font-semibold text-white">Desktop Antigravity Engine (`agy CLI`)</div>
              <p className="leading-relaxed">
                Uses your signed-in Antigravity workspace quota with full disk tool access when your laptop is running.
                When using the Android app while your laptop is off, Korsa automatically uses your saved Gemini or Groq/OpenRouter key below.
              </p>
            </div>
          )}

          {cfg.activeEngine === 'gemini' && (
            <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <KeyRound className="h-3.5 w-3.5 text-[#34d399]" />
                <span>Google AI Studio / Gemini API Key</span>
              </div>
              <p className="text-[11px] leading-relaxed text-[#9ca3af]">
                Works both on Desktop (with local file-reading tools) and standalone on your Android phone even when your laptop is off. Note: Developer API keys (`aistudio.google.com`) are billed separately from consumer Gemini web subscriptions.
              </p>
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-[#9ca3af]">API Key (`AIza...`)</label>
                <input
                  type="password"
                  value={cfg.geminiApiKey}
                  onChange={(e) => setCfg((c) => ({ ...c, geminiApiKey: e.target.value }))}
                  placeholder="AIzaSy..."
                  className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-mono text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff] focus:outline-none"
                />
              </div>
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-[#9ca3af]">Gemini Model</label>
                <select
                  value={cfg.geminiModel}
                  onChange={(e) => setCfg((c) => ({ ...c, geminiModel: e.target.value }))}
                  className="h-9 w-full rounded-xl border border-white/[0.08] bg-[#16181f] px-3 text-xs text-white focus:border-[#4f7cff] focus:outline-none"
                >
                  {GEMINI_PRESET_MODELS.map((m) => (
                    <option key={m.slug} value={m.slug}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {cfg.activeEngine === 'openai-compat' && (
            <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
              <div className="flex flex-wrap gap-1.5">
                {OPENAI_COMPAT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setCfg((c) => ({
                        ...c,
                        openaiBaseUrl: p.baseUrl,
                        openaiModel: p.defaultModel,
                      }))
                    }
                    className="rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-stone-200 hover:border-[#4f7cff]/50 hover:text-white"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-[#9ca3af]">Base URL</label>
                <input
                  value={cfg.openaiBaseUrl}
                  onChange={(e) => setCfg((c) => ({ ...c, openaiBaseUrl: e.target.value }))}
                  placeholder="https://api.groq.com/openai/v1"
                  className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-mono text-xs text-white focus:border-[#4f7cff] focus:outline-none"
                />
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-[#9ca3af]">Model ID</label>
                  <input
                    value={cfg.openaiModel}
                    onChange={(e) => setCfg((c) => ({ ...c, openaiModel: e.target.value }))}
                    placeholder="llama-3.3-70b-versatile"
                    className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-mono text-xs text-white focus:border-[#4f7cff] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-[#9ca3af]">
                    API Key (blank for local Ollama)
                  </label>
                  <input
                    type="password"
                    value={cfg.openaiApiKey}
                    onChange={(e) => setCfg((c) => ({ ...c, openaiApiKey: e.target.value }))}
                    placeholder="gsk_... / sk-or-..."
                    className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-mono text-xs text-white focus:border-[#4f7cff] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {isDesktop && (
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-2.5 text-xs">
              <span className="text-stone-200">
                Share saved API keys with paired Android phones during QR sync (so phone chats work when laptop is off)
              </span>
              <input
                type="checkbox"
                checked={cfg.shareKeysWithPhone}
                onChange={(e) => setCfg((c) => ({ ...c, shareKeysWithPhone: e.target.checked }))}
                className="ml-3 h-4 w-4 accent-[#4f7cff]"
              />
            </label>
          )}

          {testResult && (
            <div
              className={`space-y-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                testResult.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-[#34d399]'
                  : 'border-red-500/35 bg-red-500/10 text-red-300'
              }`}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{testResult.message}</span>
              </div>
              {testResult.ok && testResult.models && testResult.models.length > 0 && cfg.activeEngine === 'openai-compat' && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {testResult.models.slice(0, 8).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setCfg((c) => ({ ...c, openaiModel: m }))}
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition ${
                        cfg.openaiModel === m
                          ? 'border-emerald-400/60 bg-emerald-500/20 text-white'
                          : 'border-white/[0.1] bg-[#0d0e12]/80 text-[#d4d4d8] hover:border-white/[0.25]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-white/[0.07] bg-[#14161b] px-5 py-3">
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs font-medium text-stone-200 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5 text-[#fbbf24]" />
            <span>{testing ? 'Testing...' : 'Test Connection'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3.5 text-xs font-medium text-[#9ca3af] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="h-8 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:brightness-110 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save & Apply'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
