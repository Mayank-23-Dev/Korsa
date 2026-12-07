import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  X,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MessageSquarePlus,
  FileText,
  Sparkles,
  Columns2,
  Maximize2,
  Bookmark,
  ScanText,
  Trash2,
} from 'lucide-react';
import type { ReaderAnnotation, ReaderTarget, SourceIndex } from '@/types/study';
import { getStudyAPI, isElectronDesktop } from '@/lib/studyApiClient';
import { normalizeStudyMarkdown, rehypeLiteralBr } from '@/utils/citationParser';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ReaderOverlayProps {
  target: ReaderTarget | null;
  sourceIndex: SourceIndex | null;
  pinnedSplit: boolean;
  splitWidth?: number;
  annotations: ReaderAnnotation[];
  onTogglePinnedSplit: () => void;
  onSaveAnnotation: (annotation: ReaderAnnotation) => void;
  onDeleteAnnotation: (id: string) => void;
  onSaveOcrText: (relPath: string, ocrText: string) => void;
  onClose: () => void;
  onAskAboutTarget: (prompt: string) => void;
}

export const ReaderOverlay: React.FC<ReaderOverlayProps> = ({
  target,
  sourceIndex,
  pinnedSplit,
  splitWidth,
  annotations,
  onTogglePinnedSplit,
  onSaveAnnotation,
  onDeleteAnnotation,
  onSaveOcrText,
  onClose,
  onAskAboutTarget,
}) => {
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [scale, setScale] = useState(1.0);
  const [textContent, setTextContent] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const [showBookmarkBox, setShowBookmarkBox] = useState(false);
  const [bookmarkTitle, setBookmarkTitle] = useState('');
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [isRunningOcr, setIsRunningOcr] = useState(false);
  const [ocrResult, setOcrResult] = useState<string | null>(null);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const textLayerTaskRef = useRef<pdfjsLib.TextLayer | null>(null);
  const mdContainerRef = useRef<HTMLDivElement | null>(null);

  // Close modal on Escape & turn PDF pages with Left/Right arrows
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' && !pinnedSplit) {
        onClose();
      } else if (target.ext.toLowerCase() === '.pdf') {
        if (e.key === 'ArrowRight') {
          setPageNum((p) => Math.min(totalPages, p + 1));
        } else if (e.key === 'ArrowLeft') {
          setPageNum((p) => Math.max(1, p - 1));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, pinnedSplit, totalPages, onClose]);

  const loadedPageRef = useRef<number | undefined>(target?.page);
  loadedPageRef.current = target?.page;

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const api = getStudyAPI();

    const existingMeta = sourceIndex?.files.find((f) => f.relPath === target.relPath);
    setOcrResult(existingMeta?.ocrText ?? null);
    setShowBookmarkBox(false);
    setScale(1.0);

    let localImageUrl: string | null = null;
    const cleanup = () => {
      if (localImageUrl) URL.revokeObjectURL(localImageUrl);
      if (pdfDocRef.current) {
        pdfDocRef.current.destroy().catch(() => {});
        pdfDocRef.current = null;
      }
    };

    const load = async () => {
      setIsLoading(true);
      setLoadError(null);
      setTextContent('');
      setImageUrl(null);

      try {
        const ext = target.ext.toLowerCase();
        if (ext === '.pdf') {
          const bytes = await api.fs.readBinaryFile(target.absPath);
          if (cancelled) return;
          const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
          if (cancelled) {
            doc.destroy().catch(() => {});
            return;
          }
          pdfDocRef.current = doc;
          setTotalPages(doc.numPages);
          const initialPage = Math.min(Math.max(1, loadedPageRef.current ?? 1), doc.numPages);
          setPageNum(initialPage);
        } else if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) {
          const bytes = await api.fs.readBinaryFile(target.absPath);
          if (cancelled) return;
          const mime =
            ext === '.svg'
              ? 'image/svg+xml'
              : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                  ? 'image/webp'
                  : 'image/jpeg';
          const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
          const url = URL.createObjectURL(blob);
          localImageUrl = url;
          setImageUrl(url);
        } else if (['.md', '.txt', '.py', '.java', '.c', '.cpp', '.ts', '.tsx', '.js', '.json'].includes(ext)) {
          const text = await api.fs.readTextFile(target.absPath);
          if (cancelled) return;
          setTextContent(text);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.absPath]);

  // Fast page jump when clicking another diagram/page inside an already-open PDF
  useEffect(() => {
    if (!target || target.ext.toLowerCase() !== '.pdf' || !pdfDocRef.current) return;
    if (typeof target.page === 'number' && target.page >= 1) {
      setPageNum(Math.min(target.page, totalPages));
    }
  }, [target?.absPath, target?.page, totalPages]);

  // Render PDF page + aligned selectable TextLayer
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    const textLayerEl = textLayerRef.current;
    if (!target || target.ext.toLowerCase() !== '.pdf' || !doc || !canvas) return;

    let cancelled = false;
    const renderPage = async () => {
      try {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
        }
        if (textLayerTaskRef.current) {
          try {
            textLayerTaskRef.current.cancel();
          } catch {
            // ignore
          }
          textLayerTaskRef.current = null;
        }

        const page = await doc.getPage(pageNum);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const modalMaxW = Math.min(window.innerWidth * 0.92, 1080) - 44;
        const modalMaxH = Math.max(300, window.innerHeight - 175);
        const splitContainerW = mdContainerRef.current?.clientWidth
          ? Math.max(240, mdContainerRef.current.clientWidth - 40)
          : modalMaxW;

        let effectiveScale = scale;
        if (pinnedSplit) {
          if (scale <= 1.0 && baseViewport.width > splitContainerW) {
            effectiveScale = (splitContainerW / baseViewport.width) * scale;
          }
        } else if (scale <= 1.0) {
          const isLandscape = baseViewport.width > baseViewport.height;
          if (isLandscape) {
            const fitFactor = Math.min(1.45, modalMaxW / baseViewport.width, modalMaxH / baseViewport.height);
            effectiveScale = fitFactor * scale;
          } else {
            const fitFactor = Math.min(1.18, modalMaxW / baseViewport.width);
            effectiveScale = fitFactor * scale;
          }
        }

        const maxDpr = window.innerWidth < 768 ? 1.5 : 2;
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        const viewport = page.getViewport({ scale: effectiveScale });
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;

        if (textLayerEl) {
          textLayerEl.innerHTML = '';
          textLayerEl.style.width = `${Math.floor(viewport.width)}px`;
          textLayerEl.style.height = `${Math.floor(viewport.height)}px`;
          textLayerEl.style.setProperty('--scale-factor', String(viewport.scale));
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: page.streamTextContent(),
            container: textLayerEl,
            viewport,
          });
          textLayerTaskRef.current = textLayer;
          await textLayer.render();
        }
      } catch {
        // Ignore cancelled renders
      }
    };

    renderPage();
    return () => {
      cancelled = true;
    };
  }, [target, pageNum, scale, isLoading]);

  useEffect(() => {
    if (!target || !textContent || !mdContainerRef.current) return;
    if (target.line) {
      const el = mdContainerRef.current;
      const totalLines = Math.max(textContent.split('\n').length, 1);
      const ratio = Math.min(Math.max((target.line - 3) / totalLines, 0), 1);
      el.scrollTop = el.scrollHeight * ratio;
    }
  }, [target, textContent]);

  const fileAnnotations = useMemo(
    () => (target ? annotations.filter((a) => a.relPath === target.relPath) : []),
    [annotations, target],
  );

  if (!target) return null;

  const ext = target.ext.toLowerCase();
  const isPdf = ext === '.pdf';
  const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext);
  const isMarkdown = ext === '.md';
  const isOffice = ['.docx', '.pptx'].includes(ext);

  const matchedOfficeMeta = isOffice
    ? sourceIndex?.files.find((f) => f.relPath === target.relPath)
    : undefined;

  const showFocusBox =
    isPdf && target.bbox && (!target.page || target.page === pageNum);

  const handleSaveBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    const curPage = isPdf ? pageNum : target.line ?? 1;
    onSaveAnnotation({
      id: `bm-${Date.now()}`,
      relPath: target.relPath,
      page: curPage,
      title: bookmarkTitle.trim() || `${target.name} (p.${curPage})`,
      note: bookmarkNote.trim() || 'Bookmarked page',
      createdAt: new Date().toISOString(),
    });
    setBookmarkTitle('');
    setBookmarkNote('');
    setShowBookmarkBox(false);
  };

  const handleRunOcr = async () => {
    if (isRunningOcr) return;
    setIsRunningOcr(true);
    try {
      const text = await getStudyAPI().fs.ocrImage(target.absPath);
      const cleaned = text || '(No readable text detected by Windows OCR)';
      setOcrResult(cleaned);
      if (text) onSaveOcrText(target.relPath, text);
    } catch (err) {
      setOcrResult(`OCR failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsRunningOcr(false);
    }
  };

  const readerCard = (
    <div
      style={
        pinnedSplit && splitWidth
          ? ({ '--split-w': `${splitWidth}px` } as React.CSSProperties)
          : undefined
      }
      className={`titlebar-no-drag flex flex-col overflow-hidden border-white/[0.1] bg-[#121317] ${
        pinnedSplit
          ? 'h-full w-full min-w-[300px] max-w-[780px] shrink-0 border-l md:w-[var(--split-w,460px)]'
          : isPdf || isImage
            ? 'animate-scale-in h-auto max-h-[calc(100vh-84px)] w-auto min-w-[min(92vw,540px)] max-w-[min(94vw,1120px)] rounded-2xl border shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)]'
            : 'animate-scale-in h-full w-full max-w-5xl rounded-2xl border shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)]'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <header className="titlebar-no-drag flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#14161b] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
            <FileText className="h-3.5 w-3.5 text-[#6094ff]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-display text-[13px] font-semibold text-white">
                {target.name}
              </h3>
              {target.figLabel && (
                <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.05] px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-[#7aa8ff]">
                  {target.figLabel}
                </span>
              )}
            </div>
            <p className="truncate font-sans text-[11px] text-[#71717a]">
              {target.caption || target.relPath}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isPdf && (
            <>
              <div className="flex h-8 items-center rounded-xl border border-white/[0.09] bg-white/[0.04] px-1 text-xs">
                <button
                  type="button"
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  disabled={pageNum <= 1}
                  className="p-1 text-[#9ca3af] hover:text-white disabled:opacity-30"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 font-sans text-[11.5px] font-medium tabular-nums text-stone-200">
                  {pageNum}/{totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                  disabled={pageNum >= totalPages}
                  className="p-1 text-[#9ca3af] hover:text-white disabled:opacity-30"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex h-8 items-center rounded-xl border border-white/[0.09] bg-white/[0.04] px-1 text-xs">
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
                  className="p-1 text-[#9ca3af] hover:text-white"
                  title="Zoom Out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 font-sans text-[11.5px] font-medium tabular-nums text-stone-200">
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.min(2.6, +(s + 0.15).toFixed(2)))}
                  className="p-1 text-[#9ca3af] hover:text-white"
                  title="Zoom In"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          {isImage && ext !== '.svg' && (
            <button
              type="button"
              onClick={handleRunOcr}
              disabled={isRunningOcr}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-2.5 text-xs font-medium text-[#34d399] transition hover:bg-emerald-500/20 disabled:opacity-50"
              title="Extract text from image using built-in Windows OCR"
            >
              <ScanText className="h-3.5 w-3.5" />
              <span>{isRunningOcr ? 'OCR...' : 'OCR'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowBookmarkBox((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition ${
              fileAnnotations.length > 0 || showBookmarkBox
                ? 'border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-[#fbbf24] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'border-white/[0.09] bg-white/[0.04] text-[#9ca3af] hover:border-white/[0.18] hover:text-white'
            }`}
            title="Bookmark page & add margin note"
          >
            <Bookmark className="h-3.5 w-3.5" />
            {fileAnnotations.length > 0 && <span className="font-sans text-[11px] tabular-nums">{fileAnnotations.length}</span>}
          </button>

          <button
            type="button"
            onClick={() => {
              const loc = isPdf ? `page ${pageNum}` : target.figLabel || 'this file';
              onAskAboutTarget(
                `Let's discuss the concept and diagram shown in "${target.relPath}" (${loc}). Ask me a guiding question to test my understanding!`,
              );
              if (!pinnedSplit) onClose();
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] px-2.5 text-xs font-medium text-[#7aa8ff] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition hover:border-[#4f7cff]/50 hover:text-white"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Quiz</span>
          </button>

          <button
            type="button"
            onClick={onTogglePinnedSplit}
            className={`hidden h-8 w-8 items-center justify-center rounded-xl border transition md:flex ${
              pinnedSplit
                ? 'border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-[#7aa8ff] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'border-white/[0.09] bg-white/[0.04] text-[#9ca3af] hover:border-white/[0.18] hover:text-white'
            }`}
            title={pinnedSplit ? 'Switch to Modal Overlay' : 'Pin Split-Screen beside Chat'}
          >
            {pinnedSplit ? <Maximize2 className="h-3.5 w-3.5" /> : <Columns2 className="h-3.5 w-3.5" />}
          </button>

          {isElectronDesktop() && (
            <button
              type="button"
              onClick={() => getStudyAPI().fs.openExternalPath(target.absPath)}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
              title="Open in system default application"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
            title="Close Reader"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Bookmarks & Notes Drawer */}
      {showBookmarkBox && (
        <div className="space-y-2.5 border-b border-white/[0.07] bg-[#101115] p-3.5 text-xs">
          <form onSubmit={handleSaveBookmark} className="flex flex-wrap gap-2">
            <input
              value={bookmarkTitle}
              onChange={(e) => setBookmarkTitle(e.target.value)}
              placeholder={`Bookmark label (p.${isPdf ? pageNum : 1})`}
              className="h-8 w-44 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff]/60 focus:outline-none"
            />
            <input
              value={bookmarkNote}
              onChange={(e) => setBookmarkNote(e.target.value)}
              placeholder="Margin note or formula reminder..."
              className="h-8 min-w-[180px] flex-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff]/60 focus:outline-none"
            />
            <button
              type="submit"
              className="h-8 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
            >
              Save p.{isPdf ? pageNum : 1}
            </button>
          </form>

          {fileAnnotations.length > 0 && (
            <div className="max-h-28 space-y-1 overflow-y-auto">
              {fileAnnotations.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#27272a] bg-[#08080a] px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => isPdf && setPageNum(a.page)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="mr-2 font-mono text-[10px] text-[#fbbf24]">p.{a.page}</span>
                    <span className="font-medium text-[#e4e4e7]">{a.title}</span>
                    <span className="ml-2 text-[#a1a1aa]">— {a.note}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteAnnotation(a.id)}
                    className="text-[#71717a] hover:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div
        ref={mdContainerRef}
        data-doubt-source={`${target.name}${isPdf ? ` • p.${pageNum}` : ''}`}
        className="min-h-0 flex-1 overflow-auto bg-[#0e1015] p-4 md:p-6"
      >
        {isLoading && (
          <div className="flex h-full items-center justify-center font-sans text-xs font-medium text-[#7aa8ff]">
            Loading {target.name}...
          </div>
        )}

        {loadError && (
          <div className="mx-auto max-w-lg rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">
            Could not open file: {loadError}
          </div>
        )}

        {!isLoading && !loadError && isPdf && (
          <div className="flex flex-col items-center">
            {target.caption && target.page === pageNum && (
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.05] px-3.5 py-1 text-xs font-medium text-[#93b7ff]">
                <Sparkles className="h-3.5 w-3.5 text-[#6094ff]" />
                <span>Focused on {target.caption}</span>
              </div>
            )}
            <div className="relative inline-block max-w-full overflow-x-auto rounded-xl border border-white/[0.1] bg-white shadow-2xl">
              <canvas ref={canvasRef} className="block" />
              <div ref={textLayerRef} className="pdf-text-layer" />
              {showFocusBox && target.bbox && (
                <div
                  className="pointer-events-none absolute rounded-md border-2 border-[#4f7cff] bg-[#4f7cff]/10 shadow-[0_0_20px_rgba(79,124,255,0.38)]"
                  style={{
                    left: `${target.bbox[0] * 100}%`,
                    top: `${target.bbox[1] * 100}%`,
                    width: `${Math.max((target.bbox[2] - target.bbox[0]) * 100, 12)}%`,
                    height: `${Math.max((target.bbox[3] - target.bbox[1]) * 100, 8)}%`,
                  }}
                />
              )}
            </div>
          </div>
        )}

        {!isLoading && !loadError && isImage && imageUrl && (
          <div className="flex flex-col items-center gap-4">
            <img
              src={imageUrl}
              alt={target.caption || target.name}
              className="max-h-[70vh] rounded-xl border border-[#27272a] bg-white/5 object-contain"
            />
            {ocrResult && (
              <div className="w-full max-w-2xl rounded-xl border border-[#10b981]/30 bg-[#0c0c0f] p-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-[#34d399]">
                    WINDOWS OCR EXTRACTED TEXT (INDEXED FOR SEARCH &amp; MENTOR)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onAskAboutTarget(
                        `Based on my note image "${target.relPath}" (OCR text below), quiz me or help me derive the key concepts:\n\n${ocrResult}`,
                      )
                    }
                    className="rounded bg-[#10b981] px-2 py-0.5 text-[11px] font-semibold text-[#08080a]"
                  >
                    Study OCR Text
                  </button>
                </div>
                <pre className="whitespace-pre-wrap font-mono text-xs text-[#e4e4e7]">
                  {ocrResult}
                </pre>
              </div>
            )}
          </div>
        )}

        {!isLoading && !loadError && isMarkdown && (
          <div className="study-prose mx-auto max-w-4xl rounded-2xl border border-white/[0.08] bg-[#121317] p-6 md:p-8">
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[rehypeLiteralBr, [rehypeKatex, { strict: false }]]}
            >
              {normalizeStudyMarkdown(textContent)}
            </ReactMarkdown>
          </div>
        )}

        {!isLoading && !loadError && !isPdf && !isImage && !isMarkdown && !isOffice && (
          <pre className="mx-auto max-w-4xl overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#121317] p-5 font-mono text-xs leading-relaxed text-[#e4e4e7]">
            {textContent}
          </pre>
        )}

        {!isLoading && !loadError && isOffice && (
          <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-white/[0.08] bg-[#121317] p-6">
            <div className="flex items-center justify-between">
              <h4 className="font-display text-base font-semibold text-white">
                Indexed Outline &amp; Slide Preview
              </h4>
              <button
                type="button"
                onClick={() => getStudyAPI().fs.openExternalPath(target.absPath)}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3.5 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:brightness-110"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open in PowerPoint / Word</span>
              </button>
            </div>
            {matchedOfficeMeta?.headings.length ? (
              <ul className="space-y-1.5 text-xs text-stone-200">
                {matchedOfficeMeta.headings.map((h, i) => (
                  <li key={i} className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5">
                    {h.page ? <span className="mr-2 font-sans font-semibold tabular-nums text-[#7aa8ff]">Slide {h.page}</span> : null}
                    {h.title}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[#9ca3af]">
                No outline headings extracted. Use <strong>Open in PowerPoint / Word</strong> to view full slides.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (pinnedSplit) {
    return readerCard;
  }

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-[60] flex items-center justify-center bg-black/80 p-3 md:p-5"
      onClick={onClose}
    >
      {readerCard}
    </div>
  );
};
