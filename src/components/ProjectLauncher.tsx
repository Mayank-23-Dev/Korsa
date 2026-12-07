import React, { useRef, useState } from 'react';
import {
  FolderPlus,
  UploadCloud,
  Trash2,
  ArrowRight,
  Sparkles,
  FileText,
  Image as ImageIcon,
  GraduationCap,
  Layers,
  Mic,
  NotebookPen,
  QrCode,
  Search,
  Smartphone,
  FileUp,
  X,
  Loader2,
} from 'lucide-react';
import type { StudyProject } from '@/types/study';
import { Badge } from '@/components/ui/badge';
import { GlowCard } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getStudyAPI, isElectronDesktop } from '@/lib/studyApiClient';
import {
  hasNativeDirectoryPicker,
  normalizeWebkitFileList,
  pickMobileDirectoryFiles,
  type MobileImportedFileInput,
} from '@/lib/mobileVault';

interface ProjectLauncherProps {
  projects: StudyProject[];
  isLoading: boolean;
  onCreateFromDirectory: (dirPath: string) => Promise<void>;
  onCreateFromMobileFiles?: (
    courseName: string,
    items: MobileImportedFileInput[],
    onProgress?: (done: number, total: number, currentFile?: string) => void,
  ) => Promise<void>;
  onSelectProject: (project: StudyProject) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onOpenCourseQr?: (project: StudyProject) => void;
  onOpenPhoneSync?: () => void;
}

