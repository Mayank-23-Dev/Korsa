import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  X,
  Send,
  Square,
  Sparkles,
  MessageCircleQuestion,
  BookmarkPlus,
  Check,
  RotateCcw,
  ArrowUpRight,
  AlertTriangle,
  Quote,
} from 'lucide-react';
import { getStudyAPI } from '@/lib/studyApiClient';
import { normalizeStudyMarkdown, rehypeLiteralBr } from '@/utils/citationParser';
import type { AgyStreamPayload, ChatMessage } from '@/types/study';

export interface DoubtTarget {
  selectedText: string;
  sourceLabel?: string;
}

interface DoubtChatOverlayProps {
  target: DoubtTarget | null;
  projectId?: string;
  projectRoot?: string;
  extraDirs?: string[];
  model?: string;
  onClose: () => void;
  onSaveToNotes?: (text: string, topicTitle?: string) => void;
  onContinueInMainChat?: (prompt: string) => void;
  onOpenAiSettings?: () => void;
}

const QUICK_DOUBT_PROMPTS = [
  { label: 'Explain simply', prompt: 'Explain what this selected part means in simple, intuitive terms.' },
  { label: 'Intuition & analogy', prompt: 'Give me an intuitive real-world analogy and core mental model for this.' },
  { label: 'Step-by-step why?', prompt: 'Walk through why this holds step-by-step and what happens at each stage.' },
  { label: 'Exam / numerical example', prompt: 'Show a concrete small example or numerical trace demonstrating this exact point.' },
];

interface DoubtMessageItemProps {
  m: ChatMessage;
  selectedText: string;
  sourceLabel?: string;
  onSaveToNotes?: (text: string, topicTitle?: string) => void;
  onOpenAiSettings?: () => void;
}

const DoubtMessageItem = React.memo<DoubtMessageItemProps>(
  ({ m, selectedText, sourceLabel, onSaveToNotes, onOpenAiSettings }) => {
    const [justSaved, setJustSaved] = useState(false);

    const rendered = useMemo(() => {
      if (!m.content) return null;
      return (
        <div className="study-prose text-xs sm:text-[13px]">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeLiteralBr, [rehypeKatex, { strict: false }]]}
          >
            {normalizeStudyMarkdown(m.content)}
          </ReactMarkdown>
        </div>
      );
    }, [m.content]);

    return (
      <div
        className={`rounded-xl border p-3.5 ${
          m.role === 'user'
            ? 'ml-6 border-[#4f7cff]/35 bg-[#1b2234]/75 text-white'
            : 'border-white/[0.08] bg-[#0e1015]/95 text-[#e7e5e4]'
        }`}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px]">
          <span className="font-semibold text-[#9ca3af]">
            {m.role === 'user' ? 'Your Doubt' : 'Korsa Doubt Helper'}
          </span>
          {m.role === 'assistant' && !m.streaming && m.content.trim() && onSaveToNotes && (
            <button
              type="button"
              onClick={() => {
                onSaveToNotes(
                  `### Doubt: ${selectedText.slice(0, 80)}${selectedText.length > 80 ? '…' : ''}\n\n${m.content}`,
                  sourceLabel,
                );
                setJustSaved(true);
                window.setTimeout(() => setJustSaved(false), 1800);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-[#fbbf24] hover:bg-white/[0.08]"
            >
              {justSaved ? (
                <>
                  <Check className="h-3 w-3 text-[#34d399]" />
                  <span className="text-[#34d399]">Saved</span>
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3 w-3" />
                  <span>Save Note</span>
                </>
              )}
            </button>
          )}
        </div>

        {m.error && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-red-500/35 bg-red-500/10 p-2.5 text-xs text-red-300">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
              <span>{m.error}</span>
            </div>
            {onOpenAiSettings && (
              <button
                type="button"
                onClick={onOpenAiSettings}
                className="shrink-0 rounded-md border border-[#4f7cff]/40 bg-[#4f7cff]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#93c5fd] hover:bg-[#4f7cff]/30"
              >
                AI Keys
              </button>
            )}
          </div>
        )}

        {rendered ? (
          rendered
        ) : m.streaming ? (
          <div className="inline-flex items-center gap-2 text-xs text-[#93c5fd]">
            <span className="flex gap-1">
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
              <span className="typing-dot typing-dot-2 h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
              <span className="typing-dot typing-dot-3 h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
            </span>
            <span>Clarifying…</span>
          </div>
        ) : null}
      </div>
    );
  },
);
DoubtMessageItem.displayName = 'DoubtMessageItem';

