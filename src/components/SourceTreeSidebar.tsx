import React, { useMemo, useRef, useState, useEffect } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Search,
  RefreshCw,
  CheckSquare,
  Square,
  MinusSquare,
  Eye,
  Layers,
  Pencil,
  Trash2,
  X,
  RotateCcw,
  GripVertical,
  UploadCloud,
  Award,
  MessageSquare,
  Globe,
  Plus,
  SlidersHorizontal,
  FolderPlus,
  FileUp,
  Loader2,
} from 'lucide-react';
import type { ChatThread, DiagramRef, FileNode, SourceIndex } from '@/types/study';
import { getStudyAPI, isElectronDesktop } from '@/lib/studyApiClient';
import {
  hasNativeDirectoryPicker,
  normalizeWebkitFileList,
  pickMobileDirectoryFiles,
  type MobileImportedFileInput,
} from '@/lib/mobileVault';

/** Modern filled cobalt-blue folder icon inspired by Taskplus sidebar design. */
const SidebarFolderIcon: React.FC<{ open: boolean; className?: string }> = ({
  open,
  className = 'h-4 w-4 shrink-0',
}) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M3 6.75C3 5.507 4.007 4.5 5.25 4.5H9.172C9.769 4.5 10.341 4.737 10.763 5.159L11.841 6.237C12.263 6.659 12.835 6.896 13.432 6.896H18.75C19.993 6.896 21 7.903 21 9.146V17.25C21 18.493 19.993 19.5 18.75 19.5H5.25C4.007 19.5 3 18.493 3 17.25V6.75Z"
      fill={open ? '#3b66f5' : '#3258d8'}
    />
    {open ? (
      <path
        d="M3.15 10.6C3.31 9.81 4.01 9.25 4.82 9.25H20.18C20.99 9.25 21.62 9.95 21.48 10.75L20.16 17.9C20.02 18.82 19.22 19.5 18.29 19.5H5.25C4.15 19.5 3.31 18.54 3.51 17.46L3.15 10.6Z"
        fill="#6094ff"
      />
    ) : (
      <rect x="3" y="8.2" width="18" height="11.3" rx="2.4" fill="#4f7cff" />
    )}
    <path
      d="M5.5 9.1H18.5"
      stroke="rgba(255,255,255,0.28)"
      strokeWidth="0.9"
      strokeLinecap="round"
    />
  </svg>
);

