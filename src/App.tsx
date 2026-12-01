import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Database,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Layers,
  NotebookPen,
} from 'lucide-react';
import type {
  AgyModelInfo,
  AgyStreamPayload,
  ChatMessage,
  ChatThread,
  DiagramRef,
  ExamMarkTier,
  FileNode,
  FlashcardItem,
  MentorMode,
  ReaderAnnotation,
  ReaderTarget,
  SourceIndex,
  StudyActivityMode,
  StudyNoteItem,
  StudyProject,
  StudyTopicNode,
} from '@/types/study';
import { ProjectLauncher } from '@/components/ProjectLauncher';
import { SourceTreeSidebar } from '@/components/SourceTreeSidebar';
import { TopicRoadmapPanel } from '@/components/TopicRoadmapPanel';
import { MentorChatPane, type DroppedChatSourceRef } from '@/components/MentorChatPane';
import { ReaderOverlay } from '@/components/ReaderOverlay';
import { FlashcardDeckModal } from '@/components/FlashcardDeckModal';
import { GlobalSearchModal } from '@/components/GlobalSearchModal';
import { ScratchpadDrawer } from '@/components/ScratchpadDrawer';
import { NotesDrawer } from '@/components/NotesDrawer';
import { Particles } from '@/components/ui/background-particles';
import { buildSocraticMentorPrompt } from '@/prompts/socraticMentorPrompt';
import { parseMentorContent, type ParsedDiagramToken } from '@/utils/citationParser';
import {
  cloneTopicNodes,
  cycleNodeStatusInTree,
  extractSubtreeFromGlobal,
  mergeRoadmapNodes,
  recoverRoadmapFromMessages,
  syncTopicStatusByTitle,
} from '@/utils/roadmapUtils';
import {
  applyVirtualLayout,
  collectAllFiles,
  collectFilePaths,
  computeVirtualDropLayout,
  excludeTreeNodes,
  findNodeByRelPath,
  remapSelectedPaths,
} from '@/utils/sourceTree';
import {
  extractFlashcardsFromThreads,
  isCardDue,
  parseFlashcardsFromAiResponse,
} from '@/utils/flashcards';
import { buildRevisionMarkdown } from '@/utils/exportRevision';
import type { GlobalSearchHit } from '@/utils/globalSearch';

function makeGlobalThread(): ChatThread {
  return {
    id: 'global-chat',
    title: 'Global Chat',
    isGlobal: true,
    messages: [],
    mentorMode: 'strict-socratic',
    studyMode: 'socratic',
    pyqMarks: '5',
    roadmapScope: 'global',
    tokenSaver: true,
    updatedAt: new Date().toISOString(),
  };
}