export const ProjectLauncher: React.FC<ProjectLauncherProps> = ({
  projects,
  isLoading,
  onCreateFromDirectory,
  onCreateFromMobileFiles,
  onSelectProject,
  onDeleteProject,
  onOpenCourseQr,
  onOpenPhoneSync,
}) => {
  const isDesktop = isElectronDesktop();
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [showMobileAddModal, setShowMobileAddModal] = useState(false);
  const [mobileCourseName, setMobileCourseName] = useState('');
  const [mobileImportProgress, setMobileImportProgress] = useState<{
    done: number;
    total: number;
    file?: string;
  } | null>(null);
  const mobileDirInputRef = useRef<HTMLInputElement>(null);
  const mobileFilesInputRef = useRef<HTMLInputElement>(null);

  const runMobileImport = async (courseName: string, items: MobileImportedFileInput[]) => {
    if (!onCreateFromMobileFiles || items.length === 0) return;
    setError(null);
    setMobileImportProgress({ done: 0, total: items.length });
    try {
      await onCreateFromMobileFiles(courseName, items, (done, total, file) => {
        setMobileImportProgress({ done, total, file });
      });
      setShowMobileAddModal(false);
      setMobileCourseName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMobileImportProgress(null);
    }
  };

  const handleMobilePickFolder = async () => {
    setError(null);
    if (!hasNativeDirectoryPicker()) {
      // Trigger synchronously inside the click gesture so mobile browsers never block the chooser
      mobileDirInputRef.current?.click();
      return;
    }
    try {
      const res = await pickMobileDirectoryFiles();
      if (!res) return;
      if (res.files.length === 0) {
        setError('That folder appears empty. Try picking another folder or individual files.');
        return;
      }
      const title = mobileCourseName.trim() || res.folderName;
      await runMobileImport(title, res.files);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBrowse = async () => {
    setError(null);
    if (!isDesktop) {
      onOpenPhoneSync?.();
      return;
    }
    const picked = await getStudyAPI().dialog.pickDirectory();
    if (picked) {
      try {
        await onCreateFromDirectory(picked);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    setError(null);

    if (!isDesktop) {
      onOpenPhoneSync?.();
      return;
    }

    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const droppedPath = getStudyAPI().getDroppedFilePath(file);
    if (!droppedPath) {
      setError('Could not resolve the dropped directory path. Please use Browse Folder.');
      return;
    }

    try {
      await onCreateFromDirectory(droppedPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredProjects = projects.filter((p) => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.rootPath.toLowerCase().includes(q);
  });

  return (
    <div className="relative z-10 min-h-0 flex-1 overflow-y-auto bg-transparent px-4 py-5 sm:px-8 md:px-12 md:py-10">
      <div className="mx-auto max-w-6xl space-y-5 sm:space-y-7">
        {/* Korsa Hero Banner */}
        <section className="animate-scale-in relative isolate overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/95 px-5 py-6 shadow-[0_24px_64px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.06)] sm:px-10 sm:py-10">
          {/* Subtle Grid Overlay */}
          <div
            aria-hidden="true"
            className="bhauti-grid-bg pointer-events-none absolute inset-0 opacity-35 [mask-image:radial-gradient(circle_at_22%_20%,black,transparent_78%)]"
          />
          {/* Cobalt Depth Accent */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_80%_30%,rgba(79,124,255,0.16),transparent_52%),radial-gradient(circle_at_18%_20%,rgba(50,88,216,0.14),transparent_48%)]"
          />
          {/* Orbital Geometry Ring */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-8 top-1/2 hidden h-[250px] w-[250px] -translate-y-1/2 lg:block"
          >
            <div className="relative h-full w-full rounded-full border border-dashed border-[#4f7cff]/25">
              <span className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rounded-full bg-[#6094ff] shadow-[0_0_14px_#4f7cff]" />
            </div>
            <div className="absolute inset-8 rounded-full border border-white/[0.08]" />
            <div className="absolute inset-16 flex items-center justify-center rounded-full border border-white/[0.1] bg-[#16181f] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <GraduationCap className="h-9 w-9 text-[#6094ff]" />
            </div>
          </div>

          <div className="relative z-10 max-w-2xl space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-[#1b1d24] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                <img
                  src="./logo.png"
                  alt="Korsa"
                  className="h-9 w-9 object-contain"
                />
              </div>
              <span className="font-display text-xl font-semibold tracking-tight text-white">Korsa</span>
              <Badge variant="cobalt" className="px-2.5 py-1 text-[11px]">
                <Sparkles className="h-3 w-3 text-[#6094ff]" />
                <span>Local-First Study Workspace</span>
              </Badge>
            </div>

            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
              Study by{' '}
              <span className="bg-gradient-to-r from-[#a5c0ff] via-[#7aa8ff] to-[#4f7cff] bg-clip-text text-transparent">
                deriving
              </span>
              , not just reading.
            </h1>

            <p className="hidden text-sm leading-relaxed text-[#9ca3af] sm:block sm:text-base">
              Drop any semester or course directory to keep its exact folder hierarchy, PDFs, slides, and
              handwritten notes. Break units into sub-sub-topics, dictate with /voice (F5/F6), and inspect
              diagrams inline at crisp 100% scale.
            </p>
            <p className="text-xs leading-relaxed text-[#9ca3af] sm:hidden">
              Add a course folder directly from your phone or scan a Course QR from Korsa desktop for offline study.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1 sm:gap-3">
              <button
                type="button"
                onClick={handleBrowse}
                disabled={isLoading || Boolean(mobileImportProgress)}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_16px_rgba(50,88,216,0.38)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
              >
                {isDesktop ? <FolderPlus className="h-4 w-4" /> : <QrCode className="h-4 w-4" />}
                <span>
                  {isDesktop
                    ? isLoading
                      ? 'Scanning & Indexing...'
                      : 'Browse Course Folder'
                    : 'Scan Course QR'}
                </span>
              </button>
              {!isDesktop && onCreateFromMobileFiles && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setShowMobileAddModal(true);
                  }}
                  disabled={isLoading || Boolean(mobileImportProgress)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.14] bg-white/[0.06] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition hover:border-[#4f7cff]/60 hover:bg-[#4f7cff]/15 active:scale-[0.98] disabled:opacity-50"
                >
                  <FolderPlus className="h-4 w-4 text-[#6094ff]" />
                  <span>Add Folder / Files</span>
                </button>
              )}
              {isDesktop && onOpenPhoneSync && (
                <button
                  type="button"
                  onClick={onOpenPhoneSync}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3.5 text-xs font-medium text-white transition hover:border-white/[0.2] hover:bg-white/[0.09]"
                >
                  <Smartphone className="h-4 w-4 text-[#6094ff]" />
                  <span>Sync to Phone</span>
                </button>
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9ca3af]">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                  <Layers className="h-3.5 w-3.5 text-[#6094ff]" />
                  <span>PDF Deep-Links</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                  <Mic className="h-3.5 w-3.5 text-[#34d399]" />
                  <span>/voice Dictate &amp; Live</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5">
                  <NotebookPen className="h-3.5 w-3.5 text-[#fbbf24]" />
                  <span>Revision Notebook</span>
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Drag & Drop Directory Zone (Desktop only) */}
        {isDesktop && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`group relative flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-7 text-center transition-all duration-200 ${
              isDragging
                ? 'border-[#4f7cff] bg-[#4f7cff]/10 shadow-[0_0_28px_rgba(79,124,255,0.16)]'
                : 'border-white/[0.1] bg-[#121317]/80 hover:border-white/[0.2] hover:bg-[#14161b]'
            }`}
          >
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04] text-[#6094ff] transition-transform duration-200 group-hover:scale-105">
              <UploadCloud className="h-5 w-5" />
            </div>
            <h2 className="font-display text-sm font-semibold text-white sm:text-base">
              Drag &amp; drop a course or semester folder anywhere here
            </h2>
            <p className="mt-1 max-w-md text-xs text-[#71717a]">
              Preserves nested directories locally without moving or modifying any source files on disk.
            </p>

            {error && (
              <div className="mt-3 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}
          </div>
        )}

        {/* Course Workspaces */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
            <div className="flex items-center gap-2.5">
              <GraduationCap className="h-4 w-4 text-[#6094ff]" />
              <h3 className="font-display text-[15px] font-semibold tracking-tight text-white">
                Course Workspaces
              </h3>
              <Badge variant="default">{projects.length}</Badge>
            </div>

            {projects.length > 1 && (
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#71717a]" />
                <Input
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter courses..."
                  className="h-9 rounded-xl border-white/[0.08] bg-[#121317] pl-9 text-xs text-white placeholder-[#71717a]"
                />
              </div>
            )}
          </div>

          {filteredProjects.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#121317] p-8 text-center text-sm text-[#9ca3af]">
              {projects.length === 0 ? (
                <>
                  No courses indexed yet. Drag in a folder like{' '}
                  <span className="font-medium text-white">D:\College\Sem 3</span> to start.
                </>
              ) : (
                'No matching course workspaces.'
              )}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((proj) => (
                <GlowCard
                  key={proj.id}
                  onClick={() => onSelectProject(proj)}
                  className="animate-slide-up cursor-pointer p-5"
                >
                  <div className="flex h-full flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04]">
                          <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden="true">
                            <path
                              d="M3 6.75C3 5.507 4.007 4.5 5.25 4.5H9.172C9.769 4.5 10.341 4.737 10.763 5.159L11.841 6.237C12.263 6.659 12.835 6.896 13.432 6.896H18.75C19.993 6.896 21 7.903 21 9.146V17.25C21 18.493 19.993 19.5 18.75 19.5H5.25C4.007 19.5 3 18.493 3 17.25V6.75Z"
                              fill="#3258d8"
                            />
                            <rect x="3" y="8.2" width="18" height="11.3" rx="2.4" fill="#4f7cff" />
                          </svg>
                        </div>
                        <div className="flex items-center gap-1">
                          {onOpenCourseQr && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenCourseQr(proj);
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 text-[11px] font-medium text-[#7aa8ff] transition hover:border-[#4f7cff]/50 hover:bg-[#4f7cff]/15 hover:text-white"
                              title={
                                isDesktop
                                  ? `Show QR code to sync "${proj.name}" to Android`
                                  : `Re-sync or view offline status for "${proj.name}"`
                              }
                            >
                              <QrCode className="h-3 w-3" />
                              <span>QR</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteProject(proj.id);
                            }}
                            className="rounded-lg p-1.5 text-[#71717a] opacity-65 transition hover:bg-red-500/15 hover:text-red-400 hover:opacity-100"
                            title="Remove workspace (keeps original files intact)"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <h4 className="mt-4 font-display text-[15px] font-semibold tracking-tight text-white transition-colors group-hover:text-[#93b7ff]">
                        {proj.name}
                      </h4>
                      <p
                        className="mt-1 truncate font-sans text-xs text-[#71717a]"
                        title={proj.rootPath}
                      >
                        {proj.rootPath}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center justify-between border-t border-white/[0.07] pt-3.5 text-xs text-[#9ca3af]">
                      <div className="flex items-center gap-2">
                        <Badge variant="default">
                          <FileText className="h-3 w-3 text-[#6094ff]" />
                          <span>{proj.totalFiles ?? '—'} files</span>
                        </Badge>
                        <Badge variant="default">
                          <ImageIcon className="h-3 w-3 text-[#f07850]" />
                          <span>{proj.totalDiagrams ?? '—'} figs</span>
                        </Badge>
                      </div>
                      <ArrowRight className="h-4 w-4 text-[#71717a] transition-transform duration-200 group-hover:translate-x-1 group-hover:text-white" />
                    </div>
                  </div>
                </GlowCard>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Hidden Mobile Folder & Multi-File Pickers */}
      <input
        ref={mobileDirInputRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        onChange={(e) => {
          const list = e.target.files;
          if (!list || list.length === 0) return;
          const normalized = normalizeWebkitFileList(list, true);
          e.target.value = '';
          const title = mobileCourseName.trim() || normalized.folderName;
          void runMobileImport(title, normalized.files);
        }}
      />
      <input
        ref={mobileFilesInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const list = e.target.files;
          if (!list || list.length === 0) return;
          const normalized = normalizeWebkitFileList(list, false);
          e.target.value = '';
          const title = mobileCourseName.trim() || 'Mobile Course';
          void runMobileImport(title, normalized.files);
        }}
      />

      {/* Mobile Add Folder / Files Modal */}
      {showMobileAddModal && !isDesktop && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => {
            if (!mobileImportProgress) setShowMobileAddModal(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#121317] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderPlus className="h-4 w-4 text-[#6094ff]" />
                <h3 className="font-display text-sm font-semibold text-white">
                  Add Course Folder from Phone
                </h3>
              </div>
              <button
                type="button"
                disabled={Boolean(mobileImportProgress)}
                onClick={() => setShowMobileAddModal(false)}
                className="rounded-lg p-1 text-[#71717a] hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-[#9ca3af]">
              Import a folder of PDFs, handwritten images, or Markdown notes straight into offline Korsa storage.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#a1a1aa]">
                  Course / Folder Name (optional)
                </label>
                <Input
                  value={mobileCourseName}
                  disabled={Boolean(mobileImportProgress)}
                  onChange={(e) => setMobileCourseName(e.target.value)}
                  placeholder="e.g., CS303 Operating Systems"
                />
              </div>

              {error && (
                <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {error}
                </div>
              )}

              {mobileImportProgress ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-[#4f7cff]/35 bg-[#4f7cff]/10 px-3.5 py-3 text-xs text-[#93c5fd]">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#6094ff]" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      Importing &amp; indexing {mobileImportProgress.done} / {mobileImportProgress.total}…
                    </p>
                    {mobileImportProgress.file && (
                      <p className="truncate text-[11px] text-[#7aa8ff]">{mobileImportProgress.file}</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => void handleMobilePickFolder()}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/[0.16] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-3 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition hover:brightness-110 active:scale-[0.98]"
                  >
                    <FolderPlus className="h-4 w-4" />
                    <span>Pick Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => mobileFilesInputRef.current?.click()}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 text-xs font-medium text-white transition hover:border-[#4f7cff]/50 hover:bg-white/[0.09] active:scale-[0.98]"
                  >
                    <FileUp className="h-4 w-4 text-[#34d399]" />
                    <span>Pick Files</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
