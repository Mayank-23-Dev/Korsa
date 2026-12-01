import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  FileText,
  Layers,
  ListTree,
  Bookmark,
  Sparkles,
  Heading,
  X,
} from 'lucide-react';
import type {
  FileNode,
  FlashcardItem,
  ReaderAnnotation,
  SourceIndex,
  StudyTopicNode,
} from '@/types/study';
import { searchWorkspace, type GlobalSearchHit } from '@/utils/globalSearch';

interface GlobalSearchModalProps {
  isOpen: boolean;
  tree: FileNode[];
  excludedPaths: string[];
  sourceIndex: SourceIndex | null;
  roadmap: StudyTopicNode[];
  flashcards: FlashcardItem[];
  annotations: ReaderAnnotation[];
  onClose: () => void;
  onSelectHit: (hit: GlobalSearchHit) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  tree,
  excludedPaths,
  sourceIndex,
  roadmap,
  flashcards,
  annotations,
  onClose,
  onSelectHit,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIdx(0);
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [isOpen]);

  const hits = useMemo(
    () =>
      isOpen
        ? searchWorkspace({
            query,
            tree,
            excludedPaths,
            sourceIndex,
            roadmap,
            flashcards,
            annotations,
          })
        : [],
    [isOpen, query, tree, excludedPaths, sourceIndex, roadmap, flashcards, annotations],
  );

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!isOpen) return null;

  const renderIcon = (kind: GlobalSearchHit['kind']) => {
    switch (kind) {
      case 'diagram':
        return <Layers className="h-3.5 w-3.5 text-[#f07850]" />;
      case 'topic':
        return <ListTree className="h-3.5 w-3.5 text-[#38bdf8]" />;
      case 'bookmark':
        return <Bookmark className="h-3.5 w-3.5 text-[#f59e0b]" />;
      case 'flashcard':
        return <Sparkles className="h-3.5 w-3.5 text-[#10b981]" />;
      case 'heading':
        return <Heading className="h-3.5 w-3.5 text-[#38bdf8]" />;
      default:
        return <FileText className="h-3.5 w-3.5 text-[#a1a1aa]" />;
    }
  };

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-start justify-center bg-black/72 px-3 pt-10 backdrop-blur-md sm:px-4 sm:pt-14"
      onClick={onClose}
    >
      <div
        className="animate-scale-in w-full max-w-2xl overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-[54px] items-center gap-3 border-b border-white/[0.07] bg-[#14161b] px-4">
          <Search className="h-4 w-4 shrink-0 text-[#6094ff]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => (hits.length > 0 ? (i + 1) % hits.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => (hits.length > 0 ? (i - 1 + hits.length) % hits.length : 0));
              } else if (e.key === 'Enter' && hits[activeIdx]) {
                e.preventDefault();
                onSelectHit(hits[activeIdx]);
                onClose();
              }
            }}
            placeholder="Search PDFs, headings, diagrams, topics, flashcards, OCR text..."
            className="flex-1 bg-transparent font-sans text-sm text-white placeholder-[#71717a] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2.5">
          {hits.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#71717a]">
              No matches found in workspace.
            </div>
          ) : (
            <div className="space-y-1">
              {hits.map((hit, i) => (
                <button
                  key={hit.id}
                  type="button"
                  onClick={() => {
                    onSelectHit(hit);
                    onClose();
                  }}
                  onMouseEnter={() => setActiveIdx(i)}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                    i === activeIdx
                      ? 'border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'border-transparent text-stone-300 hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04]">
                    {renderIcon(hit.kind)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-white">{hit.title}</div>
                    <div className="mt-0.5 truncate font-sans text-[11px] text-[#71717a]">{hit.subtitle}</div>
                  </div>
                  <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wider text-[#9ca3af]">
                    {hit.kind}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] bg-[#14161b] px-4 py-2.5 font-sans text-[11px] font-medium text-[#71717a]">
          <span>Up / Down Navigate • Enter Open • Esc Close</span>
          <span className="rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-[#9ca3af]">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
