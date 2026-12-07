import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  ArrowLeft,
  NotebookPen,
  Plus,
  Search,
  Trash2,
  X,
  Eye,
  Edit3,
  Copy,
  Check,
  Download,
  ListOrdered,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import type { StudyNoteItem } from '@/types/study';
import { getStudyAPI } from '@/lib/studyApiClient';
import {
  prepareNoteMarkdownForPreview,
  rehypeLiteralBr,
  type ParsedDiagramToken,
} from '@/utils/citationParser';
import { compileNotesToMarkdown } from '@/utils/exportRevision';
import { buildStudyMarkdownComponents } from '@/components/studyMarkdownComponents';

interface NotesDrawerProps {
  isOpen: boolean;
  projectName: string;
  notes: StudyNoteItem[];
  activeTopicTitle?: string;
  onClose: () => void;
  onUpdateNotes: (next: StudyNoteItem[]) => void;
  onOpenDiagramToken?: (token: ParsedDiagramToken) => void;
  onOpenSourceLink?: (href: string, label?: string) => void;
}

export const NotesDrawer: React.FC<NotesDrawerProps> = ({
  isOpen,
  projectName,
  notes,
  activeTopicTitle,
  onClose,
  onUpdateNotes,
  onOpenDiagramToken,
  onOpenSourceLink,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [query, setQuery] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [compiledExported, setCompiledExported] = useState(false);
  const [draftNote, setDraftNote] = useState<{
    id: string;
    title: string;
    topicTitle: string;
    content: string;
  } | null>(null);
  const draftFlushTimerRef = useRef<number | null>(null);
  const pendingDraftRef = useRef<{
    id: string;
    title: string;
    topicTitle: string;
    content: string;
  } | null>(null);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const onUpdateNotesRef = useRef(onUpdateNotes);
  onUpdateNotesRef.current = onUpdateNotes;

  const flushDraft = useCallback(() => {
    if (draftFlushTimerRef.current !== null) {
      window.clearTimeout(draftFlushTimerRef.current);
      draftFlushTimerRef.current = null;
    }
    const pending = pendingDraftRef.current;
    if (!pending) return;
    pendingDraftRef.current = null;
    const now = new Date().toISOString();
    onUpdateNotesRef.current(
      notesRef.current.map((n) =>
        n.id === pending.id
          ? {
              ...n,
              title: pending.title,
              topicTitle: pending.topicTitle || undefined,
              content: pending.content,
              updatedAt: now,
            }
          : n,
      ),
    );
  }, []);

  useEffect(() => {
    if (!isOpen) {
      flushDraft();
      return;
    }
    if (selectedId && notes.some((n) => n.id === selectedId)) return;
    setSelectedId(notes[0]?.id ?? null);
  }, [isOpen, notes, selectedId, flushDraft]);

  useEffect(() => () => flushDraft(), [flushDraft]);

  useEffect(() => {
    setSelectedOrderIds((prev) => {
      if (prev.length === 0) return prev;
      const existing = new Set(notes.map((n) => n.id));
      const pruned = prev.filter((id) => existing.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        (n.topicTitle || '').toLowerCase().includes(q),
    );
  }, [notes, query]);

  const sequenceMap = useMemo(() => {
    const map = new Map<string, number>();
    selectedOrderIds.forEach((id, idx) => map.set(id, idx + 1));
    return map;
  }, [selectedOrderIds]);

  const selectedOrderedNotes = useMemo(() => {
    const byId = new Map(notes.map((n) => [n.id, n]));
    return selectedOrderIds
      .map((id) => byId.get(id))
      .filter((n): n is StudyNoteItem => Boolean(n));
  }, [notes, selectedOrderIds]);

  const markdownComponents = useMemo(
    () => buildStudyMarkdownComponents(onOpenDiagramToken, onOpenSourceLink),
    [onOpenDiagramToken, onOpenSourceLink],
  );

  const activeNote = notes.find((n) => n.id === selectedId) ?? null;

  useEffect(() => {
    if (!activeNote) {
      setDraftNote(null);
      return;
    }
    if (!pendingDraftRef.current || pendingDraftRef.current.id !== activeNote.id) {
      setDraftNote({
        id: activeNote.id,
        title: activeNote.title,
        topicTitle: activeNote.topicTitle ?? '',
        content: activeNote.content,
      });
    }
  }, [activeNote]);

  if (!isOpen) return null;

  const handleCreateNote = () => {
    flushDraft();
    const now = new Date().toISOString();
    const created: StudyNoteItem = {
      id: crypto.randomUUID(),
      title: activeTopicTitle ? `${activeTopicTitle} Notes` : `Study Note ${notes.length + 1}`,
      content: '',
      topicTitle: activeTopicTitle,
      createdAt: now,
      updatedAt: now,
    };
    onUpdateNotes([created, ...notes]);
    setSelectedId(created.id);
    setMobileShowEditor(true);
    setPreviewMode(false);
  };

  const patchActive = (patch: { title?: string; topicTitle?: string; content?: string }) => {
    if (!activeNote) return;
    const base =
      draftNote && draftNote.id === activeNote.id
        ? draftNote
        : {
            id: activeNote.id,
            title: activeNote.title,
            topicTitle: activeNote.topicTitle ?? '',
            content: activeNote.content,
          };
    const nextDraft = { ...base, ...patch };
    setDraftNote(nextDraft);
    pendingDraftRef.current = nextDraft;
    if (draftFlushTimerRef.current !== null) {
      window.clearTimeout(draftFlushTimerRef.current);
    }
    draftFlushTimerRef.current = window.setTimeout(flushDraft, 250);
  };

  const handleDeleteNote = (id: string) => {
    const remaining = notes.filter((n) => n.id !== id);
    onUpdateNotes(remaining);
    setSelectedOrderIds((prev) => prev.filter((item) => item !== id));
    if (selectedId === id) {
      setSelectedId(remaining[0]?.id ?? null);
    }
  };

  const toggleSequenceSelection = (id: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const moveSequenceItem = (id: string, delta: -1 | 1) => {
    setSelectedOrderIds((prev) => {
      const idx = prev.indexOf(id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedOrderIds((prev) => {
      const seen = new Set(prev);
      const additions = filteredNotes.map((n) => n.id).filter((id) => !seen.has(id));
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  };

  const handleClearSelection = () => {
    setSelectedOrderIds([]);
  };

  const handleCopy = async () => {
    if (!activeNote) return;
    flushDraft();
    const title = draftNote?.id === activeNote.id ? draftNote.title : activeNote.title;
    const content = draftNote?.id === activeNote.id ? draftNote.content : activeNote.content;
    try {
      await navigator.clipboard.writeText(`# ${title}\n\n${content}`);
      setCopiedId(activeNote.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExportNote = async () => {
    if (!activeNote) return;
    flushDraft();
    const title = draftNote?.id === activeNote.id ? draftNote.title : activeNote.title;
    const topic = draftNote?.id === activeNote.id ? draftNote.topicTitle : (activeNote.topicTitle ?? '');
    const content = draftNote?.id === activeNote.id ? draftNote.content : activeNote.content;
    const safeTitle = (title || 'study_note').replace(/[^a-z0-9_-]+/gi, '_');
    const md = `# ${title}\n${topic ? `_Topic: ${topic}_\n\n` : '\n'}${content}\n`;
    await getStudyAPI().fs.saveMarkdownExport(`${safeTitle}.md`, md);
  };

  const handleExportCompiledNotes = async () => {
    flushDraft();
    if (selectedOrderedNotes.length === 0) return;
    const safeProject = (projectName || 'Study_Notebook').replace(/[^a-z0-9_-]+/gi, '_');
    const md = compileNotesToMarkdown(selectedOrderedNotes, projectName);
    const saved = await getStudyAPI().fs.saveMarkdownExport(`${safeProject}_Compiled_Notes.md`, md);
    if (saved) {
      setCompiledExported(true);
      window.setTimeout(() => setCompiledExported(false), 1800);
    }
  };

  return (
    <div
      onClick={() => {
        flushDraft();
        onClose();
      }}
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/80 p-2 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-scale-in flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317] shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)]"
      >
        {/* Header */}
        <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[#14161b] px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              <NotebookPen className="h-3.5 w-3.5 text-[#fbbf24]" />
            </div>
            <span className="truncate font-display text-[15px] font-semibold tracking-tight text-white">
              Study Notebook
            </span>
            <span className="hidden rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-[#9ca3af] sm:inline-block">
              {projectName} • {notes.length} {notes.length === 1 ? 'note' : 'notes'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {selectedOrderedNotes.length > 0 && (
              <button
                type="button"
                onClick={handleExportCompiledNotes}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#34d399]/40 bg-[#10b981]/15 px-3 text-xs font-semibold text-[#6ee7b7] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] transition hover:border-[#34d399]/70 hover:bg-[#10b981]/25 hover:text-white"
                title={`Compile ${selectedOrderedNotes.length} selected notes in sequence into one uncompressed .md file`}
              >
                {compiledExported ? (
                  <Check className="h-3.5 w-3.5 text-[#34d399]" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>
                  {compiledExported
                    ? 'Exported!'
                    : `Export .md (${selectedOrderedNotes.length})`}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
              title="Close Notebook"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Left Notes List */}
          <aside
            className={`w-full shrink-0 flex-col overflow-hidden border-b border-white/[0.07] bg-[#101115]/90 p-3.5 md:flex md:w-72 md:border-b-0 md:border-r ${
              mobileShowEditor && activeNote ? 'hidden' : 'flex min-h-0 flex-1 md:flex-none'
            }`}
          >
            <div className="mb-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={handleCreateNote}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_14px_rgba(50,88,216,0.35)] transition hover:brightness-110 active:scale-[0.98]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Write New Note</span>
              </button>

              <button
                type="button"
                aria-pressed={selectMode}
                onClick={() => setSelectMode((v) => !v)}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition ${
                  selectMode
                    ? 'border-[#4f7cff]/65 bg-[#4f7cff]/20 text-[#93c5fd] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]'
                    : 'border-white/[0.09] bg-white/[0.04] text-[#9ca3af] hover:border-white/[0.18] hover:text-white'
                }`}
                title="Select notes in any custom numbered sequence to compile & export as one .md file"
              >
                <ListOrdered className="h-3.5 w-3.5" />
                <span>Order</span>
              </button>
            </div>

            <div className="relative mb-2.5">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#71717a]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search notes..."
                className="h-9 w-full rounded-xl border border-white/[0.07] bg-white/[0.03] pl-9 pr-3 text-xs text-stone-100 placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
              />
            </div>

            {(selectMode || selectedOrderedNotes.length > 0) && (
              <div className="mb-2.5 space-y-2 rounded-xl border border-[#4f7cff]/30 bg-[#4f7cff]/[0.08] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#bfdbfe]">
                    {selectedOrderedNotes.length > 0
                      ? `${selectedOrderedNotes.length} selected in order`
                      : 'Click notes in sequence (1, 2, 3…)'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {filteredNotes.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectAllFiltered}
                        className="rounded-md border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] font-medium text-stone-200 transition hover:bg-white/[0.12]"
                        title="Add all visible notes in list order"
                      >
                        All
                      </button>
                    )}
                    {selectedOrderedNotes.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearSelection}
                        className="rounded-md border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] font-medium text-[#fca5a5] transition hover:bg-red-500/15"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {selectedOrderedNotes.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportCompiledNotes}
                    className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#34d399]/45 bg-[#10b981]/20 px-2.5 text-xs font-semibold text-[#6ee7b7] transition hover:border-[#34d399]/75 hover:bg-[#10b981]/30 hover:text-white"
                  >
                    {compiledExported ? (
                      <Check className="h-3.5 w-3.5 text-[#34d399]" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {compiledExported
                        ? 'Compiled .md Exported'
                        : `Export Compiled .md (${selectedOrderedNotes.length})`}
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {filteredNotes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.02] p-4 text-center text-xs leading-relaxed text-[#71717a]">
                  No notes yet. Click <strong className="text-stone-200">Write New Note</strong> or use{' '}
                  <strong className="text-[#fbbf24]">Save Note</strong> directly on any chat answer.
                </div>
              ) : (
                filteredNotes.map((note) => {
                  const isSel = note.id === activeNote?.id;
                  const seqNum = sequenceMap.get(note.id);
                  const isInSequence = typeof seqNum === 'number';
                  return (
                    <div
                      key={note.id}
                      onClick={() => {
                        if (selectMode) {
                          toggleSequenceSelection(note.id);
                          return;
                        }
                        flushDraft();
                        setSelectedId(note.id);
                        setMobileShowEditor(true);
                      }}
                      className={`group cursor-pointer rounded-xl border p-3 transition ${
                        isInSequence
                          ? 'border-[#4f7cff]/55 bg-[#4f7cff]/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                          : isSel
                            ? 'border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                            : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12] hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSequenceSelection(note.id);
                            }}
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums transition ${
                              isInSequence
                                ? 'bg-[#4f7cff] text-white shadow-[0_0_0_2px_rgba(79,124,255,0.28)]'
                                : selectMode
                                  ? 'border border-white/35 bg-white/[0.04] text-transparent hover:border-[#4f7cff] hover:bg-[#4f7cff]/20'
                                  : 'border border-white/15 bg-white/[0.02] text-transparent opacity-45 group-hover:border-white/35 group-hover:opacity-100'
                            }`}
                            title={
                              isInSequence
                                ? `Selected #${seqNum} in export sequence (click to remove)`
                                : 'Add to export sequence'
                            }
                          >
                            {isInSequence ? seqNum : '•'}
                          </button>
                          <p className="truncate font-display text-[13px] font-semibold text-white">
                            {note.title || 'Untitled Note'}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          {isInSequence && (
                            <>
                              <button
                                type="button"
                                disabled={seqNum === 1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveSequenceItem(note.id, -1);
                                }}
                                className="rounded-md p-0.5 text-[#93c5fd] transition hover:bg-white/[0.1] disabled:opacity-25"
                                title="Move earlier in export sequence"
                              >
                                <ChevronUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={seqNum === selectedOrderedNotes.length}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveSequenceItem(note.id, 1);
                                }}
                                className="rounded-md p-0.5 text-[#93c5fd] transition hover:bg-white/[0.1] disabled:opacity-25"
                                title="Move later in export sequence"
                              >
                                <ChevronDown className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteNote(note.id);
                            }}
                            className="rounded-md p-1 text-[#71717a] opacity-60 transition hover:bg-red-500/15 hover:text-red-400 hover:opacity-100"
                            title="Delete note"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {note.topicTitle && (
                        <span className="mt-1.5 inline-block max-w-full truncate rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-sans text-[10.5px] font-medium text-[#7aa8ff]">
                          {note.topicTitle}
                        </span>
                      )}
                      <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-[#9ca3af]">
                        {note.content.replace(/\s+/g, ' ').trim() || 'Empty note...'}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Editor / Preview */}
          <div
            className={`min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#121317] md:flex ${
              mobileShowEditor || !activeNote ? 'flex' : 'hidden'
            }`}
          >
            {activeNote ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#14161b]/65 px-3.5 py-2.5 sm:px-5 sm:py-3">
                  <button
                    type="button"
                    onClick={() => setMobileShowEditor(false)}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 md:hidden"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>All Notes</span>
                  </button>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <input
                      value={draftNote?.id === activeNote.id ? draftNote.title : activeNote.title}
                      onChange={(e) => patchActive({ title: e.target.value })}
                      onBlur={flushDraft}
                      placeholder="Note title..."
                      className="h-9 min-w-[200px] flex-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-display text-sm font-semibold text-white placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
                    />
                    <input
                      value={draftNote?.id === activeNote.id ? draftNote.topicTitle : (activeNote.topicTitle ?? '')}
                      onChange={(e) => patchActive({ topicTitle: e.target.value })}
                      onBlur={flushDraft}
                      placeholder="Topic tag (optional)"
                      className="h-9 w-44 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-sans text-xs font-medium text-[#7aa8ff] placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        flushDraft();
                        setPreviewMode((v) => !v);
                      }}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition ${
                        previewMode
                          ? 'border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                          : 'border-white/[0.09] bg-white/[0.04] text-[#9ca3af] hover:border-white/[0.18] hover:text-white'
                      }`}
                    >
                      {previewMode ? <Edit3 className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{previewMode ? 'Edit' : 'Preview'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs font-medium text-stone-200 transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
                    >
                      {copiedId === activeNote.id ? (
                        <Check className="h-3.5 w-3.5 text-[#34d399]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#8b94a5]" />
                      )}
                      <span>{copiedId === activeNote.id ? 'Copied' : 'Copy'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportNote}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs font-medium text-stone-200 transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
                      title="Export current note to Markdown file"
                    >
                      <Download className="h-3.5 w-3.5 text-[#8b94a5]" />
                      <span>Export .md</span>
                    </button>
                  </div>
                </div>

                {previewMode ? (
                  <div
                    data-doubt-source={activeNote.title ? `Note: ${activeNote.title}` : 'Study Note'}
                    className="study-prose min-h-0 flex-1 overflow-y-auto p-4 text-sm leading-relaxed sm:p-6"
                  >
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm, remarkMath]}
                      rehypePlugins={[rehypeLiteralBr, [rehypeKatex, { strict: false }]]}
                      urlTransform={(url) => url}
                      components={markdownComponents}
                    >
                      {prepareNoteMarkdownForPreview(activeNote.content || '*Nothing written yet.*')}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <textarea
                    value={draftNote?.id === activeNote.id ? draftNote.content : activeNote.content}
                    onChange={(e) => patchActive({ content: e.target.value })}
                    onBlur={flushDraft}
                    placeholder="Write your revision summary, formulas, mnemonics, or paste snippets copied from chat... (Markdown + LaTeX $$ supported, saved automatically)"
                    className="min-h-0 flex-1 resize-none bg-transparent p-4 font-sans text-[13.5px] leading-relaxed text-[#e4e4e7] placeholder-[#6b7280] focus:outline-none sm:p-6"
                  />
                )}
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.1] bg-white/[0.04]">
                  <NotebookPen className="h-6 w-6 text-[#fbbf24]" />
                </div>
                <h3 className="font-display text-base font-semibold text-white">
                  Your Exam Revision Notes Live Here
                </h3>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#9ca3af]">
                  Write your own Markdown/formula notes anytime, or click <strong className="text-[#fbbf24]">Save Note</strong> on any
                  Socratic Mentor reply or Standard Answer card to copy it straight into your notebook.
                </p>
                <button
                  type="button"
                  onClick={handleCreateNote}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition hover:brightness-110"
                >
                  <Plus className="h-4 w-4" />
                  <span>Create First Note</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