export const DoubtChatOverlay: React.FC<DoubtChatOverlayProps> = ({
  target,
  projectId,
  projectRoot,
  extraDirs = [],
  model,
  onClose,
  onSaveToNotes,
  onContinueInMainChat,
  onOpenAiSettings,
}) => {
  const [doubtSessionKey, setDoubtSessionKey] = useState(() => crypto.randomUUID().slice(0, 8));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [isStreaming, setIsStreaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const sessionId = useMemo(
    () => `doubt-${projectId || 'local'}-${doubtSessionKey}`,
    [projectId, doubtSessionKey],
  );
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  // Reset thread cleanly whenever a new text selection opens the doubt overlay
  useEffect(() => {
    if (!target) return;
    setDoubtSessionKey(crypto.randomUUID().slice(0, 8));
    setMessages([]);
    setConversationId(undefined);
    setIsStreaming(false);
    setDraft('');
    setQuoteExpanded(false);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(id);
  }, [target?.selectedText, target?.sourceLabel]);

  // Subscribe only to stream events belonging to this isolated doubt overlay session
  useEffect(() => {
    if (!target) return;
    const unsub = getStudyAPI().agy.onStreamEvent((payload: AgyStreamPayload) => {
      if (payload.sessionId !== sessionIdRef.current) return;

      if (payload.conversationId) {
        setConversationId(payload.conversationId);
      }

      if (payload.event === 'step_update') {
        const isText = payload.stepType === 'agent_response' || payload.stepType === 'TEXT';
        if (isText && payload.textDelta) {
          setMessages((prev) => {
            if (prev.length === 0) return prev;
            const next = [...prev];
            const lastIdx = next.length - 1;
            if (next[lastIdx].role !== 'assistant') return prev;
            next[lastIdx] = {
              ...next[lastIdx],
              content: (next[lastIdx].content || '') + payload.textDelta,
            };
            return next;
          });
        }
      } else if (payload.event === 'result') {
        const isFailureStatus =
          Boolean(payload.status) && payload.status!.toUpperCase() !== 'SUCCESS';
        setIsStreaming(false);
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const next = [...prev];
          const lastIdx = next.length - 1;
          if (next[lastIdx].role !== 'assistant') return prev;
          next[lastIdx] = {
            ...next[lastIdx],
            streaming: false,
            content:
              payload.response && payload.response.trim().length > (next[lastIdx].content?.length ?? 0)
                ? payload.response
                : next[lastIdx].content,
            error: isFailureStatus ? payload.error || payload.status : payload.error,
          };
          return next;
        });
      } else if (payload.event === 'error' || payload.event === 'exit') {
        setIsStreaming(false);
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const next = [...prev];
          const lastIdx = next.length - 1;
          if (next[lastIdx].role !== 'assistant') return prev;
          if (payload.event === 'exit' && (next[lastIdx].content || next[lastIdx].error)) {
            next[lastIdx] = { ...next[lastIdx], streaming: false };
            return next;
          }
          next[lastIdx] = {
            ...next[lastIdx],
            streaming: false,
            error: payload.error || 'Doubt helper session interrupted.',
          };
          return next;
        });
      }
    });
    return () => {
      unsub();
    };
  }, [target]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isStreaming]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target) return null;

  const sendDoubtQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isStreaming) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };
    const assistantPlaceholder: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      streaming: true,
    };

    const isFirst = messages.length === 0;
    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setDraft('');
    setIsStreaming(true);

    const historySummary =
      !isFirst && !conversationId
        ? messages
            .slice(-6)
            .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content.slice(0, 600)}`)
            .join('\n')
        : '';

    const compiledPrompt = [
      'You are Korsa Doubt Clarifier — a sharp, clear tutor focused ONLY on resolving the student’s confusion around a specific highlighted excerpt.',
      'Be direct, intuitive, and concise. Put formulas/steps in display math (`$$...$$` or `$$\\begin{aligned}...\\end{aligned}$$` with one step per line) rather than cramping multi-step equations inline, and highlight final results cleanly.',
      target.sourceLabel ? `Source context: ${target.sourceLabel}` : '',
      `Highlighted excerpt:\n"""\n${target.selectedText}\n"""`,
      historySummary ? `Recent doubt thread context:\n${historySummary}` : '',
      `Student question: ${trimmed}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await getStudyAPI().agy.sendTurn({
      sessionId: sessionIdRef.current,
      prompt: compiledPrompt,
      projectRoot: projectRoot || '.',
      extraDirs,
      model: model || undefined,
      resumeConversationId: conversationId,
    });

    if (!res.ok) {
      setIsStreaming(false);
      setMessages((prev) => {
        const next = [...prev];
        const lastIdx = next.length - 1;
        if (lastIdx >= 0 && next[lastIdx].role === 'assistant') {
          next[lastIdx] = {
            ...next[lastIdx],
            streaming: false,
            error: res.error || 'Could not reach AI engine for doubt clarification.',
          };
        }
        return next;
      });
    }
  };

  const handleStop = () => {
    getStudyAPI().agy.stopSession(sessionIdRef.current).catch(() => {});
    setIsStreaming(false);
    setMessages((prev) =>
      prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)),
    );
  };

  const handleReset = () => {
    if (isStreaming) handleStop();
    setDoubtSessionKey(crypto.randomUUID().slice(0, 8));
    setMessages([]);
    setConversationId(undefined);
  };

  const excerptPreview =
    !quoteExpanded && target.selectedText.length > 220
      ? `${target.selectedText.slice(0, 220)}…`
      : target.selectedText;

  return (
    <div
      data-doubt-overlay="true"
      className="titlebar-no-drag fixed inset-0 z-[70] flex items-end justify-center bg-black/80 p-0 sm:items-center sm:p-4 md:top-[52px]"
      onClick={onClose}
    >
      <div
        className="animate-scale-in flex h-[86dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-white/[0.12] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.07)] sm:h-auto sm:max-h-[85vh] sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#14161b] px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#4f7cff]/35 bg-[#4f7cff]/15">
              <MessageCircleQuestion className="h-3.5 w-3.5 text-[#6094ff]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-[14px] font-semibold tracking-tight text-white">
                  Doubt Clarifier
                </h3>
                {target.sourceLabel && (
                  <span className="hidden max-w-[190px] truncate rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-[#9ca3af] sm:inline">
                    {target.sourceLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 text-[11px] font-medium text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
                title="Clear doubt messages & start fresh"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            )}
            {onContinueInMainChat && (
              <button
                type="button"
                onClick={() => {
                  const lastReply = [...messages]
                    .reverse()
                    .find((m) => m.role === 'assistant' && m.content.trim())?.content;
                  const summaryPrompt = lastReply
                    ? `Regarding this excerpt ("${target.selectedText.slice(0, 180)}"), let's continue in our main lesson after clarifying:\n\n${lastReply.slice(0, 400)}`
                    : `I have a doubt about this excerpt (${target.sourceLabel || 'study material'}):\n> ${target.selectedText}`;
                  onContinueInMainChat(summaryPrompt);
                  onClose();
                }}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 text-[11px] font-medium text-[#93c5fd] transition hover:border-[#4f7cff]/40 hover:bg-[#4f7cff]/15"
                title="Send this excerpt to main Mentor Chat"
              >
                <ArrowUpRight className="h-3 w-3" />
                <span className="hidden sm:inline">Main Chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.2] hover:text-white"
              title="Close (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {/* Quoted Selection */}
          <div className="rounded-xl border border-[#4f7cff]/30 bg-[#4f7cff]/[0.07] p-3">
            <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[#7aa8ff]">
              <span className="inline-flex items-center gap-1.5">
                <Quote className="h-3 w-3" />
                <span>Selected Excerpt {target.sourceLabel ? `• ${target.sourceLabel}` : ''}</span>
              </span>
              {target.selectedText.length > 220 && (
                <button
                  type="button"
                  onClick={() => setQuoteExpanded((v) => !v)}
                  className="font-sans text-[10.5px] font-medium normal-case text-[#93c5fd] hover:underline"
                >
                  {quoteExpanded ? 'Show less' : 'Show full'}
                </button>
              )}
            </div>
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#e7e5e4]">
              {excerptPreview}
            </p>
          </div>

          {messages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] p-4 text-center">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7aa8ff]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ask anything about the highlighted text</span>
              </div>
              <p className="mt-1 text-[11.5px] text-[#9ca3af]">
                Pick a quick prompt below or type your specific question — your main study chat stays untouched.
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {QUICK_DOUBT_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    onClick={() => void sendDoubtQuestion(qp.prompt)}
                    className="rounded-full border border-white/[0.1] bg-[#161922] px-3 py-1.5 text-[11.5px] font-medium text-[#e4e4e7] transition hover:border-[#4f7cff]/55 hover:bg-[#4f7cff]/15 hover:text-white active:scale-[0.97]"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {messages.map((m) => (
                <DoubtMessageItem
                  key={m.id}
                  m={m}
                  selectedText={target.selectedText}
                  sourceLabel={target.sourceLabel}
                  onSaveToNotes={onSaveToNotes}
                  onOpenAiSettings={onOpenAiSettings}
                />
              ))}
            </div>
          )}
        </div>

        {/* Follow-up Quick Pills + Composer */}
        <div className="shrink-0 space-y-2 border-t border-white/[0.08] bg-[#14161b]/95 p-3">
          {messages.length > 0 && (
            <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5">
              {QUICK_DOUBT_PROMPTS.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => void sendDoubtQuestion(qp.prompt)}
                  className="shrink-0 rounded-full border border-white/[0.08] bg-[#0e1015] px-2.5 py-1 text-[10.5px] font-medium text-[#d4d4d8] transition hover:border-[#4f7cff]/55 hover:text-white disabled:opacity-40"
                >
                  {qp.label}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendDoubtQuestion(draft);
            }}
            className="flex items-end gap-2"
          >
            <textarea
              ref={inputRef}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendDoubtQuestion(draft);
                }
              }}
              placeholder="Ask your doubt around this text..."
              className="max-h-28 min-h-[42px] flex-1 resize-y rounded-xl border border-white/[0.1] bg-[#0c0d11] px-3 py-2 text-xs text-white placeholder-[#6b7280] transition focus:border-[#4f7cff] focus:ring-2 focus:ring-[#4f7cff]/20 focus:outline-none sm:text-[13px]"
            />

            {isStreaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="flex h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 px-3.5 text-xs font-semibold text-red-300 hover:bg-red-500/25"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!draft.trim()}
                className="flex h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_2px_12px_rgba(50,88,216,0.4)] transition hover:brightness-110 disabled:opacity-40 disabled:shadow-none"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Ask</span>
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};

