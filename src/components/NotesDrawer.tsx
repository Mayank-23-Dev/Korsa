import React, { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import type { StudyNoteItem } from '@/types/study';
import { getStudyAPI } from '@/lib/studyApiClient';
import { normalizeStudyMarkdown, rehypeLiteralBr } from '@/utils/citationParser';

interface NotesDrawerProps {
  isOpen: boolean;
  projectName: string;
  notes: StudyNoteItem[];
  activeTopicTitle?: string;
  onClose: () => void;
  onUpdateNotes: (next: StudyNoteItem[]) => void;
}

export const NotesDrawer: React.FC<NotesDrawerProps> = ({
  isOpen,
  projectName,
  notes,
  activeTopicTitle,
  onClose,
  onUpdateNotes,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);
  const [query, setQuery] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (selectedId && notes.some((n) => n.id === selectedId)) return;
    setSelectedId(notes[0]?.id ?? null);
  }, [isOpen, notes, selectedId]);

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

  if (!isOpen) return null;

  const activeNote = notes.find((n) => n.id === selectedId) ?? null;

  const handleCreateNote = () => {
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

  const patchActive = (patch: Partial<StudyNoteItem>) => {
    if (!activeNote) return;
    const now = new Date().toISOString();
    onUpdateNotes(
      notes.map((n) => (n.id === activeNote.id ? { ...n, ...patch, updatedAt: now } : n)),
    );
  };

  const handleDeleteNote = (id: string) => {
    const remaining = notes.filter((n) => n.id !== id);
    onUpdateNotes(remaining);
    if (selectedId === id) {
      setSelectedId(remaining[0]?.id ?? null);
    }
  };

  const handleCopy = async () => {
    if (!activeNote) return;
    try {
      await navigator.clipboard.writeText(`# ${activeNote.title}\n\n${activeNote.content}`);
      setCopiedId(activeNote.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExportNote = async () => {
    if (!activeNote) return;
    const safeTitle = (activeNote.title || 'study_note').replace(/[^a-z0-9_-]+/gi, '_');
    const md = `# ${activeNote.title}\n${activeNote.topicTitle ? `_Topic: ${activeNote.topicTitle}_\n\n` : '\n'}${activeNote.content}\n`;
    await getStudyAPI().fs.saveMarkdownExport(`${safeTitle}.md`, md);
  };

  return (
    <div
      onClick={onClose}
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/72 p-2 backdrop-blur-md sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-scale-in flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
      >
        {/* Header */}
        <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#14161b] px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              <NotebookPen className="h-3.5 w-3.5 text-[#fbbf24]" />
            </div>
            <span className="font-display text-[15px] font-semibold tracking-tight text-white">
              Study Notebook
            </span>
            <span className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-[#9ca3af]">
              {projectName} • {notes.length} {notes.length === 1 ? 'note' : 'notes'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
            title="Close Notebook"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Left Notes List */}
          <aside
            className={`w-full shrink-0 flex-col overflow-hidden border-b border-white/[0.07] bg-[#101115]/90 p-3.5 md:flex md:w-72 md:border-b-0 md:border-r ${
              mobileShowEditor && activeNote ? 'hidden' : 'flex min-h-0 flex-1 md:flex-none'
            }`}
          >
            <button
              type="button"
              onClick={handleCreateNote}
              className="mb-3 flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_14px_rgba(50,88,216,0.35)] transition hover:brightness-110 active:scale-[0.98]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Write New Note</span>
            </button>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#71717a]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search notes..."
                className="h-9 w-full rounded-xl border border-white/[0.07] bg-white/[0.03] pl-9 pr-3 text-xs text-stone-100 placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
              />
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {filteredNotes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.02] p-4 text-center text-xs leading-relaxed text-[#71717a]">
                  No notes yet. Click <strong className="text-stone-200">Write New Note</strong> or use{' '}
                  <strong className="text-[#fbbf24]">Save Note</strong> directly on any chat answer.
                </div>
              ) : (
                filteredNotes.map((note) => {
                  const isSel = note.id === activeNote?.id;
                  return (
                    <div
                      key={note.id}
                      onClick={() => {
                        setSelectedId(note.id);
                        setMobileShowEditor(true);
                      }}
                      className={`group cursor-pointer rounded-xl border p-3 transition ${
                        isSel
                          ? 'border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                          : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12] hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate font-display text-[13px] font-semibold text-white">
                          {note.title || 'Untitled Note'}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteNote(note.id);
                          }}
                          className="shrink-0 rounded-md p-1 text-[#71717a] opacity-60 transition hover:bg-red-500/15 hover:text-red-400 hover:opacity-100"
                          title="Delete note"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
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
                      value={activeNote.title}
                      onChange={(e) => patchActive({ title: e.target.value })}
                      placeholder="Note title..."
                      className="h-9 min-w-[200px] flex-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-display text-sm font-semibold text-white placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
                    />
                    <input
                      value={activeNote.topicTitle ?? ''}
                      onChange={(e) => patchActive({ topicTitle: e.target.value || undefined })}
                      placeholder="Topic tag (optional)"
                      className="h-9 w-44 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 font-sans text-xs font-medium text-[#7aa8ff] placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewMode((v) => !v)}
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
                      title="Export note to Markdown file"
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
                    >
                      {normalizeStudyMarkdown(activeNote.content || '*Nothing written yet.*')}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <textarea
                    value={activeNote.content}
                    onChange={(e) => patchActive({ content: e.target.value })}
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