function makeThread(title = 'Study Chat', topicId?: string): ChatThread {
  return {
    id: `th-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    topicId,
    messages: [],
    mentorMode: 'strict-socratic',
    studyMode: 'socratic',
    pyqMarks: '5',
    roadmapScope: 'thread',
    tokenSaver: true,
    updatedAt: new Date().toISOString(),
  };
}

function findTopicNodeById(nodes: StudyTopicNode[], id?: string | null): StudyTopicNode | null {
  if (!id) return null;
  for (const n of nodes) {
    if (n.id === id) return n;
    const child = findTopicNodeById(n.children, id);
    if (child) return child;
  }
  return null;
}

let didInitialAutoOpen = false;

export const App: React.FC = () => {
  const [projects, setProjects] = useState<StudyProject[]>([]);
  const [activeProject, setActiveProject] = useState<StudyProject | null>(null);
  const [tree, setTree] = useState<FileNode[]>([]);
  const [sourceIndex, setSourceIndex] = useState<SourceIndex | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [excludedPaths, setExcludedPaths] = useState<string[]>([]);
  const [linkedPaths, setLinkedPaths] = useState<string[]>([]);
  const [pyqPaths, setPyqPaths] = useState<string[]>([]);
  const [virtualMoves, setVirtualMoves] = useState<Record<string, string>>({});
  const [virtualOrder, setVirtualOrder] = useState<Record<string, string[]>>({});
  const [focusedRefs, setFocusedRefs] = useState<DroppedChatSourceRef[]>([]);
  const [globalRoadmap, setGlobalRoadmap] = useState<StudyTopicNode[]>([]);
  const [roadmapScope, setRoadmapScope] = useState<'thread' | 'global'>('global');
  const [activeTopic, setActiveTopic] = useState<StudyTopicNode | null>(null);

  const [threads, setThreads] = useState<ChatThread[]>(() => [makeGlobalThread()]);
  const [activeThreadId, setActiveThreadId] = useState<string>('global-chat');
  const [flashcards, setFlashcards] = useState<FlashcardItem[]>([]);
  const [annotations, setAnnotations] = useState<ReaderAnnotation[]>([]);
  const [notes, setNotes] = useState<StudyNoteItem[]>([]);

  const [isStreaming, setIsStreaming] = useState(false);
  const [mentorMode, setMentorMode] = useState<MentorMode>('strict-socratic');
  const [studyMode, setStudyMode] = useState<StudyActivityMode>('socratic');
  const [pyqMarks, setPyqMarks] = useState<ExamMarkTier>('5');
  const [models, setModels] = useState<AgyModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [tokenSaver, setTokenSaver] = useState<boolean>(true);

  const [isLauncherBusy, setIsLauncherBusy] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [showLeftSidebar, setShowLeftSidebar] = useState(true);
  const [showRightRoadmap, setShowRightRoadmap] = useState(true);
  const [leftSidebarWidth, setLeftSidebarWidth] = useState(308);
  const [rightRoadmapWidth, setRightRoadmapWidth] = useState(328);
  const [splitReaderWidth, setSplitReaderWidth] = useState(460);
  const [resizingPanel, setResizingPanel] = useState<'left' | 'right' | 'split' | null>(null);
  const [expandedSourceFolders, setExpandedSourceFolders] = useState<string[]>([]);
  const [expandedTopicIds, setExpandedTopicIds] = useState<string[]>([]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<string[]>([]);
  const [readerTarget, setReaderTarget] = useState<ReaderTarget | null>(null);
  const [pinnedSplit, setPinnedSplit] = useState(false);

  const [showFlashcards, setShowFlashcards] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showScratchpad, setShowScratchpad] = useState(false);

  const activeProjectRef = useRef<StudyProject | null>(null);
  activeProjectRef.current = activeProject;
  const activeThreadIdRef = useRef<string>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const threadsRef = useRef<ChatThread[]>(threads);
  threadsRef.current = threads;
  const [hydratedProjectId, setHydratedProjectId] = useState<string | null>(null);
  const hydratedProjectIdRef = useRef<string | null>(null);
  hydratedProjectIdRef.current = hydratedProjectId;
  const openingProjectIdRef = useRef<string | null>(null);
  const sessionSaveTimerRef = useRef<number | null>(null);
  const latestSessionPayloadRef = useRef<{ projectId: string; payload: Parameters<NonNullable<Window['studyAPI']>['projects']['saveSession']>[1] } | null>(null);

  const logClick = useCallback((action: string, detail?: Record<string, unknown>) => {
    const proj = activeProjectRef.current;
    if (!proj || !window.studyAPI) return;
    window.studyAPI.projects.logActivity(proj.id, action, detail).catch(() => {});
  }, []);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? threads[0],
    [threads, activeThreadId],
  );
  const messages = activeThread?.messages ?? [];
  const effectiveScope: 'thread' | 'global' = activeThread?.isGlobal ? 'global' : roadmapScope;
  const displayedRoadmap = useMemo(() => {
    if (effectiveScope === 'global') return globalRoadmap;
    return activeThread?.roadmap && activeThread.roadmap.length > 0
      ? activeThread.roadmap
      : extractSubtreeFromGlobal(globalRoadmap, activeThread?.topicId || activeThread?.title);
  }, [effectiveScope, globalRoadmap, activeThread]);
  const dueCardCount = useMemo(
    () => flashcards.filter((c) => isCardDue(c)).length,
    [flashcards],
  );

  // Flush any pending session changes on window close
  useEffect(() => {
    const onBeforeUnload = () => {
      const snap = latestSessionPayloadRef.current;
      if (snap && hydratedProjectIdRef.current === snap.projectId) {
        window.studyAPI?.projects.saveSession(snap.projectId, snap.payload);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Global Ctrl+K shortcut for Command Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && activeProjectRef.current) {
        e.preventDefault();
        setShowSearch((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const patchActiveThread = useCallback((patch: Partial<ChatThread>) => {
    const tid = activeThreadIdRef.current;
    setThreads((prev) =>
      prev.map((t) => (t.id === tid ? { ...t, ...patch, updatedAt: new Date().toISOString() } : t)),
    );
  }, []);

  const getSessionId = (projectId: string, threadId: string) => `proj-${projectId}-${threadId}`;

  // Subscribe to background agy stream events
  useEffect(() => {
    if (!window.studyAPI) return;
    const unsubscribe = window.studyAPI.agy.onStreamEvent((payload: AgyStreamPayload) => {
      const proj = activeProjectRef.current;
      if (!proj) return;
      const prefix = `proj-${proj.id}-`;
      if (!payload.sessionId.startsWith(prefix)) return;
      const targetThreadId = payload.sessionId.slice(prefix.length);

      if (payload.conversationId) {
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetThreadId ? { ...t, conversationId: payload.conversationId } : t,
          ),
        );
      }

      if (payload.event === 'step_update') {
        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThreadId) return t;
            const nextMsgs = [...t.messages];
            const lastIdx = nextMsgs.length - 1;
            if (lastIdx < 0 || nextMsgs[lastIdx].role !== 'assistant') return t;
            const target = { ...nextMsgs[lastIdx] };

            if (payload.stepType === 'agent_response' && payload.textDelta) {
              target.content = (target.content || '') + payload.textDelta;
            } else if (payload.stepType === 'tool' && payload.toolName) {
              const tools = [...(target.tools ?? [])];
              const existingIdx = tools.findIndex((x) => x.stepIndex === payload.stepIndex);
              const item = {
                stepIndex: payload.stepIndex ?? tools.length,
                toolName: payload.toolName,
                state: payload.state ?? 'ACTIVE',
                summary: payload.toolSummary ?? '',
              };
              if (existingIdx >= 0) tools[existingIdx] = item;
              else tools.push(item);
              target.tools = tools;
            }
            nextMsgs[lastIdx] = target;
            return { ...t, messages: nextMsgs, updatedAt: new Date().toISOString() };
          }),
        );
      } else if (payload.event === 'result') {
        if (targetThreadId === activeThreadIdRef.current) {
          setIsStreaming(false);
        }

        const currentTargetThread = threadsRef.current.find((x) => x.id === targetThreadId);
        const existingLastMsg = currentTargetThread?.messages[currentTargetThread.messages.length - 1];
        const resolvedFinalText = payload.response?.trim()
          ? payload.response
          : existingLastMsg?.content ?? '';
        const parsedResult = parseMentorContent(resolvedFinalText);

        if (parsedResult.roadmap && activeProjectRef.current) {
          const incomingMap = parsedResult.roadmap;
          setGlobalRoadmap((prevGlobal) => {
            const mergedGlobal = mergeRoadmapNodes(prevGlobal, incomingMap);
            window.studyAPI?.projects.updateRoadmap(activeProjectRef.current!.id, mergedGlobal);
            return mergedGlobal;
          });
        }

        const generatedCards = parseFlashcardsFromAiResponse(
          resolvedFinalText,
          currentTargetThread?.title || 'Study',
        );
        if (generatedCards.length > 0) {
          setFlashcards((fcPrev) => [...generatedCards, ...fcPrev]);
        }

        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThreadId) return t;
            const nextMsgs = [...t.messages];
            const lastIdx = nextMsgs.length - 1;
            if (lastIdx < 0 || nextMsgs[lastIdx].role !== 'assistant') return t;

            const finalText = payload.response?.trim()
              ? payload.response
              : nextMsgs[lastIdx].content;
            const parsed = parseMentorContent(finalText);
            const nextThreadRoadmap =
              parsed.roadmap && !t.isGlobal
                ? mergeRoadmapNodes(t.roadmap ?? [], parsed.roadmap)
                : t.roadmap;

            nextMsgs[lastIdx] = {
              ...nextMsgs[lastIdx],
              content: finalText,
              streaming: false,
              error:
                payload.status && payload.status !== 'SUCCESS'
                  ? payload.error || payload.status
                  : undefined,
              usage: payload.usage,
            };
            return {
              ...t,
              roadmap: nextThreadRoadmap,
              messages: nextMsgs,
              updatedAt: new Date().toISOString(),
            };
          }),
        );
      } else if (payload.event === 'error') {
        if (targetThreadId === activeThreadIdRef.current) {
          setIsStreaming(false);
        }
        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThreadId) return t;
            const nextMsgs = [...t.messages];
            const lastIdx = nextMsgs.length - 1;
            if (lastIdx >= 0 && nextMsgs[lastIdx].role === 'assistant') {
              nextMsgs[lastIdx] = {
                ...nextMsgs[lastIdx],
                streaming: false,
                error: payload.error || 'Background agy process error',
              };
            }
            return { ...t, messages: nextMsgs };
          }),
        );
      }
    });

    return unsubscribe;
  }, []);

  // Persist complete project session state ONLY after session hydration has completed (prevents wiping on open!)
  useEffect(() => {
    if (!activeProject || hydratedProjectId !== activeProject.id || !window.studyAPI) return;

    const payload = {
      threads,
      activeThreadId,
      flashcards,
      annotations,
      notes,
      uiState: {
        showLeftSidebar,
        showRightRoadmap,
        leftSidebarWidth,
        rightRoadmapWidth,
        splitReaderWidth,
        expandedSourceFolders,
        expandedTopicIds,
        dismissedSuggestions,
        lastReaderTarget: readerTarget,
        pinnedSplit,
      },
    };
    latestSessionPayloadRef.current = { projectId: activeProject.id, payload };

    if (sessionSaveTimerRef.current !== null) {
      window.clearTimeout(sessionSaveTimerRef.current);
      sessionSaveTimerRef.current = null;
    }

    if (!isStreaming) {
      window.studyAPI.projects.saveSession(activeProject.id, payload);
    } else {
      sessionSaveTimerRef.current = window.setTimeout(() => {
        sessionSaveTimerRef.current = null;
        if (hydratedProjectIdRef.current === activeProject.id) {
          window.studyAPI?.projects.saveSession(activeProject.id, payload);
        }
      }, 350);
    }

    return () => {
      if (sessionSaveTimerRef.current !== null) {
        window.clearTimeout(sessionSaveTimerRef.current);
        sessionSaveTimerRef.current = null;
      }
    };
  }, [
    activeProject,
    hydratedProjectId,
    threads,
    activeThreadId,
    flashcards,
    annotations,
    notes,
    showLeftSidebar,
    showRightRoadmap,
    leftSidebarWidth,
    rightRoadmapWidth,
    splitReaderWidth,
    expandedSourceFolders,
    expandedTopicIds,
    dismissedSuggestions,
    readerTarget,
    pinnedSplit,
    isStreaming,
  ]);

  const openProjectWorkspace = useCallback(async (project: StudyProject) => {
    if (!window.studyAPI) return;
    if (openingProjectIdRef.current === project.id) return;
    openingProjectIdRef.current = project.id;
    setHydratedProjectId(null);
    hydratedProjectIdRef.current = null;
    setIsLauncherBusy(true);
    try {
      window.studyAPI.projects.saveAppState({ lastActiveProjectId: project.id }).catch(() => {});
      window.studyAPI.projects
        .logActivity(project.id, 'open_project', { name: project.name, rootPath: project.rootPath })
        .catch(() => {});

      const savedExcluded = project.excludedPaths ?? [];
      const savedLinked = project.linkedPaths ?? [];
      const scannedTree = await window.studyAPI.fs.scanDirectory(project.rootPath, savedLinked);

      let projectDefaultSelected = project.selectedPaths;
      if (projectDefaultSelected.length === 0) {
        const visible = excludeTreeNodes(scannedTree, savedExcluded);
        const all = collectAllFiles(visible);
        projectDefaultSelected = all
          .filter((f) => ['.md', '.pdf', '.txt'].includes(f.ext || ''))
          .slice(0, 25)
          .map((f) => f.relPath);
        await window.studyAPI.projects.update(project.id, { selectedPaths: projectDefaultSelected });
      }

      const savedSession = await window.studyAPI.projects.readSession(project.id);
      const rawThreads = savedSession.threads ?? [];
      const hasGlobal = rawThreads.some((t) => t.isGlobal || t.id === 'global-chat');
      const baseThreads = hasGlobal
        ? rawThreads.map((t) => (t.id === 'global-chat' ? { ...t, isGlobal: true } : t))
        : [makeGlobalThread(), ...rawThreads];

      // Recover any earlier Global/per-thread [[ROADMAP]] blocks non-destructively
      const globalThreadObj = baseThreads.find((t) => t.isGlobal);
      const recoveredGlobal = globalThreadObj
        ? recoverRoadmapFromMessages(globalThreadObj.messages)
        : [];
      let mergedGlobal = mergeRoadmapNodes(recoveredGlobal, project.roadmap ?? []);

      const hydratedThreads = baseThreads.map((t) => {
        if (t.isGlobal) return t;
        if (t.roadmap && t.roadmap.length > 0) return t;
        const threadRecovered = recoverRoadmapFromMessages(t.messages);
        if (threadRecovered.length > 0) {
          mergedGlobal = mergeRoadmapNodes(mergedGlobal, threadRecovered);
          return { ...t, roadmap: threadRecovered };
        }
        return t;
      });

      if (mergedGlobal.length !== (project.roadmap ?? []).length) {
        await window.studyAPI.projects.updateRoadmap(project.id, mergedGlobal);
      }

      const initialThreadId = savedSession.activeThreadId || hydratedThreads[0].id;
      const initialThread = hydratedThreads.find((t) => t.id === initialThreadId) ?? hydratedThreads[0];
      const matchedTopic =
        findTopicNodeById(initialThread.roadmap ?? [], initialThread.topicId) ??
        findTopicNodeById(mergedGlobal, initialThread.topicId);
      const ui = savedSession.uiState;

      // Apply workspace + loaded session atomically BEFORE marking hydratedProjectId
      setActiveProject(project);
      setExcludedPaths(savedExcluded);
      setLinkedPaths(savedLinked);
      setPyqPaths(project.pyqPaths ?? []);
      setVirtualMoves(project.virtualMoves ?? {});
      setVirtualOrder(project.virtualOrder ?? {});
      setFocusedRefs([]);
      setTree(scannedTree);
      setGlobalRoadmap(mergedGlobal);
      setThreads(hydratedThreads);
      setActiveThreadId(initialThread.id);
      setSelectedPaths(
        initialThread.selectedPaths !== undefined ? initialThread.selectedPaths : projectDefaultSelected,
      );
      setMentorMode(initialThread.mentorMode ?? 'strict-socratic');
      setStudyMode(initialThread.studyMode ?? 'socratic');
      setPyqMarks(initialThread.pyqMarks ?? '5');
      setSelectedModel(initialThread.selectedModel ?? '');
      setTokenSaver(initialThread.tokenSaver ?? true);
      setRoadmapScope(initialThread.roadmapScope ?? (initialThread.isGlobal ? 'global' : 'thread'));
      setActiveTopic(matchedTopic);
      setShowLeftSidebar(ui?.showLeftSidebar ?? true);
      setShowRightRoadmap(ui?.showRightRoadmap ?? true);
      setLeftSidebarWidth(ui?.leftSidebarWidth ?? 308);
      setRightRoadmapWidth(ui?.rightRoadmapWidth ?? 328);
      setSplitReaderWidth(ui?.splitReaderWidth ?? 460);
      setExpandedSourceFolders(ui?.expandedSourceFolders ?? []);
      setExpandedTopicIds(ui?.expandedTopicIds ?? []);
      setDismissedSuggestions(ui?.dismissedSuggestions ?? []);
      setPinnedSplit(Boolean(ui?.pinnedSplit && ui?.lastReaderTarget));
      setReaderTarget(ui?.lastReaderTarget ?? null);
      setFlashcards(savedSession.flashcards ?? []);
      setAnnotations(savedSession.annotations ?? []);
      setNotes(savedSession.notes ?? []);
      setHydratedProjectId(project.id);
      hydratedProjectIdRef.current = project.id;

      const cachedIdx = await window.studyAPI.indexer.getIndex(project.id);
      if (cachedIdx) {
        setSourceIndex(cachedIdx);
      } else {
        setIsIndexing(true);
        const built = await window.studyAPI.indexer.buildIndex(
          project.id,
          project.rootPath,
          savedLinked,
        );
        setSourceIndex(built);
        setIsIndexing(false);
      }
    } finally {
      if (openingProjectIdRef.current === project.id) {
        openingProjectIdRef.current = null;
      }
      setIsLauncherBusy(false);
      setIsIndexing(false);
    }
  }, []);

  useEffect(() => {
    const api = window.studyAPI;
    if (!api) return;
    api.agy.listModels().then(setModels).catch(() => {});
    api.projects
      .list()
      .then(async (list) => {
        setProjects(list);
        if (didInitialAutoOpen) return;
        didInitialAutoOpen = true;
        try {
          const appState = await api.projects.readAppState();
          if (appState.lastActiveProjectId) {
            const target = list.find((p) => p.id === appState.lastActiveProjectId);
            if (target) {
              await openProjectWorkspace(target);
            }
          }
        } catch {
          // non-fatal
        }
      })
      .catch(() => {});
  }, [openProjectWorkspace]);

  const handleCreateFromDirectory = async (dirPath: string) => {
    if (!window.studyAPI) return;
    setIsLauncherBusy(true);
    try {
      const proj = await window.studyAPI.projects.createOrOpen(dirPath);
      const updatedList = await window.studyAPI.projects.list();
      setProjects(updatedList);
      await openProjectWorkspace(proj);
    } finally {
      setIsLauncherBusy(false);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    if (!window.studyAPI) return;
    await window.studyAPI.projects.delete(projectId);
    setProjects(await window.studyAPI.projects.list());
  };

  const handleChangeSelectedPaths = async (nextPaths: string[]) => {
    setSelectedPaths(nextPaths);
    patchActiveThread({ selectedPaths: nextPaths });
    logClick('toggle_sources', { threadId: activeThreadIdRef.current, selectedCount: nextPaths.length });
    if (activeProject && window.studyAPI) {
      await window.studyAPI.projects.update(activeProject.id, { selectedPaths: nextPaths });
    }
  };

  const handleTogglePyqPath = async (node: FileNode) => {
    if (!activeProject || !window.studyAPI) return;
    const isAlreadyPyq = pyqPaths.includes(node.relPath);
    const nextPyq = isAlreadyPyq
      ? pyqPaths.filter((p) => p !== node.relPath)
      : [...pyqPaths, node.relPath];
    setPyqPaths(nextPyq);
    logClick('toggle_pyq', { relPath: node.relPath, enabled: !isAlreadyPyq });
    await window.studyAPI.projects.update(activeProject.id, { pyqPaths: nextPyq });
  };

  const handleReindex = async () => {
    if (!activeProject || !window.studyAPI || isIndexing) return;
    setIsIndexing(true);
    try {
      const rebuilt = await window.studyAPI.indexer.buildIndex(
        activeProject.id,
        activeProject.rootPath,
        linkedPaths,
      );
      setSourceIndex(rebuilt);
    } finally {
      setIsIndexing(false);
    }
  };

  const handleRenameNode = async (node: FileNode, newName: string) => {
    if (!activeProject || !window.studyAPI) return;
    const res = await window.studyAPI.fs.renameEntry(
      activeProject.id,
      activeProject.rootPath,
      node.relPath,
      newName,
    );
    if (res.updatedIndex) {
      setSourceIndex(res.updatedIndex);
    }
    const nextSelected = remapSelectedPaths(
      selectedPaths,
      res.oldRelPath,
      res.newRelPath,
      res.isDir,
    );
    setSelectedPaths(nextSelected);
    await window.studyAPI.projects.update(activeProject.id, { selectedPaths: nextSelected });
    const refreshedTree = await window.studyAPI.fs.scanDirectory(activeProject.rootPath, linkedPaths);
    setTree(refreshedTree);

    setReaderTarget((prev) => {
      if (!prev) return null;
      const prefix = `${res.oldRelPath}/`;
      if (!res.isDir && prev.relPath === res.oldRelPath) {
        return {
          ...prev,
          absPath: res.newAbsPath,
          relPath: res.newRelPath,
          name: res.newRelPath.split('/').pop() || prev.name,
        };
      }
      if (res.isDir && prev.relPath.startsWith(prefix)) {
        const nextRel = `${res.newRelPath}/${prev.relPath.slice(prefix.length)}`;
        const updatedNode = findNodeByRelPath(refreshedTree, nextRel);
        if (updatedNode) {
          return { ...prev, absPath: updatedNode.absPath, relPath: updatedNode.relPath };
        }
      }
      return prev;
    });
  };

  const handleRemoveNode = async (node: FileNode) => {
    if (!activeProject || !window.studyAPI) return;
    const nextExcluded = Array.from(new Set([...excludedPaths, node.relPath]));
    const nextSelected = remapSelectedPaths(selectedPaths, node.relPath, null, node.isDir);
    setExcludedPaths(nextExcluded);
    setSelectedPaths(nextSelected);
    await window.studyAPI.projects.update(activeProject.id, {
      excludedPaths: nextExcluded,
      selectedPaths: nextSelected,
    });

    setReaderTarget((prev) => {
      if (!prev) return null;
      const prefix = `${node.relPath}/`;
      if (prev.relPath === node.relPath || (node.isDir && prev.relPath.startsWith(prefix))) {
        return null;
      }
      return prev;
    });
  };

  const handleRestoreExcludedPath = async (relPath: string) => {
    if (!activeProject || !window.studyAPI) return;
    const nextExcluded = excludedPaths.filter((p) => p !== relPath);
    setExcludedPaths(nextExcluded);
    await window.studyAPI.projects.update(activeProject.id, { excludedPaths: nextExcluded });
  };

  const handleRestoreAllExcluded = async () => {
    if (!activeProject || !window.studyAPI) return;
    setExcludedPaths([]);
    await window.studyAPI.projects.update(activeProject.id, { excludedPaths: [] });
  };

  const handleAddExternalPaths = async (absPaths: string[]) => {
    if (!activeProject || !window.studyAPI) return;
    const existingSet = new Set(linkedPaths.map((p) => p.toLowerCase()));
    const mergedLinked = [...linkedPaths];
    const newlyAdded: string[] = [];
    for (const p of absPaths) {
      if (!existingSet.has(p.toLowerCase())) {
        existingSet.add(p.toLowerCase());
        mergedLinked.push(p);
        newlyAdded.push(p);
      }
    }
    if (newlyAdded.length === 0) return;

    setLinkedPaths(mergedLinked);
    const refreshedTree = await window.studyAPI.fs.scanDirectory(
      activeProject.rootPath,
      mergedLinked,
    );
    setTree(refreshedTree);

    const extraFiles: string[] = [];
    for (const n of refreshedTree) {
      if (newlyAdded.some((ap) => ap.toLowerCase() === n.absPath.toLowerCase())) {
        extraFiles.push(...collectFilePaths(n));
      }
    }
    const nextSelected = Array.from(new Set([...selectedPaths, ...extraFiles]));
    setSelectedPaths(nextSelected);
    await window.studyAPI.projects.update(activeProject.id, {
      linkedPaths: mergedLinked,
      selectedPaths: nextSelected,
    });

    setIsIndexing(true);
    try {
      const rebuilt = await window.studyAPI.indexer.buildIndex(
        activeProject.id,
        activeProject.rootPath,
        mergedLinked,
      );
      setSourceIndex(rebuilt);
    } finally {
      setIsIndexing(false);
    }
  };

  const handleVirtualDrop = async (
    draggedRelPath: string,
    targetRelPath: string,
    position: 'before' | 'after' | 'inside',
  ) => {
    if (!activeProject || !window.studyAPI) return;
    const visibleTree = applyVirtualLayout(
      excludeTreeNodes(tree, excludedPaths),
      virtualMoves,
      virtualOrder,
    );
    const nextLayout = computeVirtualDropLayout(
      visibleTree,
      draggedRelPath,
      targetRelPath,
      position,
      virtualMoves,
      virtualOrder,
    );
    if (!nextLayout) return;
    setVirtualMoves(nextLayout.virtualMoves);
    setVirtualOrder(nextLayout.virtualOrder);
    await window.studyAPI.projects.update(activeProject.id, {
      virtualMoves: nextLayout.virtualMoves,
      virtualOrder: nextLayout.virtualOrder,
    });
  };

  const handleResetVirtualLayout = async () => {
    if (!activeProject || !window.studyAPI) return;
    setVirtualMoves({});
    setVirtualOrder({});
    await window.studyAPI.projects.update(activeProject.id, {
      virtualMoves: {},
      virtualOrder: {},
    });
  };

  const handleDropSourceRef = async (ref: DroppedChatSourceRef) => {
    setFocusedRefs((prev) =>
      prev.some((r) => r.relPath === ref.relPath) ? prev : [...prev, ref],
    );
    const node = findNodeByRelPath(tree, ref.relPath);
    if (node) {
      const filesToSelect = collectFilePaths(node);
      const nextSelected = Array.from(new Set([...selectedPaths, ...filesToSelect]));
      if (nextSelected.length !== selectedPaths.length) {
        await handleChangeSelectedPaths(nextSelected);
      }
    }
  };

  const handleSelectThread = (threadId: string) => {
    setActiveThreadId(threadId);
    const target = threads.find((t) => t.id === threadId);
    if (!target) return;

    if (target.selectedPaths !== undefined) {
      setSelectedPaths(target.selectedPaths);
    } else if (activeProject) {
      setSelectedPaths(activeProject.selectedPaths);
    }
    setMentorMode(target.mentorMode ?? 'strict-socratic');
    setStudyMode(target.studyMode ?? 'socratic');
    setPyqMarks(target.pyqMarks ?? '5');
    setSelectedModel(target.selectedModel ?? '');
    setTokenSaver(target.tokenSaver ?? true);
    setRoadmapScope(target.roadmapScope ?? (target.isGlobal ? 'global' : 'thread'));

    const matchedTopic =
      findTopicNodeById(target.roadmap ?? [], target.topicId) ??
      findTopicNodeById(globalRoadmap, target.topicId);
    setActiveTopic(matchedTopic);

    logClick('select_thread', {
      threadId: target.id,
      title: target.title,
      topicId: target.topicId ?? null,
    });
  };

  const handleCreateThread = (
    title?: string,
    topicId?: string,
    seedRoadmap?: StudyTopicNode[],
  ): ChatThread => {
    const nonGlobalCount = threads.filter((t) => !t.isGlobal).length;
    const derivedSeed =
      seedRoadmap && seedRoadmap.length > 0
        ? cloneTopicNodes(seedRoadmap)
        : title
          ? extractSubtreeFromGlobal(globalRoadmap, topicId || title)
          : [];
    const newTh: ChatThread = {
      ...makeThread(title || `Chat ${nonGlobalCount + 1}`, topicId),
      selectedPaths: [...selectedPaths],
      mentorMode,
      studyMode,
      pyqMarks,
      selectedModel,
      tokenSaver,
      roadmapScope: 'thread',
      roadmap: derivedSeed,
    };
    setThreads((prev) => [...prev, newTh]);
    setActiveThreadId(newTh.id);
    setRoadmapScope('thread');
    if (!topicId) setActiveTopic(null);
    logClick('create_thread', {
      threadId: newTh.id,
      title: newTh.title,
      topicId: topicId ?? null,
    });
    return newTh;
  };

  const handleRenameThread = (threadId: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    setThreads((prev) =>
      prev.map((t) => (t.id === threadId && !t.isGlobal ? { ...t, title: trimmed } : t)),
    );
    logClick('rename_thread', { threadId, title: trimmed });
  };

  const handleDeleteThreads = async (threadIds: string[]) => {
    if (!activeProject || !window.studyAPI || threadIds.length === 0) return;
    const idSet = new Set(threadIds);
    const deletable = threads.filter((t) => !t.isGlobal && idSet.has(t.id));
    if (deletable.length === 0) return;

    for (const t of deletable) {
      await window.studyAPI.agy.stopSession(getSessionId(activeProject.id, t.id));
    }
    const deletableSet = new Set(deletable.map((t) => t.id));
    const remaining = threads.filter((t) => !deletableSet.has(t.id));
    if (remaining.length === 0) return;

    logClick('delete_threads', {
      count: deletable.length,
      titles: deletable.map((t) => t.title),
    });
    setThreads(remaining);
    if (deletableSet.has(activeThreadId)) {
      handleSelectThread(remaining[0].id);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    await handleDeleteThreads([threadId]);
  };

  const handleClearGlobalChat = async () => {
    if (!activeProject || !window.studyAPI) return;
    const globalTh = threads.find((t) => t.isGlobal);
    if (!globalTh) return;
    await window.studyAPI.agy.stopSession(getSessionId(activeProject.id, globalTh.id));
    logClick('clear_global_chat', { previousMessages: globalTh.messages.length });
    setThreads((prev) =>
      prev.map((t) =>
        t.isGlobal
          ? { ...t, messages: [], conversationId: undefined, updatedAt: new Date().toISOString() }
          : t,
      ),
    );
  };

  const handleChangeMentorMode = (mode: MentorMode) => {
    setMentorMode(mode);
    patchActiveThread({ mentorMode: mode });
    logClick('change_mentor_mode', { threadId: activeThreadIdRef.current, mode });
  };

  const handleChangeStudyMode = (mode: StudyActivityMode) => {
    setStudyMode(mode);
    patchActiveThread({ studyMode: mode });
    logClick('change_study_mode', { threadId: activeThreadIdRef.current, mode });
  };

  const handleChangePyqMarks = (marks: ExamMarkTier) => {
    setPyqMarks(marks);
    patchActiveThread({ pyqMarks: marks });
    logClick('change_pyq_marks', { threadId: activeThreadIdRef.current, marks });
  };

  const handleChangeModel = (model: string) => {
    setSelectedModel(model);
    patchActiveThread({ selectedModel: model });
    logClick('change_model', { threadId: activeThreadIdRef.current, model: model || 'default' });
  };

  const handleChangeRoadmapScope = (scope: 'thread' | 'global') => {
    setRoadmapScope(scope);
    patchActiveThread({ roadmapScope: scope });
    logClick('change_roadmap_scope', { threadId: activeThreadIdRef.current, scope });
  };

  const handleChangeTokenSaver = (enabled: boolean) => {
    setTokenSaver(enabled);
    patchActiveThread({ tokenSaver: enabled });
    logClick('toggle_token_saver', { threadId: activeThreadIdRef.current, enabled });
  };

  const handleSendMessage = useCallback(
    async (userText: string, overrideThread?: ChatThread) => {
      if (!activeProject || !window.studyAPI || isStreaming) return;
      const targetThread = overrideThread ?? activeThread;
      if (!targetThread) return;

      const focusNote =
        focusedRefs.length > 0
          ? `[Focused Source(s): ${focusedRefs.map((r) => r.relPath).join(', ')}]\n`
          : '';
      const combinedUserText = `${focusNote}${userText}`;

      const isFirstTurn = targetThread.messages.length === 0;
      const hasRoadmapAlready =
        (targetThread.roadmap && targetThread.roadmap.length > 0) || globalRoadmap.length > 0;
      const compiledPrompt = buildSocraticMentorPrompt({
        projectName: activeProject.name,
        selectedPaths,
        pyqPaths,
        sourceIndex,
        mentorMode,
        studyMode,
        pyqMarks,
        activeTopic,
        threadTitle: targetThread.title,
        focusedRelPaths: focusedRefs.map((r) => r.relPath),
        hasConversationId: Boolean(targetThread.conversationId),
        hasRoadmapAlready,
        tokenSaver,
        userMessage: combinedUserText,
        isFirstTurn,
      });

      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: combinedUserText,
        timestamp: new Date().toISOString(),
      };
      const assistantPlaceholder: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: '',
        timestamp: new Date().toISOString(),
        streaming: true,
        tools: [],
      };

      setFocusedRefs([]);
      logClick('send_message', {
        threadId: targetThread.id,
        studyMode,
        mentorMode,
        topicId: activeTopic?.id ?? null,
        selectedCount: selectedPaths.length,
        preview: userText.slice(0, 80),
      });
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetThread.id
            ? {
                ...t,
                title:
                  !t.isGlobal && isFirstTurn && /^Chat \d+$|^Study \d+$/.test(t.title)
                    ? userText.slice(0, 28)
                    : t.title,
                messages: [...t.messages, userMsg, assistantPlaceholder],
                updatedAt: new Date().toISOString(),
              }
            : t,
        ),
      );
      setIsStreaming(true);

      const attachmentDirs: string[] = [];
      const attachMatches = combinedUserText.matchAll(
        /\[(?:Attached Photo|Student diagram\/trace sketch saved at):\s*([^\|\]]+)/gi,
      );
      for (const m of attachMatches) {
        const rawPath = m[1].replace(/\s*\(view\s+.*$/i, '').trim();
        const slashIdx = Math.max(rawPath.lastIndexOf('\\'), rawPath.lastIndexOf('/'));
        if (slashIdx > 0) attachmentDirs.push(rawPath.slice(0, slashIdx));
      }

      const extraDirs = Array.from(
        new Set([
          ...linkedPaths.map((p) => {
            const node = tree.find((n) => n.absPath.toLowerCase() === p.toLowerCase());
            if (node && !node.isDir) {
              const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
              return idx > 0 ? p.slice(0, idx) : p;
            }
            return p;
          }),
          ...attachmentDirs,
        ]),
      );

      const res = await window.studyAPI.agy.sendTurn({
        sessionId: getSessionId(activeProject.id, targetThread.id),
        prompt: compiledPrompt,
        projectRoot: activeProject.rootPath,
        extraDirs,
        model: selectedModel || undefined,
        resumeConversationId: targetThread.conversationId,
      });

      if (!res.ok) {
        setIsStreaming(false);
        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThread.id) return t;
            const nextMsgs = [...t.messages];
            const last = nextMsgs[nextMsgs.length - 1];
            if (last && last.role === 'assistant') {
              nextMsgs[nextMsgs.length - 1] = {
                ...last,
                streaming: false,
                error: res.error || 'Could not send message to agy CLI',
              };
            }
            return { ...t, messages: nextMsgs };
          }),
        );
      }
    },
    [
      activeProject,
      activeThread,
      isStreaming,
      focusedRefs,
      selectedPaths,
      pyqPaths,
      sourceIndex,
      mentorMode,
      studyMode,
      pyqMarks,
      activeTopic,
      linkedPaths,
      tree,
      selectedModel,
      tokenSaver,
      globalRoadmap,
    ],
  );

  const handleStopStreaming = async () => {
    if (!activeProject || !activeThread || !window.studyAPI) return;
    await window.studyAPI.agy.stopSession(getSessionId(activeProject.id, activeThread.id));
    setIsStreaming(false);
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== activeThread.id) return t;
        const nextMsgs = [...t.messages];
        const last = nextMsgs[nextMsgs.length - 1];
        if (last && last.role === 'assistant' && last.streaming) {
          nextMsgs[nextMsgs.length - 1] = { ...last, streaming: false };
        }
        return { ...t, messages: nextMsgs };
      }),
    );
  };

  const handleExportRevision = async () => {
    if (!activeProject || !window.studyAPI) return;
    logClick('export_revision', { threadCount: threads.length });
    const md = buildRevisionMarkdown(
      activeProject,
      threads,
      globalRoadmap,
      flashcards,
      annotations,
    );
    const safeName = activeProject.name.replace(/[^a-z0-9_-]+/gi, '_');
    await window.studyAPI.fs.saveMarkdownExport(`${safeName}_Revision_Sheet.md`, md);
  };

  const handleSaveToNotes = (title: string, content: string) => {
    const now = new Date().toISOString();
    const newNote: StudyNoteItem = {
      id: crypto.randomUUID(),
      title: title.trim() || 'Study Note',
      content,
      topicTitle: activeTopic?.title,
      sourceThreadTitle: activeThread?.title,
      createdAt: now,
      updatedAt: now,
    };
    setNotes((prev) => [newNote, ...prev]);
    logClick('save_note', { title: newNote.title, chars: content.length });
  };

  const handleSaveOcrText = async (relPath: string, ocrText: string) => {
    if (!activeProject || !sourceIndex || !window.studyAPI) return;
    logClick('save_ocr', { relPath, chars: ocrText.length });
    const updatedIndex: SourceIndex = {
      ...sourceIndex,
      files: sourceIndex.files.map((f) => (f.relPath === relPath ? { ...f, ocrText } : f)),
    };
    setSourceIndex(updatedIndex);
    await window.studyAPI.indexer.saveIndex(activeProject.id, updatedIndex);
  };

  const handleOpenFileInReader = (node: FileNode, diagram?: DiagramRef) => {
    logClick('open_reader', { relPath: node.relPath, page: diagram?.page ?? 1 });
    setReaderTarget({
      absPath: node.absPath,
      relPath: node.relPath,
      name: node.name,
      ext: node.ext || '',
      page: diagram?.page,
      line: diagram?.line,
      figLabel: diagram?.figLabel,
      caption: diagram?.caption,
      bbox: diagram?.bbox,
    });
  };

  const handleOpenDiagramToken = (token: ParsedDiagramToken) => {
    const cleanRel = token.file.replace(/\\/g, '/').replace(/^\.\//, '');
    let node = findNodeByRelPath(tree, cleanRel);

    if (!node) {
      const targetName = cleanRel.split('/').pop()?.toLowerCase();
      if (targetName) {
        node = collectAllFiles(tree).find((f) => f.name.toLowerCase() === targetName) ?? null;
      }
    }

    if (!node) return;

    const indexedDiag = sourceIndex?.diagrams.find(
      (d) =>
        d.file.toLowerCase() === node!.relPath.toLowerCase() &&
        ((token.page && d.page === token.page) ||
          d.figLabel.toLowerCase() === token.figLabel.toLowerCase()),
    );

    logClick('open_diagram_token', {
      relPath: node.relPath,
      page: token.page ?? indexedDiag?.page ?? 1,
      figLabel: token.figLabel || indexedDiag?.figLabel,
    });
    setReaderTarget({
      absPath: node.absPath,
      relPath: node.relPath,
      name: node.name,
      ext: node.ext || '',
      page: token.page ?? indexedDiag?.page ?? 1,
      line: token.line ?? indexedDiag?.line,
      figLabel: token.figLabel || indexedDiag?.figLabel,
      caption: token.caption || indexedDiag?.caption,
      bbox: indexedDiag?.bbox ?? null,
    });
  };

  const handleOpenSourceLink = (href: string, label?: string) => {
    const [rawBase, rawHash = ''] = href.split('#');
    let decoded = rawBase.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw if malformed URI
    }
    const pageMatch = rawHash.match(/(?:^|&|\b)(?:page|p)=(\d+)/i);
    const lineMatch = rawHash.match(/(?:^|&|\b)L(\d+)/i);
    const parsedPage = pageMatch ? Number(pageMatch[1]) : undefined;
    const parsedLine = lineMatch ? Number(lineMatch[1]) : undefined;

    const normalizedHref = decoded
      .replace(/^file:\/\/\//i, '')
      .replace(/^file:\/\//i, '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '');

    const allFiles = collectAllFiles(tree);
    let node: FileNode | null =
      allFiles.find((f) => f.absPath.replace(/\\/g, '/').toLowerCase() === normalizedHref.toLowerCase()) ??
      findNodeByRelPath(tree, normalizedHref);

    if (!node && normalizedHref) {
      const low = normalizedHref.toLowerCase();
      const baseName = low.split('/').pop() || '';
      node =
        allFiles.find((f) => f.relPath.toLowerCase().endsWith(`/${low}`)) ??
        allFiles.find((f) => f.name.toLowerCase() === baseName) ??
        null;
    }

    if (!node && label) {
      const cleanLabel = label.trim().toLowerCase().split('/').pop() || '';
      if (cleanLabel) {
        node = allFiles.find((f) => f.name.toLowerCase() === cleanLabel) ?? null;
      }
    }

    if (!node && /^[a-zA-Z]:[\\/]/.test(normalizedHref)) {
      const fileName = normalizedHref.split('/').pop() || label || 'photo';
      const dotIdx = fileName.lastIndexOf('.');
      const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : '';
      logClick('open_ai_source_link', { href, absPath: normalizedHref, page: parsedPage ?? 1 });
      setReaderTarget({
        absPath: normalizedHref,
        relPath: fileName,
        name: fileName,
        ext,
        page: parsedPage,
        line: parsedLine,
      });
      return;
    }

    if (!node) return;

    logClick('open_ai_source_link', {
      href,
      relPath: node.relPath,
      page: parsedPage ?? 1,
    });
    setReaderTarget({
      absPath: node.absPath,
      relPath: node.relPath,
      name: node.name,
      ext: node.ext || '',
      page: parsedPage,
      line: parsedLine,
    });
  };

  const handleSelectTopic = (node: StudyTopicNode) => {
    logClick('select_topic', { topicId: node.id, title: node.title, level: node.level });
    setActiveTopic(node);
    const existingThread = threads.find((t) => t.topicId === node.id);
    if (existingThread) {
      handleSelectThread(existingThread.id);
      return;
    }
    if (!isStreaming) {
      const th = handleCreateThread(node.title.slice(0, 26), node.id, [node]);
      handleSendMessage(
        `Let's revise the ${node.level} "${node.title}". Break it down briefly and ask your first diagnostic/intuition question before revealing the standard answer.`,
        th,
      );
    }
  };

  const handleCycleStatus = async (topicId: string) => {
    const findTitle = (list: StudyTopicNode[]): StudyTopicNode | null => {
      for (const n of list) {
        if (n.id === topicId) return n;
        const c = findTitle(n.children);
        if (c) return c;
      }
      return null;
    };

    if (effectiveScope === 'global') {
      const updatedGlobal = cycleNodeStatusInTree(globalRoadmap, topicId);
      setGlobalRoadmap(updatedGlobal);
      const targetNode = findTitle(updatedGlobal);
      logClick('cycle_topic_status', {
        scope: 'global',
        topicId,
        title: targetNode?.title,
        status: targetNode?.status,
      });
      if (targetNode) {
        setThreads((prev) =>
          prev.map((t) =>
            t.roadmap
              ? { ...t, roadmap: syncTopicStatusByTitle(t.roadmap, topicId, targetNode.title, targetNode.status) }
              : t,
          ),
        );
      }
      if (activeProject && window.studyAPI) {
        await window.studyAPI.projects.updateRoadmap(activeProject.id, updatedGlobal);
      }
    } else if (activeThread) {
      const updatedThreadMap = cycleNodeStatusInTree(displayedRoadmap, topicId);
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThread.id ? { ...t, roadmap: updatedThreadMap } : t)),
      );
      const targetNode = findTitle(updatedThreadMap);
      logClick('cycle_topic_status', {
        scope: 'thread',
        threadId: activeThread.id,
        topicId,
        title: targetNode?.title,
        status: targetNode?.status,
      });
      if (targetNode) {
        const syncedGlobal = syncTopicStatusByTitle(
          globalRoadmap,
          topicId,
          targetNode.title,
          targetNode.status,
        );
        setGlobalRoadmap(syncedGlobal);
        if (activeProject && window.studyAPI) {
          await window.studyAPI.projects.updateRoadmap(activeProject.id, syncedGlobal);
        }
      }
    }
  };

  const handleUpdateRoadmap = async (nextRoadmap: StudyTopicNode[]) => {
    logClick('update_roadmap', {
      scope: effectiveScope,
      threadId: activeThread?.id,
      topCount: nextRoadmap.length,
    });
    if (activeTopic) {
      const stillExists = (list: StudyTopicNode[]): boolean =>
        list.some((n) => n.id === activeTopic.id || stillExists(n.children));
      if (!stillExists(nextRoadmap)) setActiveTopic(null);
    }

    if (effectiveScope === 'global') {
      setGlobalRoadmap(nextRoadmap);
      if (activeProject && window.studyAPI) {
        await window.studyAPI.projects.updateRoadmap(activeProject.id, nextRoadmap);
      }
    } else if (activeThread) {
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThread.id ? { ...t, roadmap: nextRoadmap } : t)),
      );
    }
  };

  const handleSyncThreadFromGlobal = () => {
    if (!activeThread || activeThread.isGlobal) return;
    logClick('sync_thread_from_global', { threadId: activeThread.id });
    const derived = extractSubtreeFromGlobal(
      globalRoadmap,
      activeThread.topicId || activeThread.title,
    );
    const seed = derived.length > 0 ? derived : cloneTopicNodes(globalRoadmap);
    setThreads((prev) =>
      prev.map((t) => (t.id === activeThread.id ? { ...t, roadmap: seed } : t)),
    );
  };

  const handleSearchSelect = (hit: GlobalSearchHit) => {
    if (hit.topic) {
      handleSelectTopic(hit.topic);
      return;
    }
    if (hit.flashcard) {
      setShowFlashcards(true);
      return;
    }
    if (hit.file) {
      const node = findNodeByRelPath(tree, hit.file);
      if (node) {
        setReaderTarget({
          absPath: node.absPath,
          relPath: node.relPath,
          name: node.name,
          ext: node.ext || '',
          page: hit.page ?? hit.diagram?.page,
          line: hit.line ?? hit.diagram?.line,
          figLabel: hit.diagram?.figLabel,
          caption: hit.diagram?.caption,
          bbox: hit.diagram?.bbox,
        });
      }
    }
  };

  const handleBackToProjects = async () => {
    if (activeProject && window.studyAPI) {
      logClick('close_project', { name: activeProject.name });
      await window.studyAPI.projects.saveAppState({ lastActiveProjectId: null });
      for (const t of threads) {
        await window.studyAPI.agy.stopSession(getSessionId(activeProject.id, t.id));
      }
      setProjects(await window.studyAPI.projects.list());
    }
    setHydratedProjectId(null);
    hydratedProjectIdRef.current = null;
    setActiveProject(null);
    setIsStreaming(false);
    setReaderTarget(null);
  };

  const startPanelResize = (side: 'left' | 'right' | 'split', e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW =
      side === 'left'
        ? leftSidebarWidth
        : side === 'right'
          ? rightRoadmapWidth
          : splitReaderWidth;

    setResizingPanel(side);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'left') {
        setLeftSidebarWidth(Math.min(520, Math.max(210, startW + dx)));
      } else if (side === 'right') {
        setRightRoadmapWidth(Math.min(540, Math.max(230, startW - dx)));
      } else {
        setSplitReaderWidth(Math.min(760, Math.max(300, startW - dx)));
      }
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      setResizingPanel(null);
      const dx = ev.clientX - startX;
      logClick('resize_panel', { side, delta: Math.round(dx) });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="relative flex h-screen flex-row overflow-hidden bg-[#0a0b0e] bg-[radial-gradient(ellipse_at_top,rgba(30,63,216,0.10),transparent_58%)] text-stone-100">
      <Particles quantity={120} staticity={42} ease={40} size={0.55} />

      {/* Desktop Left Sidebar spans full height (Taskplus-style) */}
      {activeProject && showLeftSidebar && (
        <>
          <SourceTreeSidebar
            projectId={activeProject.id}
            width={leftSidebarWidth}
            tree={tree}
            selectedPaths={selectedPaths}
            excludedPaths={excludedPaths}
            pyqPaths={pyqPaths}
            virtualMoves={virtualMoves}
            virtualOrder={virtualOrder}
            sourceIndex={sourceIndex}
            isIndexing={isIndexing}
            threads={threads}
            activeThreadId={activeThread?.id ?? ''}
            isStreaming={isStreaming}
            expandedFolders={expandedSourceFolders}
            onChangeExpandedFolders={(next) => {
              setExpandedSourceFolders(next);
              logClick('toggle_source_folders', { count: next.length });
            }}
            onSelectThread={handleSelectThread}
            onCreateThread={(title) => handleCreateThread(title)}
            onRenameThread={handleRenameThread}
            onDeleteThread={handleDeleteThread}
            onDeleteThreads={handleDeleteThreads}
            onClearGlobalChat={handleClearGlobalChat}
            onChangeSelectedPaths={handleChangeSelectedPaths}
            onTogglePyqPath={handleTogglePyqPath}
            onReindex={handleReindex}
            onOpenFileInReader={handleOpenFileInReader}
            onRenameNode={handleRenameNode}
            onRemoveNode={handleRemoveNode}
            onRestoreExcludedPath={handleRestoreExcludedPath}
            onRestoreAllExcluded={handleRestoreAllExcluded}
            onAddExternalPaths={handleAddExternalPaths}
            onVirtualDrop={handleVirtualDrop}
            onResetVirtualLayout={handleResetVirtualLayout}
          />
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={(e) => startPanelResize('left', e)}
            onDoubleClick={() => setLeftSidebarWidth(308)}
            title="Drag to resize left panel width (double-click to reset)"
            className={`group relative z-20 hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center transition-colors md:flex ${
              resizingPanel === 'left' ? 'bg-[#4f7cff]/40' : 'bg-transparent hover:bg-[#4f7cff]/25'
            }`}
          >
            <span className="h-8 w-[2px] rounded-full bg-white/10 transition-colors group-hover:bg-[#4f7cff]" />
          </div>
        </>
      )}

      {/* Right Column: Top Frameless Breadcrumb Bar + Workspace / Launcher */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="titlebar-drag relative z-20 flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] bg-[#121317]/95 pl-5 pr-[156px] backdrop-blur-xl">
          <div className="titlebar-no-drag flex min-w-0 items-center gap-2.5">
            {(!activeProject || !showLeftSidebar) && (
              <div className="flex shrink-0 items-center gap-2.5 pr-1">
                <img src="./logo.png" alt="Korsa" className="h-6 w-6 shrink-0 rounded-md" />
                <span className="hidden font-display text-[14px] font-semibold tracking-tight text-white sm:inline">
                  Korsa
                </span>
              </div>
            )}

            {activeProject && (
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={handleBackToProjects}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-transparent px-2.5 text-xs font-medium text-[#9ca3af] transition-all hover:border-white/[0.1] hover:bg-white/[0.05] hover:text-white active:scale-[0.97]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Projects</span>
                </button>
                <span className="text-xs text-stone-600">/</span>
                <div className="flex min-w-0 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1">
                  <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0" aria-hidden="true">
                    <path
                      d="M3 6.75C3 5.507 4.007 4.5 5.25 4.5H9.172C9.769 4.5 10.341 4.737 10.763 5.159L11.841 6.237C12.263 6.659 12.835 6.896 13.432 6.896H18.75C19.993 6.896 21 7.903 21 9.146V17.25C21 18.493 19.993 19.5 18.75 19.5H5.25C4.007 19.5 3 18.493 3 17.25V6.75Z"
                      fill="#3258d8"
                    />
                    <rect x="3" y="8.2" width="18" height="11.3" rx="2.4" fill="#4f7cff" />
                  </svg>
                  <span
                    className="max-w-[160px] truncate font-display text-[13px] font-semibold tracking-tight text-white sm:max-w-[260px]"
                    title={activeProject.name}
                  >
                    {activeProject.name}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                logClick('open_data_dir');
                window.studyAPI?.projects.openDataDir();
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-[#9ca3af] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white active:scale-[0.97]"
              title="Open saved study data & click activity logs folder"
            >
              <Database className="h-3.5 w-3.5 text-[#6094ff]" />
              <span className="hidden xl:inline">Saved Data</span>
            </button>
          </div>

          {activeProject && (
            <div className="titlebar-no-drag flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  logClick('open_search');
                  setShowSearch(true);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white active:scale-[0.97]"
                title="Global Search (Ctrl+K)"
              >
                <Search className="h-3.5 w-3.5 text-[#6094ff]" />
                <span className="hidden md:inline">Search</span>
                <span className="hidden rounded-md border border-white/10 bg-black/30 px-1.5 py-0.5 font-sans text-[10px] text-[#9ca3af] lg:inline">
                  Ctrl+K
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  logClick('open_flashcards');
                  setShowFlashcards(true);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white active:scale-[0.97]"
                title="Open Spaced-Repetition Flashcard Deck"
              >
                <Layers className="h-3.5 w-3.5 text-[#34d399]" />
                <span className="hidden sm:inline">Cards</span>
                {dueCardCount > 0 && (
                  <span className="rounded-md bg-[#10b981]/20 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#34d399]">
                    {dueCardCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  logClick('open_notes');
                  setShowNotes(true);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] px-2.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all hover:border-white/[0.2] hover:brightness-110 active:scale-[0.97]"
                title="Open Study Notebook (save answers from chat or write notes)"
              >
                <NotebookPen className="h-3.5 w-3.5 shrink-0 text-[#fbbf24]" />
                <span>Notes</span>
                {notes.length > 0 && (
                  <span className="rounded-md bg-white/[0.09] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#fde68a]">
                    {notes.length}
                  </span>
                )}
              </button>

              <span className="mx-0.5 h-4 w-px bg-white/[0.08]" />

              <button
                type="button"
                onClick={() =>
                  setShowLeftSidebar((v) => {
                    const next = !v;
                    logClick('toggle_left_sidebar', { open: next });
                    return next;
                  })
                }
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-transparent text-[#9ca3af] transition hover:border-white/[0.1] hover:bg-white/[0.06] hover:text-white"
                title="Toggle Sources Sidebar"
              >
                {showLeftSidebar ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() =>
                  setShowRightRoadmap((v) => {
                    const next = !v;
                    logClick('toggle_right_roadmap', { open: next });
                    return next;
                  })
                }
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-transparent text-[#9ca3af] transition hover:border-white/[0.1] hover:bg-white/[0.06] hover:text-white"
                title="Toggle Topic Roadmap"
              >
                {showRightRoadmap ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
              </button>
            </div>
          )}
        </div>

        {/* Main Content */}
        {!activeProject ? (
          <ProjectLauncher
            projects={projects}
            isLoading={isLauncherBusy}
            onCreateFromDirectory={handleCreateFromDirectory}
            onSelectProject={openProjectWorkspace}
            onDeleteProject={handleDeleteProject}
          />
        ) : (
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {(showLeftSidebar || (showRightRoadmap && !pinnedSplit)) && (
              <div
                onClick={() => {
                  setShowLeftSidebar(false);
                  setShowRightRoadmap(false);
                }}
                className="animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-30 bg-black/60 backdrop-blur-[2px] md:hidden"
              />
            )}

          <MentorChatPane
            projectName={activeProject.name}
            threads={threads}
            activeThreadId={activeThread?.id ?? ''}
            messages={messages}
            isStreaming={isStreaming}
            mentorMode={mentorMode}
            studyMode={studyMode}
            pyqMarks={pyqMarks}
            models={models}
            selectedModel={selectedModel}
            activeTopic={activeTopic}
            selectedSourceCount={selectedPaths.length}
            tokenSaver={tokenSaver}
            focusedRefs={focusedRefs}
            onSelectThread={handleSelectThread}
            onCreateThread={(title) => handleCreateThread(title)}
            onDeleteThread={handleDeleteThread}
            onChangeMentorMode={handleChangeMentorMode}
            onChangeStudyMode={handleChangeStudyMode}
            onChangePyqMarks={handleChangePyqMarks}
            onChangeModel={handleChangeModel}
            onChangeTokenSaver={handleChangeTokenSaver}
            onSendMessage={(text) => handleSendMessage(text)}
            onStopStreaming={handleStopStreaming}
            onExportRevision={handleExportRevision}
            onOpenScratchpad={() => {
              logClick('open_scratchpad');
              setShowScratchpad(true);
            }}
            onOpenDiagramToken={handleOpenDiagramToken}
            onOpenSourceLink={handleOpenSourceLink}
            onSaveToNotes={handleSaveToNotes}
            onDropSourceRef={handleDropSourceRef}
            onRemoveFocusedRef={(relPath) =>
              setFocusedRefs((prev) => prev.filter((r) => r.relPath !== relPath))
            }
          />

          {pinnedSplit && readerTarget && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                onMouseDown={(e) => startPanelResize('split', e)}
                onDoubleClick={() => setSplitReaderWidth(460)}
                title="Drag to resize split reader width (double-click to reset)"
                className={`group hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center transition-colors md:flex ${
                  resizingPanel === 'split' ? 'bg-[#38bdf8]/40' : 'bg-transparent hover:bg-[#38bdf8]/25'
                }`}
              >
                <span className="h-8 w-[2px] rounded-full bg-white/10 transition-colors group-hover:bg-[#38bdf8]" />
              </div>
              <ReaderOverlay
                target={readerTarget}
                sourceIndex={sourceIndex}
                pinnedSplit={true}
                splitWidth={splitReaderWidth}
                annotations={annotations}
                onTogglePinnedSplit={() => {
                  logClick('toggle_split_reader', { pinned: false });
                  setPinnedSplit(false);
                }}
                onSaveAnnotation={(ann) => {
                  logClick('save_bookmark', { relPath: ann.relPath, page: ann.page });
                  setAnnotations((prev) => [ann, ...prev]);
                }}
                onDeleteAnnotation={(id) => {
                  logClick('delete_bookmark', { id });
                  setAnnotations((prev) => prev.filter((a) => a.id !== id));
                }}
                onSaveOcrText={handleSaveOcrText}
                onClose={() => {
                  logClick('close_reader');
                  setReaderTarget(null);
                }}
                onAskAboutTarget={(prompt) => handleSendMessage(prompt)}
              />
            </>
          )}

          {showRightRoadmap && !pinnedSplit && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                onMouseDown={(e) => startPanelResize('right', e)}
                onDoubleClick={() => setRightRoadmapWidth(328)}
                title="Drag to resize roadmap panel width (double-click to reset)"
                className={`group hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center transition-colors md:flex ${
                  resizingPanel === 'right' ? 'bg-[#38bdf8]/40' : 'bg-transparent hover:bg-[#38bdf8]/25'
                }`}
              >
                <span className="h-8 w-[2px] rounded-full bg-white/10 transition-colors group-hover:bg-[#38bdf8]" />
              </div>
              <TopicRoadmapPanel
                width={rightRoadmapWidth}
                roadmap={displayedRoadmap}
                activeTopicId={activeTopic?.id ?? null}
                isGlobalThread={Boolean(activeThread?.isGlobal)}
                roadmapScope={effectiveScope}
                hasGlobalRoadmap={globalRoadmap.length > 0}
                sourceIndex={sourceIndex}
                selectedPaths={selectedPaths}
                excludedPaths={excludedPaths}
                expandedTopicIds={expandedTopicIds}
                dismissedTitles={dismissedSuggestions}
                onChangeExpandedTopicIds={(ids) => {
                  setExpandedTopicIds(ids);
                  logClick('toggle_roadmap_topics', { expandedCount: ids.length });
                }}
                onChangeDismissedTitles={(titles) => {
                  setDismissedSuggestions(titles);
                  logClick('dismiss_topic_suggestion', { count: titles.length });
                }}
                onChangeRoadmapScope={handleChangeRoadmapScope}
                onSyncFromGlobal={handleSyncThreadFromGlobal}
                onSelectTopic={handleSelectTopic}
                onCycleStatus={handleCycleStatus}
                onUpdateRoadmap={handleUpdateRoadmap}
                onRequestBreakdown={() =>
                  handleSendMessage(
                    'Inspect my active selected sources and emit a structured [[ROADMAP]] breaking them down into Units -> Topics -> Sub-topics -> Sub-sub-topics, then ask which one I want to tackle first.',
                  )
                }
              />
            </>
          )}
          </div>
        )}
      </div>

      {!pinnedSplit && readerTarget && (
        <ReaderOverlay
          target={readerTarget}
          sourceIndex={sourceIndex}
          pinnedSplit={false}
          annotations={annotations}
          onTogglePinnedSplit={() => {
            logClick('toggle_split_reader', { pinned: true });
            setPinnedSplit(true);
          }}
          onSaveAnnotation={(ann) => {
            logClick('save_bookmark', { relPath: ann.relPath, page: ann.page });
            setAnnotations((prev) => [ann, ...prev]);
          }}
          onDeleteAnnotation={(id) => {
            logClick('delete_bookmark', { id });
            setAnnotations((prev) => prev.filter((a) => a.id !== id));
          }}
          onSaveOcrText={handleSaveOcrText}
          onClose={() => {
            logClick('close_reader');
            setReaderTarget(null);
          }}
          onAskAboutTarget={(prompt) => handleSendMessage(prompt)}
        />
      )}

      <FlashcardDeckModal
        isOpen={showFlashcards}
        cards={flashcards}
        onClose={() => setShowFlashcards(false)}
        onUpdateCards={(next) => {
          logClick('review_flashcards', { count: next.length });
          setFlashcards(next);
        }}
        onExtractFromChats={() => {
          const added = extractFlashcardsFromThreads(threads, flashcards);
          if (added.length > 0) setFlashcards((prev) => [...added, ...prev]);
          return added.length;
        }}
        onGenerateWithAI={() =>
          handleSendMessage(
            'Generate 6 high-yield active-recall flashcards from my active selected sources and emit them inside [[FLASHCARDS]][{"front":"...","back":"...","topic":"..."}][[/FLASHCARDS]].',
          )
        }
      />

      <GlobalSearchModal
        isOpen={showSearch}
        tree={tree}
        excludedPaths={excludedPaths}
        sourceIndex={sourceIndex}
        roadmap={globalRoadmap}
        flashcards={flashcards}
        annotations={annotations}
        onClose={() => setShowSearch(false)}
        onSelectHit={handleSearchSelect}
      />

      <ScratchpadDrawer
        isOpen={showScratchpad}
        onClose={() => setShowScratchpad(false)}
        onSendToMentor={(prompt) => handleSendMessage(prompt)}
      />

      {activeProject && (
        <NotesDrawer
          isOpen={showNotes}
          projectName={activeProject.name}
          notes={notes}
          activeTopicTitle={activeTopic?.title}
          onClose={() => setShowNotes(false)}
          onUpdateNotes={(next) => {
            setNotes(next);
            logClick('update_notes', { count: next.length });
          }}
        />
      )}
    </div>
  );
};

export default App;