interface SelectionAskDoubtFloaterProps {
  disabled?: boolean;
  onAskDoubt: (target: DoubtTarget) => void;
}

export const SelectionAskDoubtFloater: React.FC<SelectionAskDoubtFloaterProps> = ({
  disabled,
  onAskDoubt,
}) => {
  const [floater, setFloater] = useState<{
    left: number;
    top: number;
    target: DoubtTarget;
  } | null>(null);

  useEffect(() => {
    if (disabled) {
      setFloater(null);
      return;
    }

    let timer: number | null = null;

    const evaluateSelection = () => {
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          (activeEl as HTMLElement).isContentEditable)
      ) {
        setFloater(null);
        return;
      }

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setFloater(null);
        return;
      }

      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (text.length < 2) {
        setFloater(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const container = range.commonAncestorContainer;
      const el =
        container.nodeType === Node.ELEMENT_NODE
          ? (container as Element)
          : container.parentElement;
      if (!el) {
        setFloater(null);
        return;
      }

      if (el.closest('[data-doubt-overlay="true"]')) {
        setFloater(null);
        return;
      }

      const studyContainer = el.closest('[data-doubt-source]') as HTMLElement | null;
      if (!studyContainer) {
        setFloater(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setFloater(null);
        return;
      }

      const isCoarseTouch = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
      const clampedLeft = Math.min(
        Math.max(rect.left + rect.width / 2, 82),
        window.innerWidth - 82,
      );

      let top: number;
      if (isCoarseTouch) {
        const below = rect.bottom + 12;
        top = below + 44 < window.innerHeight - 64 ? below : Math.max(64, rect.top - 48);
      } else {
        const above = rect.top - 46;
        top = above >= 60 ? above : Math.min(window.innerHeight - 52, rect.bottom + 10);
      }

      const sourceLabel = studyContainer.dataset.doubtSource || 'Study Excerpt';
      setFloater({
        left: clampedLeft,
        top,
        target: {
          selectedText: text.slice(0, 1500),
          sourceLabel,
        },
      });
    };

    const scheduleEval = (delay = 90) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(evaluateSelection, delay);
    };

    const onSelectionChange = () => scheduleEval(140);
    const onScrollEval = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setFloater((prev) => (prev ? null : prev));
        return;
      }
      scheduleEval(140);
    };
    const onPointerRelease = () => scheduleEval(50);

    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('mouseup', onPointerRelease);
    document.addEventListener('touchend', onPointerRelease, { passive: true });
    window.addEventListener('scroll', onScrollEval, true);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('mouseup', onPointerRelease);
      document.removeEventListener('touchend', onPointerRelease);
      window.removeEventListener('scroll', onScrollEval, true);
    };
  }, [disabled]);

  if (!floater) return null;

  return (
    <div
      style={{ left: `${floater.left}px`, top: `${floater.top}px` }}
      className="fixed z-[70] -translate-x-1/2"
      onMouseDown={(e) => {
        // Keep current selection alive until click triggers
        e.preventDefault();
        e.stopPropagation();
      }}
      onTouchStart={(e) => {
        e.stopPropagation();
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          const chosen = floater.target;
          setFloater(null);
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            // ignore
          }
          onAskDoubt(chosen);
        }}
        className="animate-scale-in inline-flex items-center gap-1.5 rounded-full border border-[#4f7cff]/60 bg-[#121622] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_8px_28px_rgba(0,0,0,0.65),0_0_0_1px_rgba(79,124,255,0.28)] transition hover:border-[#6094ff] hover:bg-[#1a2236] active:scale-[0.96]"
      >
        <MessageCircleQuestion className="h-3.5 w-3.5 text-[#6094ff]" />
        <span>Ask Doubt</span>
      </button>
    </div>
  );
};
