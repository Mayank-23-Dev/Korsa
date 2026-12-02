import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  X,
  RotateCw,
  Plus,
  Sparkles,
  Trash2,
  Layers,
  Download,
} from 'lucide-react';
import type { FlashcardItem } from '@/types/study';
import { normalizeStudyMarkdown, rehypeLiteralBr } from '@/utils/citationParser';
import { createFlashcard, isCardDue, sm2Schedule, type ReviewRating } from '@/utils/flashcards';

interface FlashcardDeckModalProps {
  isOpen: boolean;
  cards: FlashcardItem[];
  onClose: () => void;
  onUpdateCards: (next: FlashcardItem[]) => void;
  onExtractFromChats: () => number;
  onGenerateWithAI: () => void;
}

export const FlashcardDeckModal: React.FC<FlashcardDeckModalProps> = ({
  isOpen,
  cards,
  onClose,
  onUpdateCards,
  onExtractFromChats,
  onGenerateWithAI,
}) => {
  const [filterMode, setFilterMode] = useState<'due' | 'all'>('due');
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [frontDraft, setFrontDraft] = useState('');
  const [backDraft, setBackDraft] = useState('');
  const [topicDraft, setTopicDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const dueCards = useMemo(() => cards.filter((c) => isCardDue(c)), [cards]);
  const deck = filterMode === 'due' ? dueCards : cards;
  const safeIdx = deck.length > 0 ? idx % deck.length : 0;
  const current = deck[safeIdx] ?? null;

  if (!isOpen) return null;

  const handleRate = (rating: ReviewRating) => {
    if (!current) return;
    const updatedCard = sm2Schedule(current, rating);
    const nextCards = cards.map((c) => (c.id === current.id ? updatedCard : c));
    onUpdateCards(nextCards);
    setFlipped(false);
    setIdx((i) => (deck.length <= 1 ? 0 : (i + 1) % Math.max(1, deck.length - (filterMode === 'due' && rating !== 'again' ? 1 : 0))));
  };

  const handleAddCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!frontDraft.trim() || !backDraft.trim()) return;
    const card = createFlashcard(frontDraft, backDraft, topicDraft || 'Manual');
    onUpdateCards([card, ...cards]);
    setFrontDraft('');
    setBackDraft('');
    setTopicDraft('');
    setShowAdd(false);
    setIdx(0);
    setFlipped(false);
  };

  const handleExtract = () => {
    const added = onExtractFromChats();
    setNotice(added > 0 ? `Added ${added} new flashcard(s) from your derived Standard Answers.` : 'No new Standard Answers found to extract yet.');
  };

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/72 p-3 backdrop-blur-md sm:p-5"
      onClick={onClose}
    >
      <div
        className="animate-scale-in flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.07] bg-[#14161b] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              <Layers className="h-3.5 w-3.5 text-[#34d399]" />
            </div>
            <h3 className="font-display text-[15px] font-semibold tracking-tight text-white">
              Active Recall Flashcards
            </h3>
            <span className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-[#9ca3af]">
              {dueCards.length} due / {cards.length} total
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExtract}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
              title="Auto-create flashcards from derived Standard Answers in your chats"
            >
              <Download className="h-3.5 w-3.5 text-[#34d399]" />
              <span>From Chats</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onGenerateWithAI();
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] px-2.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition hover:border-[#4f7cff]/50"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#6094ff]" />
              <span>AI Generate</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Filter & Notice */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-2.5 text-xs">
          <div className="flex rounded-xl border border-white/[0.08] bg-[#0c0d11] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => {
                setFilterMode('due');
                setIdx(0);
                setFlipped(false);
              }}
              className={`rounded-lg px-3 py-1 font-medium transition ${
                filterMode === 'due'
                  ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              Due Today ({dueCards.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterMode('all');
                setIdx(0);
                setFlipped(false);
              }}
              className={`rounded-lg px-3 py-1 font-medium transition ${
                filterMode === 'all'
                  ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              All Cards ({cards.length})
            </button>
          </div>

          {current && (
            <button
              type="button"
              onClick={() => {
                onUpdateCards(cards.filter((c) => c.id !== current.id));
                setFlipped(false);
                setIdx(0);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#71717a] transition hover:bg-red-500/10 hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete card</span>
            </button>
          )}
        </div>

        {notice && (
          <div className="border-b border-emerald-500/25 bg-emerald-500/10 px-5 py-2 text-xs text-[#34d399]">
            {notice}
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {showAdd ? (
            <form onSubmit={handleAddCard} className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
              <input
                value={topicDraft}
                onChange={(e) => setTopicDraft(e.target.value)}
                placeholder="Topic / Unit (optional)"
                className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff]/60 focus:outline-none"
              />
              <textarea
                rows={2}
                value={frontDraft}
                onChange={(e) => setFrontDraft(e.target.value)}
                placeholder="Question / Prompt (supports Markdown & $LaTeX$)"
                className="w-full rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff]/60 focus:outline-none"
              />
              <textarea
                rows={4}
                value={backDraft}
                onChange={(e) => setBackDraft(e.target.value)}
                placeholder="Standard Answer / Key Points"
                className="w-full rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff]/60 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="h-8 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3.5 text-xs font-medium text-[#9ca3af] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-8 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:brightness-110"
                >
                  Save Flashcard
                </button>
              </div>
            </form>
          ) : current ? (
            <div className="space-y-4">
              <div
                onClick={() => setFlipped((f) => !f)}
                className="min-h-[240px] cursor-pointer rounded-2xl border border-white/[0.09] bg-white/[0.03] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition hover:border-white/[0.18] hover:bg-white/[0.04]"
              >
                <div className="mb-4 flex items-center justify-between font-sans text-xs text-[#71717a]">
                  <span className="rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-0.5 font-medium text-[#7aa8ff]">
                    {current.topicTitle}
                  </span>
                  <span className="font-medium tabular-nums">
                    {flipped ? 'Answer' : 'Question'} • Card {safeIdx + 1}/{deck.length}
                  </span>
                </div>

                <div className="study-prose text-sm">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkMath]}
                    rehypePlugins={[rehypeLiteralBr, [rehypeKatex, { strict: false }]]}
                  >
                    {normalizeStudyMarkdown(flipped ? current.back : current.front)}
                  </ReactMarkdown>
                </div>

                <div className="mt-6 flex items-center justify-center gap-1.5 font-sans text-xs text-[#71717a]">
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>Click card to flip</span>
                </div>
              </div>

              {flipped ? (
                <div className="grid grid-cols-4 gap-2">
                  {[
                    { key: 'again' as const, label: 'Again', sub: '10m', cls: 'border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500/20' },
                    { key: 'hard' as const, label: 'Hard', sub: '1d', cls: 'border-[#f59e0b]/35 bg-[#f59e0b]/10 text-[#fbbf24] hover:bg-[#f59e0b]/20' },
                    { key: 'good' as const, label: 'Good', sub: `${Math.max(1, current.intervalDays || 1)}d`, cls: 'border-[#4f7cff]/40 bg-[#4f7cff]/15 text-[#93b7ff] hover:bg-[#4f7cff]/25' },
                    { key: 'easy' as const, label: 'Easy', sub: `${Math.max(3, Math.round((current.intervalDays || 1) * current.easeFactor))}d`, cls: 'border-emerald-500/35 bg-emerald-500/12 text-[#34d399] hover:bg-emerald-500/20' },
                  ].map((btn) => (
                    <button
                      key={btn.key}
                      type="button"
                      onClick={() => handleRate(btn.key)}
                      className={`rounded-xl border px-3 py-2 text-center transition ${btn.cls}`}
                    >
                      <div className="text-xs font-semibold">{btn.label}</div>
                      <div className="font-sans text-[11px] tabular-nums opacity-80">{btn.sub}</div>
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setFlipped(true)}
                  className="h-10 w-full rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition hover:brightness-110"
                >
                  Reveal Answer
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-white/[0.08] bg-white/[0.02] p-8 text-center">
              <p className="text-sm font-medium text-white">
                {cards.length === 0
                  ? 'No flashcards yet.'
                  : 'All due cards reviewed for today!'}
              </p>
              <p className="mt-1.5 text-xs text-[#9ca3af]">
                Click <strong>From Chats</strong> to extract Standard Answers, <strong>AI Generate</strong> to create cards from active notes, or <strong>New</strong> to add manually.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