/** Crisp tinted document icon matched to dark obsidian sidebar styling. */
const SidebarFileIcon: React.FC<{ ext?: string; className?: string }> = ({
  ext = '',
  className = 'h-4 w-4 shrink-0',
}) => {
  const lower = ext.toLowerCase();
  const isPdf = lower === '.pdf';
  const isSlides = lower === '.ppt' || lower === '.pptx';
  const isImage = ['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif', '.bmp'].includes(lower);
  const isCode = ['.py', '.java', '.c', '.cpp', '.ts', '.tsx', '.js', '.jsx', '.md'].includes(lower);

  const accent = isPdf
    ? '#fb7185'
    : isSlides
      ? '#fbbf24'
      : isImage
        ? '#38bdf8'
        : isCode
          ? '#34d399'
          : '#94a3b8';

  const bodyFill = isPdf
    ? 'rgba(251,113,133,0.12)'
    : isSlides
      ? 'rgba(251,191,36,0.12)'
      : isImage
        ? 'rgba(56,189,248,0.12)'
        : isCode
          ? 'rgba(52,211,153,0.12)'
          : 'rgba(148,163,184,0.1)';

  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M6.25 3.5H13.8L18.5 8.2V18.25C18.5 19.493 17.493 20.5 16.25 20.5H6.25C5.007 20.5 4 19.493 4 18.25V5.75C4 4.507 5.007 3.5 6.25 3.5Z"
        fill={bodyFill}
        stroke={accent}
        strokeOpacity="0.65"
        strokeWidth="1.35"
      />
      <path
        d="M13.5 3.5V7.2C13.5 7.918 14.082 8.5 14.8 8.5H18.5"
        stroke={accent}
        strokeOpacity="0.65"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      {isImage ? (
        <>
          <circle cx="9.2" cy="11.4" r="1.2" fill={accent} />
          <path
            d="M6.8 16.6L9.7 13.6L12 15.6L14 14L16 16.6"
            stroke={accent}
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : isCode ? (
        <path
          d="M9.6 12.2L7.5 14.2L9.6 16.2M13.2 12.2L15.3 14.2L13.2 16.2"
          stroke={accent}
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <>
          <path d="M7.5 12.3H15" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
          <path d="M7.5 15.6H12.4" stroke={accent} strokeOpacity="0.8" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
};
import {
  applyVirtualLayout,
  collectAllFiles,
  excludeTreeNodes,
  filterFileTree,
  formatBytes,
  getNodeSelectionState,
  isPathExcluded,
  toggleNodeSelection,
} from '@/utils/sourceTree';

interface SourceTreeSidebarProps {
  projectId: string;
  width?: number;
  tree: FileNode[];
  selectedPaths: string[];
  excludedPaths: string[];
  pyqPaths: string[];
  expandedFolders: string[];
  virtualMoves: Record<string, string>;
  virtualOrder: Record<string, string[]>;
  sourceIndex: SourceIndex | null;
  isIndexing: boolean;
  threads: ChatThread[];
  activeThreadId: string;
  isStreaming: boolean;
  onSelectThread: (threadId: string) => void;
  onCreateThread: (title?: string) => void;
  onRenameThread: (threadId: string, title: string) => void;
  onDeleteThread: (threadId: string) => void;
  onDeleteThreads: (threadIds: string[]) => void;
  onClearGlobalChat: () => void;
  onChangeSelectedPaths: (nextPaths: string[]) => void;
  onChangeExpandedFolders: (next: string[]) => void;
  onTogglePyqPath: (node: FileNode) => void;
  onReindex: () => Promise<void>;
  onOpenFileInReader: (node: FileNode, diagram?: DiagramRef) => void;
  onRenameNode: (node: FileNode, newName: string) => Promise<void>;
  onRemoveNode: (node: FileNode) => Promise<void>;
  onRestoreExcludedPath: (relPath: string) => Promise<void>;
  onRestoreAllExcluded: () => Promise<void>;
  onAddExternalPaths: (absPaths: string[]) => Promise<void>;
  onAddMobileFiles?: (
    items: MobileImportedFileInput[],
    folderPrefix?: string,
    onProgress?: (done: number, total: number, currentFile?: string) => void,
  ) => Promise<void>;
  onCreateMobileFolder?: (folderPath: string) => Promise<void>;
  onVirtualDrop: (
    draggedRelPath: string,
    targetRelPath: string,
    position: 'before' | 'after' | 'inside',
  ) => Promise<void>;
  onResetVirtualLayout: () => Promise<void>;
}

export const SourceTreeSidebar: React.FC<SourceTreeSidebarProps> = React.memo(({
  projectId,
  width,
  tree,
  selectedPaths,
  excludedPaths,
  pyqPaths,
  expandedFolders,
  virtualMoves,
  virtualOrder,
  sourceIndex,
  isIndexing,
  threads,
  activeThreadId,
  isStreaming,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
  onDeleteThreads,
  onClearGlobalChat,
  onChangeSelectedPaths,
  onChangeExpandedFolders,
  onTogglePyqPath,
  onReindex,
  onOpenFileInReader,
  onRenameNode,
  onRemoveNode,
  onRestoreExcludedPath,
  onRestoreAllExcluded,
  onAddExternalPaths,
  onAddMobileFiles,
  onCreateMobileFolder,
  onVirtualDrop,
  onResetVirtualLayout,
}) => {
  const isDesktop = isElectronDesktop();
  const [tab, setTab] = useState<'tree' | 'diagrams' | 'chats'>('tree');
  const [query, setQuery] = useState('');
  const [newChatTitle, setNewChatTitle] = useState('');
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [threadDraft, setThreadDraft] = useState('');
  const [managingChats, setManagingChats] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(null);
  const [confirmClearGlobal, setConfirmClearGlobal] = useState(false);
  const expanded = useMemo(() => new Set(expandedFolders), [expandedFolders]);
  const [renamingNode, setRenamingNode] = useState<FileNode | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [showExcluded, setShowExcluded] = useState(false);
  const [fsBusy, setFsBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isExternalDragOver, setIsExternalDragOver] = useState(false);
  const [draggingRelPath, setDraggingRelPath] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    targetRelPath: string;
    position: 'before' | 'after' | 'inside';
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const mobileDirInputRef = useRef<HTMLInputElement>(null);
  const mobileFilesInputRef = useRef<HTMLInputElement>(null);
  const lastExpandedProjectRef = useRef<string | null>(null);
  const [creatingMobileFolder, setCreatingMobileFolder] = useState(false);
  const [newFolderDraft, setNewFolderDraft] = useState('');
  const [mobileTargetFolder, setMobileTargetFolder] = useState<string>('');
  const [mobileImportStatus, setMobileImportStatus] = useState<string | null>(null);

  const runMobileImport = async (items: MobileImportedFileInput[], folderPrefix?: string) => {
    if (!onAddMobileFiles || items.length === 0) return;
    setActionError(null);
    setMobileImportStatus(`Importing ${items.length} file${items.length === 1 ? '' : 's'}…`);
    try {
      await onAddMobileFiles(items, folderPrefix, (done, total, currentFile) => {
        setMobileImportStatus(
          currentFile ? `Indexing ${done}/${total}: ${currentFile}` : `Indexing ${done}/${total}…`,
        );
      });
      if (folderPrefix) {
        onChangeExpandedFolders(Array.from(new Set([...expandedFolders, folderPrefix])));
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setMobileImportStatus(null);
      setMobileTargetFolder('');
    }
  };

  const handleMobilePickFolder = async () => {
    setActionError(null);
    if (!hasNativeDirectoryPicker()) {
      mobileDirInputRef.current?.click();
      return;
    }
    try {
      const res = await pickMobileDirectoryFiles();
      if (!res) return;
      if (res.files.length === 0) {
        setActionError('Selected folder is empty.');
        return;
      }
      const prefix = mobileTargetFolder
        ? `${mobileTargetFolder}/${res.folderName}`
        : res.folderName;
      await runMobileImport(res.files, prefix);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const commitCreateMobileFolder = async () => {
    const clean = newFolderDraft.trim().replace(/[\\/]+/g, '/').replace(/^\/+|\/+$/g, '');
    setCreatingMobileFolder(false);
    setNewFolderDraft('');
    if (!clean || !onCreateMobileFolder) return;
    setActionError(null);
    try {
      await onCreateMobileFolder(clean);
      onChangeExpandedFolders(Array.from(new Set([...expandedFolders, clean])));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const visibleTree = useMemo(
    () => applyVirtualLayout(excludeTreeNodes(tree, excludedPaths), virtualMoves, virtualOrder),
    [tree, excludedPaths, virtualMoves, virtualOrder],
  );
  const hasVirtualLayout =
    Object.keys(virtualMoves).length > 0 || Object.keys(virtualOrder).length > 0;
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const pyqSet = useMemo(() => new Set(pyqPaths), [pyqPaths]);
  const filteredTree = useMemo(() => filterFileTree(visibleTree, query), [visibleTree, query]);
  const allFiles = useMemo(() => collectAllFiles(visibleTree), [visibleTree]);

  // Expand top-level folders automatically only when opening a project with no saved folder state
  useEffect(() => {
    if (tree.length === 0 || lastExpandedProjectRef.current === projectId) return;
    lastExpandedProjectRef.current = projectId;
    if (expandedFolders.length > 0) return;
    const initial: string[] = [];
    for (const node of tree) {
      if (node.isDir) initial.push(node.relPath);
    }
    if (initial.length > 0) onChangeExpandedFolders(initial);
  }, [projectId, tree, expandedFolders.length, onChangeExpandedFolders]);

  // Auto-focus inline rename input and select base name before extension
  useEffect(() => {
    if (!renamingNode || !renameInputRef.current) return;
    const input = renameInputRef.current;
    input.focus();
    const dotIdx = !renamingNode.isDir ? renamingNode.name.lastIndexOf('.') : -1;
    if (dotIdx > 0) {
      input.setSelectionRange(0, dotIdx);
    } else {
      input.select();
    }
  }, [renamingNode]);

  // '/' shortcut focuses search input (matching IIT Bhauti UX)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filteredDiagrams = useMemo(() => {
    if (!sourceIndex) return [];
    const q = query.trim().toLowerCase();
    const list = sourceIndex.diagrams.filter((d) => {
      if (isPathExcluded(d.file, excludedPaths)) return false;
      if (!q) return true;
      return (
        d.caption.toLowerCase().includes(q) ||
        d.file.toLowerCase().includes(q) ||
        d.figLabel.toLowerCase().includes(q)
      );
    });
    return list.slice(0, 120);
  }, [sourceIndex, excludedPaths, query]);

  const toggleExpand = (relPath: string) => {
    const next = new Set(expanded);
    if (next.has(relPath)) next.delete(relPath);
    else next.add(relPath);
    onChangeExpandedFolders(Array.from(next));
  };

  const renderIcon = (node: FileNode, isOpen: boolean) => {
    if (node.isDir) {
      return <SidebarFolderIcon open={isOpen} className="h-[17px] w-[17px] shrink-0" />;
    }
    return <SidebarFileIcon ext={node.ext} className="h-[17px] w-[17px] shrink-0" />;
  };

  const beginRename = (node: FileNode) => {
    setActionError(null);
    setRenamingNode(node);
    setRenameDraft(node.name);
  };

  const cancelRename = () => {
    setRenamingNode(null);
    setRenameDraft('');
  };

  const commitRename = async () => {
    if (!renamingNode || fsBusy) return;
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === renamingNode.name) {
      cancelRename();
      return;
    }
    setFsBusy(true);
    setActionError(null);
    try {
      await onRenameNode(renamingNode, trimmed);
      setRenamingNode(null);
      setRenameDraft('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setFsBusy(false);
    }
  };

  const handleRemoveFromContext = async (node: FileNode) => {
    if (fsBusy) return;
    setFsBusy(true);
    setActionError(null);
    try {
      await onRemoveNode(node);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setFsBusy(false);
    }
  };

  const renderNode = (node: FileNode, depth = 0) => {
    const isOpen = query.trim().length > 0 || expanded.has(node.relPath);
    const selState = getNodeSelectionState(node, selectedSet);
    const isRenaming = renamingNode?.relPath === node.relPath;
    const isBeingDragged = draggingRelPath === node.relPath;
    const isDropTarget = dropIndicator?.targetRelPath === node.relPath;
    const dropPos = isDropTarget ? dropIndicator?.position : null;

    return (
      <div key={node.relPath}>
        <div
          draggable={!isRenaming}
          onDragStart={(e) => {
            if (isRenaming) return;
            e.stopPropagation();
            setDraggingRelPath(node.relPath);
            e.dataTransfer.effectAllowed = 'copyMove';
            e.dataTransfer.setData(
              'application/x-study-node',
              JSON.stringify({
                relPath: node.relPath,
                name: node.name,
                isDir: node.isDir,
                absPath: node.absPath,
              }),
            );
            e.dataTransfer.setData('text/plain', node.relPath);
          }}
          onDragEnd={() => {
            setDraggingRelPath(null);
            setDropIndicator(null);
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('application/x-study-node')) return;
            if (!draggingRelPath || draggingRelPath === node.relPath) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientY - rect.top) / Math.max(rect.height, 1);
            let position: 'before' | 'after' | 'inside' = 'after';
            if (node.isDir) {
              if (ratio < 0.25) position = 'before';
              else if (ratio > 0.75) position = 'after';
              else position = 'inside';
            } else {
              position = ratio < 0.5 ? 'before' : 'after';
            }
            setDropIndicator({ targetRelPath: node.relPath, position });
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes('application/x-study-node')) return;
            e.preventDefault();
            e.stopPropagation();
            const raw = e.dataTransfer.getData('application/x-study-node');
            const currentIndicator = dropIndicator;
            setDraggingRelPath(null);
            setDropIndicator(null);
            if (!raw) return;
            try {
              const dragged = JSON.parse(raw) as { relPath: string };
              const pos =
                currentIndicator?.targetRelPath === node.relPath
                  ? currentIndicator.position
                  : node.isDir
                    ? 'inside'
                    : 'after';
              if (pos === 'inside' && node.isDir) {
                const next = new Set(expanded);
                next.add(node.relPath);
                onChangeExpandedFolders(Array.from(next));
              }
              onVirtualDrop(dragged.relPath, node.relPath, pos);
            } catch {
              // Ignore invalid drag payload
            }
          }}
          className={`group relative flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[12.5px] leading-snug transition ${
            isBeingDragged ? 'opacity-40' : 'hover:bg-white/[0.05]'
          } ${
            dropPos === 'inside' ? 'ring-1 ring-[#38bdf8] bg-[#38bdf8]/15' : ''
          } ${dropPos === 'before' ? 'border-t-2 border-t-[#38bdf8]' : ''} ${
            dropPos === 'after' ? 'border-b-2 border-b-[#38bdf8]' : ''
          }`}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
        >
          <span
            className="hidden h-4 w-3 shrink-0 cursor-grab items-center justify-center text-[#52525b] group-hover:inline-flex"
            title="Drag to reorganize in sidebar or drop into Mentor Chat"
          >
            <GripVertical className="h-3 w-3" />
          </span>
          {node.isDir ? (
            <button
              type="button"
              onClick={() => toggleExpand(node.relPath)}
              className="flex h-4 w-4 shrink-0 items-center justify-center text-[#71717a] hover:text-[#f5f5f4]"
            >
              {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => onChangeSelectedPaths(toggleNodeSelection(node, selectedPaths))}
            className="flex h-4 w-4 shrink-0 items-center justify-center text-[#a1a1aa] hover:text-[#38bdf8]"
            title={selState === 'checked' ? 'Remove from AI context' : 'Add to AI context'}
          >
            {selState === 'checked' && <CheckSquare className="h-3.5 w-3.5 text-[#38bdf8]" />}
            {selState === 'indeterminate' && <MinusSquare className="h-3.5 w-3.5 text-[#38bdf8]/80" />}
            {selState === 'unchecked' && <Square className="h-3.5 w-3.5 text-[#52525b]" />}
          </button>

          {renderIcon(node, isOpen)}

          {isRenaming ? (
            <input
              ref={renameInputRef}
              value={renameDraft}
              disabled={fsBusy}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelRename();
                }
              }}
              onBlur={() => {
                if (!fsBusy) cancelRename();
              }}
              className="min-w-0 flex-1 rounded border border-[#38bdf8] bg-[#08080a] px-1.5 py-0.5 text-xs text-white focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => (node.isDir ? toggleExpand(node.relPath) : onOpenFileInReader(node))}
              className="min-w-0 flex-1 truncate text-left text-[#e4e4e7] group-hover:text-white"
              title={node.relPath}
            >
              {node.name}
            </button>
          )}

          {!isRenaming && pyqSet.has(node.relPath) && (
            <span className="shrink-0 rounded border border-[#f59e0b]/40 bg-[#f59e0b]/15 px-1.5 py-0.5 font-sans text-[9.5px] font-semibold text-[#fbbf24]">
              PYQ
            </span>
          )}

          {!isRenaming && !isDesktop && node.isDir && onAddMobileFiles && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMobileTargetFolder(node.relPath);
                mobileFilesInputRef.current?.click();
              }}
              className="shrink-0 rounded p-1 text-[#71717a] hover:bg-[#27272a] hover:text-[#6094ff]"
              title={`Add files into "${node.name}"`}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}

          {!isRenaming && (
            <div className="hidden shrink-0 items-center gap-0.5 group-hover:inline-flex">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePyqPath(node);
                }}
                className={`rounded p-0.5 hover:bg-[#27272a] ${
                  pyqSet.has(node.relPath) ? 'text-[#fbbf24]' : 'text-[#71717a] hover:text-[#fbbf24]'
                }`}
                title="Tag/untag as PYQ Question Paper"
              >
                <Award className="h-3 w-3" />
              </button>
              {!node.isDir && (
                <button
                  type="button"
                  onClick={() => onOpenFileInReader(node)}
                  className="rounded p-0.5 text-[#71717a] hover:bg-[#27272a] hover:text-[#38bdf8]"
                  title={`Open ${node.name} (${formatBytes(node.sizeBytes)})`}
                >
                  <Eye className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  beginRename(node);
                }}
                className="rounded p-0.5 text-[#71717a] hover:bg-[#27272a] hover:text-[#38bdf8]"
                title={`Rename ${node.isDir ? 'folder' : 'file'}`}
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveFromContext(node);
                }}
                className="rounded p-0.5 text-[#71717a] hover:bg-red-500/15 hover:text-red-400"
                title={`Remove ${node.isDir ? 'folder' : 'file'} from context & sidebar (keeps original on disk)`}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {node.isDir && isOpen && node.children?.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  const findFileNodeByRel = (nodes: FileNode[], rel: string): FileNode | null => {
    for (const n of nodes) {
      if (!n.isDir && n.relPath === rel) return n;
      if (n.isDir && n.children) {
        const hit = findFileNodeByRel(n.children, rel);
        if (hit) return hit;
      }
    }
    return null;
  };

  const handleSidebarDragOver = (e: React.DragEvent<HTMLElement>) => {
    const hasFiles = e.dataTransfer.types.includes('Files');
    const isInternal = e.dataTransfer.types.includes('application/x-study-node');
    if (hasFiles && !isInternal) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setIsExternalDragOver(true);
    }
  };

  const handleSidebarDrop = async (e: React.DragEvent<HTMLElement>) => {
    const isInternal = e.dataTransfer.types.includes('application/x-study-node');
    if (isInternal) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;

    e.preventDefault();
    e.stopPropagation();
    setIsExternalDragOver(false);

    const api = getStudyAPI();
    const paths = files
      .map((f) => api.getDroppedFilePath(f))
      .filter((p) => Boolean(p));

    if (paths.length > 0) {
      setActionError(null);
      try {
        await onAddExternalPaths(paths);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  return (
    <aside
      onDragOver={handleSidebarDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsExternalDragOver(false);
        }
      }}
      onDrop={handleSidebarDrop}
      style={width ? ({ '--panel-w': `${width}px` } as React.CSSProperties) : undefined}
      className="animate-slide-left relative z-20 flex h-full min-h-0 w-full shrink-0 flex-col overflow-hidden border-r border-white/[0.08] bg-[#121317] md:w-[var(--panel-w,308px)]"
    >
      {isExternalDragOver && (
        <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#4f7cff] bg-[#111216]/92 p-4 text-center backdrop-blur-sm">
          <UploadCloud className="mb-2 h-8 w-8 text-[#4f7cff]" />
          <p className="font-display text-xs font-semibold text-[#f5f5f4]">
            Drop files or folders here
          </p>
          <p className="mt-1 text-[11px] text-[#a1a1aa]">
            Adds them to your Context Sidebar without moving files on disk
          </p>
        </div>
      )}

      {/* Brand Header Row (Taskplus-inspired, desktop only so mobile stays uncluttered) */}
      <div className="titlebar-drag hidden h-[52px] shrink-0 items-center justify-between border-b border-white/[0.07] px-4 md:flex">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/15 bg-[#1b1d24] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
            <img src="./logo.png" alt="Korsa" className="h-6 w-6 object-contain" />
          </div>
          <span className="truncate font-display text-[15px] font-semibold tracking-tight text-white">
            Korsa
          </span>
        </div>

        <button
          type="button"
          onClick={onReindex}
          disabled={isIndexing}
          className="titlebar-no-drag flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-stone-400 transition hover:border-white/25 hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
          title="Re-scan directory & rebuild diagram index"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isIndexing ? 'animate-spin text-[#4f7cff]' : ''}`} />
        </button>
      </div>

      {/* Navigation & Search Section */}
      <div className="border-b border-white/[0.07] px-3 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#71717a]" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === 'tree'
                ? 'Search files & folders...'
                : tab === 'diagrams'
                  ? 'Search diagrams...'
                  : 'Search chats...'
            }
            className="h-9 w-full rounded-xl border border-white/[0.07] bg-white/[0.03] pl-9 pr-8 text-[12.5px] text-stone-100 placeholder-[#71717a] transition focus:border-[#4f7cff]/60 focus:bg-[#171920] focus:outline-none"
          />
          <span className="pointer-events-none absolute right-2.5 top-2 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#71717a]">
            /
          </span>
        </div>

        {/* Vertical Taskplus Nav Stack */}
        <nav className="mt-2.5 space-y-1">
          <button
            type="button"
            onClick={() => setTab('tree')}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition ${
              tab === 'tree'
                ? 'border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.28)]'
                : 'border border-transparent text-[#9ca3af] hover:bg-white/[0.04] hover:text-stone-100'
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <SidebarFolderIcon open={tab === 'tree'} className="h-[16px] w-[16px]" />
              <span>Course Sources</span>
            </span>
            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-stone-300">
              {allFiles.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTab('diagrams')}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition ${
              tab === 'diagrams'
                ? 'border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.28)]'
                : 'border border-transparent text-[#9ca3af] hover:bg-white/[0.04] hover:text-stone-100'
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <Layers className="h-4 w-4 text-[#8b94a5]" strokeWidth={1.7} />
              <span>Diagrams</span>
            </span>
            {sourceIndex && (
              <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-stone-300">
                {sourceIndex.totalDiagrams}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('chats')}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition ${
              tab === 'chats'
                ? 'border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.28)]'
                : 'border border-transparent text-[#9ca3af] hover:bg-white/[0.04] hover:text-stone-100'
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <MessageSquare className="h-4 w-4 text-[#8b94a5]" strokeWidth={1.7} />
              <span>Study Chats</span>
            </span>
            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-stone-300">
              {threads.length}
            </span>
          </button>
        </nav>

        {/* Selection summary strip */}
        {tab === 'tree' && (
          <div className="mt-2.5 space-y-2 px-1 pt-1 text-[11.5px] text-[#71717a]">
            <div className="flex items-center justify-between">
              <span className="tabular-nums">
                <strong className="font-semibold text-[#6094ff]">{selectedPaths.length}</strong> / {allFiles.length} in context
              </span>
              <div className="flex items-center gap-2.5">
                {hasVirtualLayout && (
                  <button
                    type="button"
                    onClick={onResetVirtualLayout}
                    className="text-[#71717a] transition hover:text-[#6094ff]"
                    title="Reset sidebar folder order back to disk structure"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onChangeSelectedPaths(allFiles.map((f) => f.relPath))}
                  className="font-medium text-stone-400 transition hover:text-[#6094ff]"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSelectedPaths([])}
                  className="font-medium text-stone-400 transition hover:text-[#f07850]"
                >
                  Clear
                </button>
              </div>
            </div>

            {!isDesktop && onAddMobileFiles && (
              <div className="space-y-1.5">
                <input
                  ref={mobileDirInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  onChange={(e) => {
                    const list = e.target.files;
                    if (!list || list.length === 0) return;
                    const normalized = normalizeWebkitFileList(list, false);
                    e.target.value = '';
                    void runMobileImport(normalized.files, mobileTargetFolder || undefined);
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
                    void runMobileImport(normalized.files, mobileTargetFolder || undefined);
                  }}
                />

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(mobileImportStatus)}
                    onClick={() => {
                      setMobileTargetFolder('');
                      void handleMobilePickFolder();
                    }}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[#4f7cff]/35 bg-[#4f7cff]/12 px-2 text-[11px] font-medium text-[#93b7ff] transition hover:bg-[#4f7cff]/20 disabled:opacity-40"
                    title="Import a folder from phone storage"
                  >
                    <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Add Folder</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(mobileImportStatus)}
                    onClick={() => {
                      setMobileTargetFolder('');
                      mobileFilesInputRef.current?.click();
                    }}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 text-[11px] font-medium text-stone-200 transition hover:border-white/20 hover:bg-white/[0.08] disabled:opacity-40"
                    title="Upload files from phone storage"
                  >
                    <FileUp className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
                    <span className="truncate">Add Files</span>
                  </button>
                  {onCreateMobileFolder && (
                    <button
                      type="button"
                      disabled={Boolean(mobileImportStatus)}
                      onClick={() => setCreatingMobileFolder((v) => !v)}
                      className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 text-[11px] font-medium text-stone-200 transition hover:border-white/20 hover:bg-white/[0.08] disabled:opacity-40"
                      title="Create an empty folder"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0 text-[#fbbf24]" />
                      <span className="truncate">New Folder</span>
                    </button>
                  )}
                </div>

                {creatingMobileFolder && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-[#4f7cff]/40 bg-[#0c0d11] px-2 py-1">
                    <input
                      autoFocus
                      value={newFolderDraft}
                      onChange={(e) => setNewFolderDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitCreateMobileFolder();
                        } else if (e.key === 'Escape') {
                          setCreatingMobileFolder(false);
                          setNewFolderDraft('');
                        }
                      }}
                      placeholder="Folder name (e.g. Unit 1)"
                      className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-[#52525b] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void commitCreateMobileFolder()}
                      className="rounded bg-[#4f7cff] px-2 py-0.5 text-[10.5px] font-semibold text-white"
                    >
                      Add
                    </button>
                  </div>
                )}

                {mobileImportStatus && (
                  <div className="flex items-center gap-2 rounded-lg border border-[#4f7cff]/30 bg-[#4f7cff]/10 px-2.5 py-1.5 text-[11px] text-[#93c5fd]">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span className="truncate">{mobileImportStatus}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {actionError && (
          <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="shrink-0 text-red-300 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div
        className="min-h-0 flex-1 overflow-y-auto p-3"
        onDragOver={(e) => {
          if (tab === 'tree' && e.dataTransfer.types.includes('application/x-study-node')) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          if (tab !== 'tree' || !e.dataTransfer.types.includes('application/x-study-node')) return;
          const raw = e.dataTransfer.getData('application/x-study-node');
          setDraggingRelPath(null);
          setDropIndicator(null);
          if (!raw) return;
          try {
            const dragged = JSON.parse(raw) as { relPath: string };
            onVirtualDrop(dragged.relPath, '', 'inside');
          } catch {
            // Ignore invalid drag payload
          }
        }}
      >
        {tab === 'tree' ? (
          filteredTree.length > 0 ? (
            filteredTree.map((n) => renderNode(n, 0))
          ) : (
            <div className="px-3 py-8 text-center text-xs text-[#71717a]">
              No matching files or folders.
            </div>
          )
        ) : tab === 'diagrams' ? (
          <div className="space-y-1.5">
            {filteredDiagrams.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-[#71717a]">
                {isIndexing ? 'Indexing diagrams...' : 'No diagrams indexed yet.'}
              </div>
            ) : (
              filteredDiagrams.map((diag) => (
                <button
                  key={diag.id}
                  type="button"
                  onClick={() => {
                    const node = findFileNodeByRel(visibleTree, diag.file);
                    if (node) onOpenFileInReader(node, diag);
                  }}
                  className="w-full rounded-xl border border-white/10 bg-[#0d1018]/80 p-3 text-left transition hover:border-[#38bdf8]/50 hover:bg-[#131824]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md bg-[#38bdf8]/15 px-2 py-0.5 font-sans text-[11px] font-semibold text-[#38bdf8]">
                      {diag.figLabel}
                    </span>
                    {diag.page && (
                      <span className="font-sans text-[11px] font-medium tabular-nums text-[#71717a]">p. {diag.page}</span>
                    )}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs leading-snug text-[#e4e4e7]">{diag.caption}</p>
                  <p className="mt-1 truncate font-sans text-[11px] text-[#71717a]">{diag.file}</p>
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {/* Create New Chat Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (isStreaming) return;
                onCreateThread(newChatTitle.trim() || undefined);
                setNewChatTitle('');
              }}
              className="flex items-center gap-1.5"
            >
              <input
                value={newChatTitle}
                onChange={(e) => setNewChatTitle(e.target.value)}
                placeholder="New chat name (optional)..."
                className="min-w-0 flex-1 rounded-lg border border-[#27272a] bg-[#08080a] px-2.5 py-1.5 text-xs text-[#f5f5f4] placeholder-[#52525b] focus:border-[#38bdf8] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isStreaming}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-gradient-to-r from-[#1e3fd8] via-[#2552f5] to-[#38bdf8] px-2.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_12px_rgba(30,63,216,0.4),inset_0_1px_0_rgba(255,255,255,0.28)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
                title="Create new chat"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New</span>
              </button>
            </form>

            {/* Chat Management Bar */}
            {(() => {
              const customThreads = threads.filter((t) => !t.isGlobal);
              const allCustomIds = customThreads.map((t) => t.id);
              const selectedSetIds = new Set(selectedChatIds.filter((id) => allCustomIds.includes(id)));
              const allSelected =
                customThreads.length > 0 && selectedSetIds.size === customThreads.length;

              return (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between rounded-lg border border-[#27272a]/80 bg-[#08080a] px-2.5 py-1 text-[11px]">
                    <span className="font-mono text-[#71717a]">
                      {customThreads.length} custom {customThreads.length === 1 ? 'chat' : 'chats'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setManagingChats((v) => !v);
                        setSelectedChatIds([]);
                        setConfirmDeleteChatId(null);
                      }}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition ${
                        managingChats
                          ? 'bg-[#38bdf8]/20 text-[#38bdf8]'
                          : 'text-[#a1a1aa] hover:bg-[#18181b] hover:text-white'
                      }`}
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>{managingChats ? 'Done' : 'Manage'}</span>
                    </button>
                  </div>

                  {managingChats && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-[#27272a] bg-[#101015] p-2 text-[11px]">
                      {customThreads.length > 0 ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedChatIds(allSelected ? [] : allCustomIds)
                            }
                            className="inline-flex items-center gap-1 rounded border border-[#27272a] bg-[#08080a] px-2 py-1 text-[#d4d4d8] hover:border-[#38bdf8]/50 hover:text-white"
                          >
                            {allSelected ? (
                              <CheckSquare className="h-3 w-3 text-[#38bdf8]" />
                            ) : (
                              <Square className="h-3 w-3 text-[#71717a]" />
                            )}
                            <span>{allSelected ? 'None' : 'All'}</span>
                          </button>
                          <div className="flex items-center gap-1">
                            {selectedSetIds.size > 0 && (
                              <button
                                type="button"
                                disabled={isStreaming}
                                onClick={() => {
                                  onDeleteThreads(Array.from(selectedSetIds));
                                  setSelectedChatIds([]);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-red-500/45 bg-red-500/15 px-2 py-1 font-medium text-red-300 transition hover:bg-red-500/25 disabled:opacity-40"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete ({selectedSetIds.size})</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isStreaming}
                              onClick={() => {
                                onDeleteThreads(allCustomIds);
                                setSelectedChatIds([]);
                                setManagingChats(false);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-500/35 bg-red-500/10 px-2 py-1 text-red-300 transition hover:bg-red-500/20 disabled:opacity-40"
                              title="Delete all custom chats (keeps Global Chat)"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Delete All</span>
                            </button>
                          </div>
                        </>
                      ) : (
                        <span className="text-[10.5px] text-[#71717a]">
                          No custom chats to remove. Global Chat is always pinned.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Thread List (Pinned Global Chat + Custom Chats) */}
            <div className="space-y-1.5">
              {threads
                .filter((t) => {
                  const q = query.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    t.title.toLowerCase().includes(q) ||
                    t.messages.some((m) => m.content.toLowerCase().includes(q))
                  );
                })
                .map((thread) => {
                  const isActive = thread.id === activeThreadId;
                  const isEditing = editingThreadId === thread.id;
                  const isCheckedForDelete = selectedChatIds.includes(thread.id);
                  const isConfirmingDelete = confirmDeleteChatId === thread.id;
                  const lastMsg = thread.messages[thread.messages.length - 1];
                  const preview = lastMsg
                    ? lastMsg.content
                        .replace(/\[\[ROADMAP_(?:ACTIVE|DERIVED)\|[^\]]*\]\]/gi, '')
                        .replace(/\[\[(?:STANDARD_ANSWER|\/STANDARD_ANSWER)\]\]/gi, '')
                        .replace(/\[\[(?:ROADMAP|FLASHCARDS)\]\][\s\S]*?\[\[\/(?:ROADMAP|FLASHCARDS)\]\]/gi, '')
                        .replace(/\[\[DIAGRAM\|[^|\]]+\|[^|\]]*\|[^|\]]*\|([^\]]*)\]\]/gi, '$1')
                        .replace(/\s+/g, ' ')
                        .trim()
                        .slice(0, 72) || 'Active study reply'
                    : thread.isGlobal
                      ? 'Course-wide global mentor across all active sources'
                      : 'Empty study thread';

                  return (
                    <div
                      key={thread.id}
                      onClick={() => {
                        if (isStreaming || isEditing) return;
                        if (managingChats && !thread.isGlobal) {
                          setSelectedChatIds((prev) =>
                            prev.includes(thread.id)
                              ? prev.filter((id) => id !== thread.id)
                              : [...prev, thread.id],
                          );
                          return;
                        }
                        onSelectThread(thread.id);
                      }}
                      className={`group cursor-pointer rounded-xl border p-2.5 transition ${
                        isCheckedForDelete
                          ? 'border-red-500/50 bg-red-500/10'
                          : isActive
                            ? 'border-[#38bdf8]/60 bg-[#38bdf8]/10'
                            : thread.isGlobal
                              ? 'border-[#27272a] bg-[#101218] hover:border-[#38bdf8]/40'
                              : 'border-[#27272a] bg-[#08080a] hover:border-[#3f3f46] hover:bg-[#121217]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {managingChats && !thread.isGlobal && (
                            <span className="shrink-0">
                              {isCheckedForDelete ? (
                                <CheckSquare className="h-3.5 w-3.5 text-red-400" />
                              ) : (
                                <Square className="h-3.5 w-3.5 text-[#71717a]" />
                              )}
                            </span>
                          )}
                          {thread.isGlobal ? (
                            <Globe className="h-3.5 w-3.5 shrink-0 text-[#38bdf8]" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                          )}

                          {isEditing ? (
                            <input
                              autoFocus
                              value={threadDraft}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setThreadDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (threadDraft.trim()) onRenameThread(thread.id, threadDraft.trim());
                                  setEditingThreadId(null);
                                } else if (e.key === 'Escape') {
                                  setEditingThreadId(null);
                                }
                              }}
                              onBlur={() => {
                                if (threadDraft.trim()) onRenameThread(thread.id, threadDraft.trim());
                                setEditingThreadId(null);
                              }}
                              className="min-w-0 flex-1 rounded border border-[#38bdf8] bg-[#08080a] px-1.5 py-0.5 text-xs text-white focus:outline-none"
                            />
                          ) : (
                            <span className="truncate font-display text-xs font-semibold text-[#f5f5f4]">
                              {thread.title}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {thread.isGlobal && (
                            <span className="rounded border border-[#38bdf8]/40 bg-[#38bdf8]/15 px-1.5 py-0 font-mono text-[9px] font-semibold text-[#38bdf8]">
                              GLOBAL
                            </span>
                          )}
                          <span className="font-mono text-[10px] text-[#71717a]">
                            {thread.messages.length}
                          </span>
                          {thread.isGlobal && thread.messages.length > 0 && !isStreaming && (
                            confirmClearGlobal ? (
                              <div className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClearGlobalChat();
                                    setConfirmClearGlobal(false);
                                  }}
                                  className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300 hover:bg-amber-500/25"
                                >
                                  Clear?
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmClearGlobal(false)}
                                  className="rounded p-0.5 text-[#71717a] hover:text-white"
                                  title="Cancel"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmClearGlobal(true);
                                }}
                                className="rounded p-0.5 text-[#71717a] opacity-75 transition hover:bg-amber-500/15 hover:text-amber-300 hover:opacity-100"
                                title="Clear Global Chat messages"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                              </button>
                            )
                          )}
                          {!thread.isGlobal && !isEditing && (
                            <div
                              className="inline-flex items-center gap-0.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isStreaming}
                                    onClick={() => {
                                      onDeleteThread(thread.id);
                                      setConfirmDeleteChatId(null);
                                    }}
                                    className="rounded border border-red-500/50 bg-red-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-red-300 hover:bg-red-500/30 disabled:opacity-40"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteChatId(null)}
                                    className="rounded p-0.5 text-[#71717a] hover:text-white"
                                    title="Cancel"
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingThreadId(thread.id);
                                      setThreadDraft(thread.title);
                                    }}
                                    className="rounded p-0.5 text-[#71717a] opacity-70 transition hover:bg-[#27272a] hover:text-[#38bdf8] hover:opacity-100"
                                    title="Rename chat"
                                  >
                                    <Pencil className="h-2.5 w-2.5" />
                                  </button>
                                  {threads.length > 1 && (
                                    <button
                                      type="button"
                                      disabled={isStreaming}
                                      onClick={() => setConfirmDeleteChatId(thread.id)}
                                      className="rounded p-0.5 text-[#71717a] opacity-75 transition hover:bg-red-500/15 hover:text-red-400 hover:opacity-100 disabled:opacity-30"
                                      title="Delete chat"
                                    >
                                      <Trash2 className="h-2.5 w-2.5" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <p className="mt-1 line-clamp-2 text-[11px] text-[#a1a1aa]">{preview}</p>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* Removed from sidebar/context restore bar */}
      {excludedPaths.length > 0 && (
        <div className="border-t border-[#27272a] bg-[#08080a] px-3 py-2 text-[11px]">
          <div className="flex items-center justify-between text-[#a1a1aa]">
            <button
              type="button"
              onClick={() => setShowExcluded((v) => !v)}
              className="inline-flex items-center gap-1.5 hover:text-white"
            >
              <span>{excludedPaths.length} removed from context</span>
            </button>
            <button
              type="button"
              onClick={onRestoreAllExcluded}
              className="inline-flex items-center gap-1 font-medium text-[#38bdf8] hover:underline"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Restore all</span>
            </button>
          </div>
          {showExcluded && (
            <div className="mt-2 max-h-28 space-y-1 overflow-y-auto">
              {excludedPaths.map((rel) => (
                <div
                  key={rel}
                  className="flex items-center justify-between gap-2 rounded border border-[#27272a] bg-[#0c0c0f] px-2 py-1"
                >
                  <span className="truncate font-mono text-[10px] text-[#a1a1aa]" title={rel}>
                    {rel}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRestoreExcludedPath(rel)}
                    className="shrink-0 text-[10px] font-medium text-[#38bdf8] hover:underline"
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
});
SourceTreeSidebar.displayName = 'SourceTreeSidebar';
