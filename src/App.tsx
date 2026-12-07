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
  QrCode,
  SlidersHorizontal,
  Smartphone,
  Terminal,
  Minus,
  Maximize2,
  Minimize2,
  X,
  MessageSquare,
  Folder,
  ListTree,
} from 'lucide-react';
import { getStudyAPI, isElectronDesktop } from '@/lib/studyApiClient';
import { parseKorsaQrInput } from '@/components/ConnectPhoneModal';
import {
  addMobileFilesToCourse,
  createMobileCourseFromFiles,
  createMobileEmptyFolder,
  getMobilePairConnection,
  saveMobileAiConfig,
  saveMobilePairConnection,
  syncCourseFromLaptop,
  type MobileImportedFileInput,
} from '@/lib/mobileVault';
import type {
  AgyModelInfo,
  AgyStreamPayload,
  ChatMessage,
  ChatThread,
  CliAccountStatus,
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
  TopicStatus,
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
import { ConnectPhoneModal } from '@/components/ConnectPhoneModal';
import { AiEngineSettingsModal } from '@/components/AiEngineSettingsModal';
import { CliAccountModal } from '@/components/CliAccountModal';
import {
  DoubtChatOverlay,
  SelectionAskDoubtFloater,
  type DoubtTarget,
} from '@/components/DoubtChatOverlay';
import { Particles } from '@/components/ui/background-particles';
import {
  buildSocraticMentorPrompt,
  detectAutoSyllabusNextStep,
  detectSyllabusMapperContinuation,
  extractSyllabusMappingProgress,
} from '@/prompts/socraticMentorPrompt';

const ROADMAP_AI_REQUEST_TEXT =
  'Map all selected sources in my context into the complete exam-focused syllabus topic tree (ALL detected units in full depth) and study roadmap table all at once.';
import { parseMentorContent, type ParsedDiagramToken } from '@/utils/citationParser';
import {
  cloneTopicNodes,
  cycleNodeStatusInTree,
  extractSubtreeFromGlobal,
  findTopicPathByIdOrTitle,
  mergeRoadmapNodes,
  recoverRoadmapFromMessages,
  setNodeStatusWithHierarchy,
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
    mentorMode: 'guided-auto-standard',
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
    mentorMode: 'guided-auto-standard',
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
  const [mentorMode, setMentorMode] = useState<MentorMode>('guided-auto-standard');
  const [studyMode, setStudyMode] = useState<StudyActivityMode>('socratic');
  const [pyqMarks, setPyqMarks] = useState<ExamMarkTier>('5');
  const [models, setModels] = useState<AgyModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [tokenSaver, setTokenSaver] = useState<boolean>(true);

  const [isLauncherBusy, setIsLauncherBusy] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [showLeftSidebar, setShowLeftSidebar] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [showRightRoadmap, setShowRightRoadmap] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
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
  const [showConnectPhone, setShowConnectPhone] = useState(false);
  const [doubtTarget, setDoubtTarget] = useState<DoubtTarget | null>(null);
  const [qrTargetProject, setQrTargetProject] = useState<StudyProject | null>(null);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showCliAccount, setShowCliAccount] = useState(false);
  const [cliStatus, setCliStatus] = useState<CliAccountStatus | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );
  const [mobileTab, setMobileTab] = useState<'chat' | 'sources' | 'roadmap'>('chat');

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
  const autoSyllabusMapThreadsRef = useRef<Map<string, { steps: number }>>(new Map());
  const [pendingAutoSyllabusTurn, setPendingAutoSyllabusTurn] = useState<{
    threadId: string;
    text: 'NEXT' | 'ROADMAP';
  } | null>(null);
  const sessionSaveTimerRef = useRef<number | null>(null);
  const latestSessionPayloadRef = useRef<{ projectId: string; payload: Parameters<NonNullable<Window['studyAPI']>['projects']['saveSession']>[1] } | null>(null);

  const logClick = useCallback((action: string, detail?: Record<string, unknown>) => {
    const proj = activeProjectRef.current;
    if (!proj) return;
    getStudyAPI().projects.logActivity(proj.id, action, detail).catch(() => {});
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

  // Flush any pending session changes on window close or mobile backgrounding
  useEffect(() => {
    const flushNow = () => {
      const snap = latestSessionPayloadRef.current;
      if (snap && hydratedProjectIdRef.current === snap.projectId) {
        getStudyAPI().projects.saveSession(snap.projectId, snap.payload);
      }
    };
    const onVisibility = () => {
      if (document.hidden) flushNow();
    };
    window.addEventListener('beforeunload', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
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

  // Subscribe to background agy/Gemini/OpenAI stream events (batched via rAF to avoid mobile lag)
  useEffect(() => {
    const pendingDeltas = new Map<string, string>();
    const pendingConvIds = new Map<string, string>();
    let flushTimer: number | null = null;

    const flushPendingDeltas = () => {
      flushTimer = null;
      if (pendingDeltas.size === 0 && pendingConvIds.size === 0) return;
      const deltaSnap = new Map(pendingDeltas);
      const convSnap = new Map(pendingConvIds);
      pendingDeltas.clear();
      pendingConvIds.clear();

      setThreads((prev) =>
        prev.map((t) => {
          const delta = deltaSnap.get(t.id);
          const convId = convSnap.get(t.id);
          if (!delta && !convId) return t;
          let nextMsgs = t.messages;
          if (delta && nextMsgs.length > 0) {
            const lastIdx = nextMsgs.length - 1;
            if (nextMsgs[lastIdx].role === 'assistant') {
              nextMsgs = [...nextMsgs];
              nextMsgs[lastIdx] = {
                ...nextMsgs[lastIdx],
                content: (nextMsgs[lastIdx].content || '') + delta,
              };
            }
          }
          return {
            ...t,
            ...(convId ? { conversationId: convId } : {}),
            messages: nextMsgs,
            updatedAt: new Date().toISOString(),
          };
        }),
      );
    };

    const scheduleFlush = () => {
      if (flushTimer !== null) return;
      flushTimer = window.setTimeout(flushPendingDeltas, 50);
    };

    const unsubscribe = getStudyAPI().agy.onStreamEvent((payload: AgyStreamPayload) => {
      const proj = activeProjectRef.current;
      if (!proj) return;
      const prefix = `proj-${proj.id}-`;
      if (!payload.sessionId.startsWith(prefix)) return;
      const targetThreadId = payload.sessionId.slice(prefix.length);

      if (payload.conversationId) {
        pendingConvIds.set(targetThreadId, payload.conversationId);
        if (payload.event !== 'step_update') {
          scheduleFlush();
        }
      }

      if (payload.event === 'step_update') {
        const isText = payload.stepType === 'agent_response' || payload.stepType === 'TEXT';
        const isTool = payload.stepType === 'tool' || payload.stepType === 'TOOL_CALL';

        if (isText && payload.textDelta) {
          pendingDeltas.set(targetThreadId, (pendingDeltas.get(targetThreadId) || '') + payload.textDelta);
          scheduleFlush();
        } else if (isTool && payload.toolName) {
          if (flushTimer !== null) {
            window.clearTimeout(flushTimer);
          }
          flushPendingDeltas();
          setThreads((prev) =>
            prev.map((t) => {
              if (t.id !== targetThreadId) return t;
              const nextMsgs = [...t.messages];
              const lastIdx = nextMsgs.length - 1;
              if (lastIdx < 0 || nextMsgs[lastIdx].role !== 'assistant') return t;
              const target = { ...nextMsgs[lastIdx] };
              const tools = [...(target.tools ?? [])];
              const existingIdx = tools.findIndex((x) => x.stepIndex === payload.stepIndex);
              const item = {
                stepIndex: payload.stepIndex ?? tools.length,
                toolName: payload.toolName!,
                state: payload.state ?? 'ACTIVE',
                summary: payload.toolSummary ?? '',
              };
              if (existingIdx >= 0) tools[existingIdx] = item;
              else tools.push(item);
              target.tools = tools;
              nextMsgs[lastIdx] = target;
              return { ...t, messages: nextMsgs, updatedAt: new Date().toISOString() };
            }),
          );
        }
      } else if (payload.event === 'result') {
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        const bufferedDelta = pendingDeltas.get(targetThreadId) || '';
        pendingDeltas.delete(targetThreadId);
        const bufferedConvId = pendingConvIds.get(targetThreadId);
        pendingConvIds.delete(targetThreadId);

        if (targetThreadId === activeThreadIdRef.current) {
          setIsStreaming(false);
        }

        const currentTargetThread = threadsRef.current.find((x) => x.id === targetThreadId);
        const existingLastMsg = currentTargetThread?.messages[currentTargetThread.messages.length - 1];
        const resolvedFinalText = payload.response?.trim()
          ? payload.response
          : (existingLastMsg?.content ?? '') + bufferedDelta;
        const parsedResult = parseMentorContent(resolvedFinalText);

        if (parsedResult.roadmap && activeProjectRef.current) {
          const incomingMap = parsedResult.roadmap;
          setGlobalRoadmap((prevGlobal) => {
            const mergedGlobal = mergeRoadmapNodes(prevGlobal, incomingMap);
            getStudyAPI().projects.updateRoadmap(activeProjectRef.current!.id, mergedGlobal);
            return mergedGlobal;
          });
        }

        // Auto-apply [[ROADMAP_DERIVED|...]] (cascade down) and [[ROADMAP_ACTIVE|...]] (cascade up)
        if (
          (parsedResult.derivedTopicTitles.length > 0 || parsedResult.activeTopicTitles.length > 0) &&
          activeProjectRef.current
        ) {
          const applyAutoStatuses = (list: StudyTopicNode[]): StudyTopicNode[] => {
            let next = list;
            for (const dTitle of parsedResult.derivedTopicTitles) {
              next = setNodeStatusWithHierarchy(next, dTitle, 'derived');
            }
            for (const aTitle of parsedResult.activeTopicTitles) {
              next = setNodeStatusWithHierarchy(next, aTitle, 'in_progress');
            }
            return next;
          };

          setGlobalRoadmap((prevGlobal) => {
            const nextGlobal = applyAutoStatuses(prevGlobal);
            if (nextGlobal !== prevGlobal && activeProjectRef.current) {
              getStudyAPI().projects.updateRoadmap(activeProjectRef.current.id, nextGlobal);
            }
            const latestActive = parsedResult.activeTopicTitles[parsedResult.activeTopicTitles.length - 1];
            if (latestActive) {
              const hit = findTopicPathByIdOrTitle(nextGlobal, latestActive);
              if (hit && targetThreadId === activeThreadIdRef.current) {
                setActiveTopic(hit.node);
              }
            }
            return nextGlobal;
          });

          setThreads((prevThreads) =>
            prevThreads.map((t) => {
              if (!t.roadmap || t.roadmap.length === 0) return t;
              const nextMap = applyAutoStatuses(t.roadmap);
              return nextMap !== t.roadmap ? { ...t, roadmap: nextMap } : t;
            }),
          );
        }

        const generatedCards = parseFlashcardsFromAiResponse(
          resolvedFinalText,
          currentTargetThread?.title || 'Study',
        );
        if (generatedCards.length > 0) {
          setFlashcards((fcPrev) => [...generatedCards, ...fcPrev]);
        }

        const isFailureStatus =
          Boolean(payload.status) && payload.status!.toUpperCase() !== 'SUCCESS';

        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThreadId) return t;
            const nextMsgs = [...t.messages];
            const lastIdx = nextMsgs.length - 1;
            if (lastIdx < 0 || nextMsgs[lastIdx].role !== 'assistant') return t;

            const finalText = payload.response?.trim()
              ? payload.response
              : (nextMsgs[lastIdx].content || '') + bufferedDelta;
            const parsed = parseMentorContent(finalText);
            const nextThreadRoadmap =
              parsed.roadmap && !t.isGlobal
                ? mergeRoadmapNodes(t.roadmap ?? [], parsed.roadmap)
                : t.roadmap;

            nextMsgs[lastIdx] = {
              ...nextMsgs[lastIdx],
              content: finalText,
              streaming: false,
              error: isFailureStatus ? payload.error || payload.status : undefined,
              usage: payload.usage,
            };
            return {
              ...t,
              ...(bufferedConvId ? { conversationId: bufferedConvId } : {}),
              roadmap: nextThreadRoadmap,
              messages: nextMsgs,
              updatedAt: new Date().toISOString(),
            };
          }),
        );

        const autoState = autoSyllabusMapThreadsRef.current.get(targetThreadId);
        if (autoState) {
          if (isFailureStatus || !resolvedFinalText.trim()) {
            autoSyllabusMapThreadsRef.current.delete(targetThreadId);
          } else {
            const msgsForDetect = [
              ...(currentTargetThread?.messages ?? []).slice(0, -1),
              { role: 'assistant', content: resolvedFinalText },
            ];
            const nextCmd = detectAutoSyllabusNextStep(resolvedFinalText, msgsForDetect);
            if (nextCmd && autoState.steps < 15) {
              autoState.steps += 1;
              setPendingAutoSyllabusTurn({ threadId: targetThreadId, text: nextCmd });
            } else {
              autoSyllabusMapThreadsRef.current.delete(targetThreadId);
            }
          }
        }
      } else if (payload.event === 'error') {
        autoSyllabusMapThreadsRef.current.delete(targetThreadId);
        setPendingAutoSyllabusTurn((prev) => (prev?.threadId === targetThreadId ? null : prev));
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        const bufferedDelta = pendingDeltas.get(targetThreadId) || '';
        pendingDeltas.delete(targetThreadId);
        pendingConvIds.delete(targetThreadId);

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
                content: (nextMsgs[lastIdx].content || '') + bufferedDelta,
                streaming: false,
                error: payload.error || 'Background AI stream error',
              };
            }
            return { ...t, messages: nextMsgs };
          }),
        );
      }
    });

    return () => {
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      unsubscribe();
    };
  }, []);

  // Persist complete project session state ONLY after session hydration has completed (prevents wiping on open!)
  useEffect(() => {
    if (!activeProject || hydratedProjectId !== activeProject.id) return;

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
      sessionSaveTimerRef.current = window.setTimeout(() => {
        sessionSaveTimerRef.current = null;
        if (hydratedProjectIdRef.current === activeProject.id) {
          getStudyAPI().projects.saveSession(activeProject.id, payload);
        }
      }, 650);
    } else {
      sessionSaveTimerRef.current = window.setTimeout(() => {
        sessionSaveTimerRef.current = null;
        if (hydratedProjectIdRef.current === activeProject.id) {
          getStudyAPI().projects.saveSession(activeProject.id, payload);
        }
      }, 2500);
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
        if (openingProjectIdRef.current === project.id) return;
    openingProjectIdRef.current = project.id;
    autoSyllabusMapThreadsRef.current.clear();
    setPendingAutoSyllabusTurn(null);
    setHydratedProjectId(null);
    hydratedProjectIdRef.current = null;
    setIsLauncherBusy(true);
    try {
      getStudyAPI().projects.saveAppState({ lastActiveProjectId: project.id }).catch(() => {});
      getStudyAPI().projects
        .logActivity(project.id, 'open_project', { name: project.name, rootPath: project.rootPath })
        .catch(() => {});

      const savedExcluded = project.excludedPaths ?? [];
      const savedLinked = project.linkedPaths ?? [];
      const scannedTree = await getStudyAPI().fs.scanDirectory(project.rootPath, savedLinked);

      let projectDefaultSelected = project.selectedPaths;
      if (projectDefaultSelected.length === 0) {
        const visible = excludeTreeNodes(scannedTree, savedExcluded);
        const all = collectAllFiles(visible);
        projectDefaultSelected = all
          .filter((f) => ['.md', '.pdf', '.txt'].includes(f.ext || ''))
          .slice(0, 25)
          .map((f) => f.relPath);
        await getStudyAPI().projects.update(project.id, { selectedPaths: projectDefaultSelected });
      }

      const savedSession = await getStudyAPI().projects.readSession(project.id);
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
        await getStudyAPI().projects.updateRoadmap(project.id, mergedGlobal);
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
      setMentorMode(initialThread.mentorMode ?? 'guided-auto-standard');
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

      const cachedIdx = await getStudyAPI().indexer.getIndex(project.id);
      if (cachedIdx) {
        setSourceIndex(cachedIdx);
      } else {
        setIsIndexing(true);
        const built = await getStudyAPI().indexer.buildIndex(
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
    const api = getStudyAPI();
    const boot = async () => {
      // Auto-pair if launched via QR URL (#korsa-pair=...)
      if (!isElectronDesktop() && window.location.hash.includes('#korsa-pair=')) {
        const parsed = parseKorsaQrInput(window.location.href);
        if (parsed) {
          for (const candidateUrl of parsed.urls) {
            const cleanUrl = candidateUrl.replace(/\/+$/, '');
            try {
              const res = await fetch(`${cleanUrl}/api/pair/redeem`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  token: parsed.token,
                  code: parsed.code,
                  deviceLabel: navigator.userAgent.includes('Android') ? 'Android Browser/App' : 'Mobile Device',
                }),
              });
              if (res.ok) {
                const data = (await res.json()) as {
                  deviceToken: string;
                  projectId?: string;
                  projects?: StudyProject[];
                  aiConfig?: Parameters<typeof saveMobileAiConfig>[0];
                };
                const conn = {
                  urls: parsed.urls,
                  activeUrl: cleanUrl,
                  deviceToken: data.deviceToken,
                  pairedAt: new Date().toISOString(),
                };
                await saveMobilePairConnection(conn);
                if (data.aiConfig) await saveMobileAiConfig(data.aiConfig);
                const targets = data.projectId
                  ? [data.projectId]
                  : (data.projects ?? []).map((p) => p.id);
                for (const pid of targets) {
                  await syncCourseFromLaptop(conn, pid);
                }
                window.history.replaceState(null, '', window.location.pathname);
                if (targets[0]) {
                  await api.projects.saveAppState({ lastActiveProjectId: targets[0] });
                }
                break;
              }
            } catch {
              // try next URL
            }
          }
        }
      }

      api.agy.listModels().then(setModels).catch(() => {});
      const list = await api.projects.list().catch(() => [] as StudyProject[]);
      setProjects(list);

      // Background 2-way sync on Android if laptop happens to be reachable on Wi-Fi
      if (!isElectronDesktop() && list.length > 0) {
        getMobilePairConnection()
          .then(async (conn) => {
            if (!conn) return;
            for (const u of conn.urls) {
              try {
                const ac = new AbortController();
                const timer = window.setTimeout(() => ac.abort(), 1200);
                const ping = await fetch(`${u}/api/ping`, { signal: ac.signal });
                window.clearTimeout(timer);
                if (ping.ok) {
                  await syncCourseFromLaptop({ ...conn, activeUrl: u }, list[0].id);
                  setProjects(await api.projects.list());
                  break;
                }
              } catch {
                // laptop is offline, continue silently in standalone mode
              }
            }
          })
          .catch(() => {});
      }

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
    };

    void boot();
  }, [openProjectWorkspace]);

  // Track Desktop Window Maximize state, mobile breakpoint & agy CLI status
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const updateViewport = () => setIsMobileViewport(mq.matches);
    updateViewport();
    mq.addEventListener('change', updateViewport);

    if (!isElectronDesktop()) {
      return () => mq.removeEventListener('change', updateViewport);
    }
    const api = getStudyAPI();
    api.windowControls.isMaximized().then(setIsMaximized).catch(() => {});
    const unsubMax = api.windowControls.onMaximizedChange(setIsMaximized);
    api.cliAccount.getStatus(false).then(setCliStatus).catch(() => {});
    return () => {
      mq.removeEventListener('change', updateViewport);
      unsubMax();
    };
  }, []);

  const handleCreateFromDirectory = async (dirPath: string) => {
    setIsLauncherBusy(true);
    try {
      const proj = await getStudyAPI().projects.createOrOpen(dirPath);
      const updatedList = await getStudyAPI().projects.list();
      setProjects(updatedList);
      await openProjectWorkspace(proj);
    } finally {
      setIsLauncherBusy(false);
    }
  };

  const handleCreateFromMobileFiles = async (
    courseName: string,
    items: MobileImportedFileInput[],
    onProgress?: (done: number, total: number, currentFile?: string) => void,
  ) => {
    setIsLauncherBusy(true);
    try {
      const proj = await createMobileCourseFromFiles(courseName, items, onProgress);
      const updatedList = await getStudyAPI().projects.list();
      setProjects(updatedList);
      await openProjectWorkspace(proj);
    } finally {
      setIsLauncherBusy(false);
    }
  };

  const handleAddMobileFiles = async (
    items: MobileImportedFileInput[],
    folderPrefix?: string,
    onProgress?: (done: number, total: number, currentFile?: string) => void,
  ) => {
    if (!activeProject) return;
    const res = await addMobileFilesToCourse(activeProject.id, items, folderPrefix, onProgress);
    setActiveProject(res.project);
    setTree(res.tree);
    setSourceIndex(res.sourceIndex);
    setSelectedPaths(res.project.selectedPaths);
    setProjects(await getStudyAPI().projects.list());
  };

  const handleCreateMobileFolder = async (folderPath: string) => {
    if (!activeProject) return;
    const nextTree = await createMobileEmptyFolder(activeProject.id, folderPath);
    setTree(nextTree);
  };

  const handleDeleteProject = async (projectId: string) => {
        await getStudyAPI().projects.delete(projectId);
    setProjects(await getStudyAPI().projects.list());
  };

  const handleChangeSelectedPaths = async (nextPaths: string[]) => {
    setSelectedPaths(nextPaths);
    patchActiveThread({ selectedPaths: nextPaths });
    logClick('toggle_sources', { threadId: activeThreadIdRef.current, selectedCount: nextPaths.length });
    if (activeProject) {
      await getStudyAPI().projects.update(activeProject.id, { selectedPaths: nextPaths });
    }
  };

  const handleTogglePyqPath = async (node: FileNode) => {
    if (!activeProject) return;
    const isAlreadyPyq = pyqPaths.includes(node.relPath);
    const nextPyq = isAlreadyPyq
      ? pyqPaths.filter((p) => p !== node.relPath)
      : [...pyqPaths, node.relPath];
    setPyqPaths(nextPyq);
    logClick('toggle_pyq', { relPath: node.relPath, enabled: !isAlreadyPyq });
    await getStudyAPI().projects.update(activeProject.id, { pyqPaths: nextPyq });
  };

  const handleReindex = async () => {
    if (!activeProject || isIndexing) return;
    setIsIndexing(true);
    try {
      const rebuilt = await getStudyAPI().indexer.buildIndex(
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
    if (!activeProject) return;
    const res = await getStudyAPI().fs.renameEntry(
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
    await getStudyAPI().projects.update(activeProject.id, { selectedPaths: nextSelected });
    const refreshedTree = await getStudyAPI().fs.scanDirectory(activeProject.rootPath, linkedPaths);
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
    if (!activeProject) return;
    const nextExcluded = Array.from(new Set([...excludedPaths, node.relPath]));
    const nextSelected = remapSelectedPaths(selectedPaths, node.relPath, null, node.isDir);
    setExcludedPaths(nextExcluded);
    setSelectedPaths(nextSelected);
    await getStudyAPI().projects.update(activeProject.id, {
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
    if (!activeProject) return;
    const nextExcluded = excludedPaths.filter((p) => p !== relPath);
    setExcludedPaths(nextExcluded);
    await getStudyAPI().projects.update(activeProject.id, { excludedPaths: nextExcluded });
  };

  const handleRestoreAllExcluded = async () => {
    if (!activeProject) return;
    setExcludedPaths([]);
    await getStudyAPI().projects.update(activeProject.id, { excludedPaths: [] });
  };

  const handleAddExternalPaths = async (absPaths: string[]) => {
    if (!activeProject) return;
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
    const refreshedTree = await getStudyAPI().fs.scanDirectory(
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
    await getStudyAPI().projects.update(activeProject.id, {
      linkedPaths: mergedLinked,
      selectedPaths: nextSelected,
    });

    setIsIndexing(true);
    try {
      const rebuilt = await getStudyAPI().indexer.buildIndex(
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
    if (!activeProject) return;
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
    await getStudyAPI().projects.update(activeProject.id, {
      virtualMoves: nextLayout.virtualMoves,
      virtualOrder: nextLayout.virtualOrder,
    });
  };

  const handleResetVirtualLayout = async () => {
    if (!activeProject) return;
    setVirtualMoves({});
    setVirtualOrder({});
    await getStudyAPI().projects.update(activeProject.id, {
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
    setMentorMode(target.mentorMode ?? 'guided-auto-standard');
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
    if (!activeProject || threadIds.length === 0) return;
    const idSet = new Set(threadIds);
    const deletable = threads.filter((t) => !t.isGlobal && idSet.has(t.id));
    if (deletable.length === 0) return;

    for (const t of deletable) {
      await getStudyAPI().agy.stopSession(getSessionId(activeProject.id, t.id));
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
    if (!activeProject) return;
    const globalTh = threads.find((t) => t.isGlobal);
    if (!globalTh) return;
    await getStudyAPI().agy.stopSession(getSessionId(activeProject.id, globalTh.id));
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

  const applyRoadmapStatusUpdate = useCallback((idOrTitle: string, status: TopicStatus) => {
    setGlobalRoadmap((prevGlobal) => {
      const nextGlobal = setNodeStatusWithHierarchy(prevGlobal, idOrTitle, status);
      if (nextGlobal !== prevGlobal && activeProjectRef.current) {
        getStudyAPI().projects.updateRoadmap(activeProjectRef.current.id, nextGlobal);
      }
      return nextGlobal;
    });
    setThreads((prevThreads) =>
      prevThreads.map((t) => {
        if (!t.roadmap || t.roadmap.length === 0) return t;
        const nextMap = setNodeStatusWithHierarchy(t.roadmap, idOrTitle, status);
        return nextMap !== t.roadmap ? { ...t, roadmap: nextMap } : t;
      }),
    );
  }, []);

  const handleSendMessage = useCallback(
    async (
      userText: string,
      overrideThread?: ChatThread,
      options?: {
        mentorModeOverride?: MentorMode;
        focusNode?: StudyTopicNode;
        syllabusMapper?: boolean;
        autoContinueSyllabus?: boolean;
        exhaustiveStandardAnswer?: boolean;
      },
    ) => {
      if (!activeProject || isStreaming) return;
      const targetThread = overrideThread ?? activeThread;
      if (!targetThread) return;

      if (options?.syllabusMapper) {
        autoSyllabusMapThreadsRef.current.set(targetThread.id, { steps: 0 });
      } else if (!options?.autoContinueSyllabus) {
        autoSyllabusMapThreadsRef.current.delete(targetThread.id);
      }

      const effectiveMentorMode = options?.mentorModeOverride ?? mentorMode;
      const effectiveTopic = options?.focusNode ?? activeTopic;
      const syllabusMapperPhase = options?.syllabusMapper
        ? 'initial'
        : !options?.focusNode
          ? detectSyllabusMapperContinuation(targetThread.messages, userText)
          : undefined;
      const syllabusProgress =
        syllabusMapperPhase === 'next-unit' || syllabusMapperPhase === 'roadmap'
          ? extractSyllabusMappingProgress(targetThread.messages)
          : undefined;
      const activeMapForPrompt =
        overrideThread?.roadmap && overrideThread.roadmap.length > 0
          ? overrideThread.roadmap
          : displayedRoadmap;

      // Auto-mark learning node (+ all ancestors) Active while chatting, or mark current leaf topic Derived when user says "done"
      if (!syllabusMapperPhase) {
        if (effectiveTopic && effectiveTopic.status === 'pending') {
          applyRoadmapStatusUpdate(effectiveTopic.id, 'in_progress');
        }
        if (
          /^\s*(?:done|finished|completed|next(?:\s+topic)?|done with last one)\b/i.test(userText) &&
          effectiveTopic &&
          (!effectiveTopic.children || effectiveTopic.children.length === 0)
        ) {
          applyRoadmapStatusUpdate(effectiveTopic.id, 'derived');
        }
      }

      const isSyntheticId = Boolean(
        targetThread.conversationId && /^(?:oai-|gem-|gemini-)/i.test(targetThread.conversationId),
      );
      const validConvId = !isSyntheticId ? targetThread.conversationId : undefined;

      // When resuming an existing chat whose previous conversationId came from another engine,
      // give the active engine a concise recent recap so context continues cleanly.
      let recapNote = '';
      if (!validConvId && !syllabusMapperPhase && targetThread.messages.length > 0) {
        const recent = targetThread.messages
          .filter((m) => !m.error && m.content.trim())
          .slice(-4)
          .map((m) => `${m.role === 'user' ? 'Student' : 'Mentor'}: ${m.content.replace(/\s+/g, ' ').slice(0, 260)}`)
          .join('\n');
        if (recent) {
          recapNote = `[Recent Context Recap after Engine Switch]\n${recent}\n[End Recap]\n`;
        }
      }

      const focusNote =
        !options?.syllabusMapper && focusedRefs.length > 0
          ? `[Focused Source(s): ${focusedRefs.map((r) => r.relPath).join(', ')}]\n`
          : '';
      const combinedUserText = `${focusNote}${userText}`;

      const isFirstTurn = targetThread.messages.length === 0 || !validConvId;
      const hasRoadmapAlready =
        (targetThread.roadmap && targetThread.roadmap.length > 0) || globalRoadmap.length > 0;
      const compiledPrompt = buildSocraticMentorPrompt({
        projectName: activeProject.name,
        selectedPaths,
        pyqPaths,
        sourceIndex,
        mentorMode: effectiveMentorMode,
        studyMode,
        pyqMarks,
        activeTopic: syllabusMapperPhase ? null : effectiveTopic,
        roadmap: activeMapForPrompt,
        threadTitle: targetThread.title,
        focusedRelPaths: focusedRefs.map((r) => r.relPath),
        hasConversationId: Boolean(validConvId),
        hasRoadmapAlready,
        tokenSaver,
        syllabusMapperPhase,
        syllabusProgress,
        exhaustiveStandardAnswer: options?.exhaustiveStandardAnswer,
        userMessage: `${recapNote}${combinedUserText}`,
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
                    ? options?.syllabusMapper
                      ? 'Syllabus Roadmap'
                      : userText.slice(0, 28)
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

      const res = await getStudyAPI().agy.sendTurn({
        sessionId: getSessionId(activeProject.id, targetThread.id),
        prompt: compiledPrompt,
        projectRoot: activeProject.rootPath,
        extraDirs,
        model: selectedModel || undefined,
        resumeConversationId: validConvId,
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
      displayedRoadmap,
      applyRoadmapStatusUpdate,
      linkedPaths,
      tree,
      selectedModel,
      tokenSaver,
      globalRoadmap,
    ],
  );

  // Auto-advance through all detected syllabus units -> final ROADMAP when triggered via the Roadmap AI button
  useEffect(() => {
    if (!pendingAutoSyllabusTurn || isStreaming) return;
    const target = threads.find((t) => t.id === pendingAutoSyllabusTurn.threadId);
    if (!target) {
      setPendingAutoSyllabusTurn(null);
      return;
    }
    const lastMsg = target.messages[target.messages.length - 1];
    if (lastMsg?.streaming) return;

    const { text } = pendingAutoSyllabusTurn;
    setPendingAutoSyllabusTurn(null);
    void handleSendMessage(text, target, { autoContinueSyllabus: true });
  }, [pendingAutoSyllabusTurn, isStreaming, threads, handleSendMessage]);

  const handleStopStreaming = async () => {
    if (!activeProject || !activeThread) return;
    autoSyllabusMapThreadsRef.current.delete(activeThread.id);
    setPendingAutoSyllabusTurn((prev) => (prev?.threadId === activeThread.id ? null : prev));
    await getStudyAPI().agy.stopSession(getSessionId(activeProject.id, activeThread.id));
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
    if (!activeProject) return;
    logClick('export_revision', { threadCount: threads.length });
    const md = buildRevisionMarkdown(
      activeProject,
      threads,
      globalRoadmap,
      flashcards,
      annotations,
    );
    const safeName = activeProject.name.replace(/[^a-z0-9_-]+/gi, '_');
    await getStudyAPI().fs.saveMarkdownExport(`${safeName}_Revision_Sheet.md`, md);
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
    if (!activeProject || !sourceIndex) return;
    logClick('save_ocr', { relPath, chars: ocrText.length });
    const updatedIndex: SourceIndex = {
      ...sourceIndex,
      files: sourceIndex.files.map((f) => (f.relPath === relPath ? { ...f, ocrText } : f)),
    };
    setSourceIndex(updatedIndex);
    await getStudyAPI().indexer.saveIndex(activeProject.id, updatedIndex);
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

  const formatSubtreeList = (node: StudyTopicNode): string => {
    if (!node.children || node.children.length === 0) return '';
    const allDescendants: string[] = [];
    const walk = (children: StudyTopicNode[]) => {
      for (const c of children) {
        allDescendants.push(c.title);
        if (c.children && c.children.length > 0) walk(c.children);
      }
    };
    walk(node.children);
    const preview = allDescendants.slice(0, 12).join(', ');
    const extra = allDescendants.length > 12 ? `, ... (+${allDescendants.length - 12} more nested items)` : '';
    return ` (covering all ${allDescendants.length} nested sub-sections: ${preview}${extra})`;
  };

  const handleSelectTopic = (node: StudyTopicNode) => {
    logClick('select_topic', { topicId: node.id, title: node.title, level: node.level });
    setActiveTopic(node);
    applyRoadmapStatusUpdate(node.id, 'in_progress');
    const subNote = formatSubtreeList(node);
    const existingThread = threads.find((t) => t.topicId === node.id);
    if (existingThread && existingThread.id !== activeThread?.id) {
      handleSelectThread(existingThread.id);
      return;
    }
    if (isStreaming) return;

    const isInsideCurrentThreadMap =
      Boolean(activeThread) &&
      (activeThread?.topicId === node.id ||
        Boolean(findTopicPathByIdOrTitle(displayedRoadmap, node.id)) ||
        node.level !== 'unit');

    const promptText =
      mentorMode === 'strict-socratic'
        ? `Let's revise the ${node.level} "${node.title}"${subNote} following our Roadmap. Emit [[ROADMAP_ACTIVE|${node.title}]], focus cleanly on this section, and ask one diagnostic intuition question before revealing the standard answer.`
        : `Let's study the ${node.level} "${node.title}"${subNote} strictly following our Roadmap sequence. Emit [[ROADMAP_ACTIVE|${node.title}]], explain cleanly, and include the verified [[STANDARD_ANSWER]] for this section.`;

    // Stay in the current study thread when clicking sub-sections or studying inside the active unit;
    // only spin up a new thread when starting a distinct top-level Unit from Global or another Unit chat.
    if (activeThread && (isInsideCurrentThreadMap || activeThread.messages.length === 0)) {
      void handleSendMessage(promptText, activeThread, { focusNode: node });
      return;
    }

    const th = handleCreateThread(node.title.slice(0, 26), node.id, [node]);
    void handleSendMessage(promptText, th, { focusNode: node });
  };

  const handleRequestStandardAnswer = (node: StudyTopicNode) => {
    logClick('request_standard_answer', { topicId: node.id, title: node.title, level: node.level });
    setActiveTopic(node);
    applyRoadmapStatusUpdate(node.id, 'in_progress');
    setMobileTab('chat');
    if (isStreaming) return;

    const subNote = formatSubtreeList(node);
    const prompt = `Give me the complete, exhaustive verified exam-ready [[STANDARD_ANSWER]] strictly following our Roadmap and grounded in my selected sources for the ${node.level} "${node.title}"${subNote}. Cover EVERY nested topic, subtopic, and sub-subtopic inside it in full detail without skipping or summarizing any section, no matter how long it gets. Emit [[ROADMAP_ACTIVE|${node.title}]], include key definitions, detailed explanations, formulas/derivations/numericals in clean display math, comparisons/algorithms, and relevant [[DIAGRAM|...]] tags.`;

    const existingThread = threads.find((t) => t.topicId === node.id);
    if (existingThread && existingThread.id !== activeThread?.id) {
      handleSelectThread(existingThread.id);
      void handleSendMessage(prompt, existingThread, {
        mentorModeOverride: 'guided-auto-standard',
        focusNode: node,
        exhaustiveStandardAnswer: true,
      });
      return;
    }

    // Keep Standard Answer requests inside the active study chat instead of spawning extra tabs
    if (activeThread) {
      void handleSendMessage(prompt, activeThread, {
        mentorModeOverride: 'guided-auto-standard',
        focusNode: node,
        exhaustiveStandardAnswer: true,
      });
      return;
    }

    const th = handleCreateThread(node.title.slice(0, 26), node.id, [node]);
    void handleSendMessage(prompt, th, {
      mentorModeOverride: 'guided-auto-standard',
      focusNode: node,
      exhaustiveStandardAnswer: true,
    });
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
      if (activeProject) {
        await getStudyAPI().projects.updateRoadmap(activeProject.id, updatedGlobal);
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
        if (activeProject) {
          await getStudyAPI().projects.updateRoadmap(activeProject.id, syncedGlobal);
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
      if (activeProject) {
        await getStudyAPI().projects.updateRoadmap(activeProject.id, nextRoadmap);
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
    if (activeProject) {
      logClick('close_project', { name: activeProject.name });
      await getStudyAPI().projects.saveAppState({ lastActiveProjectId: null });
      for (const t of threads) {
        await getStudyAPI().agy.stopSession(getSessionId(activeProject.id, t.id));
      }
      setProjects(await getStudyAPI().projects.list());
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

    let pendingDx = 0;
    let rafId = 0;
    const applyResize = () => {
      rafId = 0;
      const dx = pendingDx;
      if (side === 'left') {
        setLeftSidebarWidth(Math.min(520, Math.max(210, startW + dx)));
      } else if (side === 'right') {
        setRightRoadmapWidth(Math.min(540, Math.max(230, startW - dx)));
      } else {
        setSplitReaderWidth(Math.min(760, Math.max(300, startW - dx)));
      }
    };

    const onMove = (ev: MouseEvent) => {
      pendingDx = ev.clientX - startX;
      if (!rafId) {
        rafId = window.requestAnimationFrame(applyResize);
      }
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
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
    <div className="relative flex h-[100dvh] flex-row overflow-hidden bg-[#0a0b0e] bg-[radial-gradient(ellipse_at_top,rgba(30,63,216,0.10),transparent_58%)] text-stone-100">
      {!isMobileViewport && <Particles quantity={120} staticity={42} ease={40} size={0.55} />}

      {/* Desktop Left Sidebar spans full height (Taskplus-style) */}
      {!isMobileViewport && activeProject && showLeftSidebar && (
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
            className={`group relative z-30 -mx-1 hidden w-2 shrink-0 cursor-col-resize items-center justify-center transition-colors md:flex ${
              resizingPanel === 'left' ? 'bg-[#4f7cff]/35' : 'bg-transparent hover:bg-[#4f7cff]/20'
            }`}
          >
            <span className="h-8 w-[2px] rounded-full bg-[#4f7cff] opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
        </>
      )}

      {/* Right Column: Top Frameless Breadcrumb Bar + Workspace / Launcher */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="titlebar-drag relative z-20 flex h-[52px] shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-white/[0.07] bg-[#121317] pl-2.5 pr-2 sm:pl-4 sm:pr-3">
          <div className="titlebar-no-drag flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden sm:gap-2">
            {(!activeProject || (!isMobileViewport && !showLeftSidebar)) && (
              <div className="flex shrink-0 items-center gap-2 pr-1">
                <img src="./logo.png" alt="Korsa" className="h-6 w-6 shrink-0 rounded-md" />
                <span className="font-display text-[14px] font-semibold tracking-tight text-white">
                  Korsa
                </span>
              </div>
            )}

            {activeProject && (
              <div className="flex min-w-0 shrink items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={handleBackToProjects}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-transparent px-2 text-xs font-medium text-[#9ca3af] transition-all hover:border-white/[0.1] hover:bg-white/[0.05] hover:text-white active:scale-[0.97] sm:px-2.5"
                  title="Back to Course Workspaces"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">Projects</span>
                </button>
                <span className="hidden shrink-0 text-xs text-stone-600 sm:inline">/</span>
                <div className="flex min-w-[84px] max-w-[155px] shrink items-center gap-1.5 overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 sm:max-w-[200px] lg:max-w-[240px]">
                  <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0" aria-hidden="true">
                    <path
                      d="M3 6.75C3 5.507 4.007 4.5 5.25 4.5H9.172C9.769 4.5 10.341 4.737 10.763 5.159L11.841 6.237C12.263 6.659 12.835 6.896 13.432 6.896H18.75C19.993 6.896 21 7.903 21 9.146V17.25C21 18.493 19.993 19.5 18.75 19.5H5.25C4.007 19.5 3 18.493 3 17.25V6.75Z"
                      fill="#3258d8"
                    />
                    <rect x="3" y="8.2" width="18" height="11.3" rx="2.4" fill="#4f7cff" />
                  </svg>
                  <span
                    className="min-w-0 truncate font-display text-[13px] font-semibold tracking-tight text-white"
                    title={activeProject.name}
                  >
                    {activeProject.name}
                  </span>
                </div>
                <span className="mx-0.5 hidden h-4 w-px shrink-0 bg-white/[0.08] sm:inline-block" />
              </div>
            )}

            <div className="no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto">
              {isElectronDesktop() && (
                <button
                  type="button"
                  onClick={() => {
                    logClick('open_data_dir');
                    getStudyAPI().projects.openDataDir();
                  }}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-[#9ca3af] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white active:scale-[0.97]"
                  title="Open saved study data & click activity logs folder"
                >
                  <Database className="h-3.5 w-3.5 shrink-0 text-[#6094ff]" />
                  <span className={activeProject ? 'hidden 2xl:inline' : 'hidden xl:inline'}>Saved Data</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setQrTargetProject(activeProject);
                  setShowConnectPhone(true);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-[#4f7cff]/50 hover:bg-white/[0.08] hover:text-white active:scale-[0.97]"
                title={isElectronDesktop() ? 'Connect Android Phone via QR' : 'Scan QR / Offline Sync'}
              >
                {isElectronDesktop() ? (
                  <QrCode className="h-3.5 w-3.5 shrink-0 text-[#6094ff]" />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
                )}
                <span className={activeProject ? 'hidden 2xl:inline' : 'hidden md:inline'}>
                  {isElectronDesktop() ? 'Phone QR' : 'Sync'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowAiSettings(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-[#9ca3af] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white active:scale-[0.97]"
                title="AI Engine & API Keys (agy CLI / Gemini API / Groq / Ollama)"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#6094ff]" />
                <span className={activeProject ? 'hidden 2xl:inline' : 'hidden xl:inline'}>AI Keys</span>
              </button>

              {isElectronDesktop() && (
                <button
                  type="button"
                  onClick={() => setShowCliAccount(true)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white active:scale-[0.97]"
                  title="View agy CLI account, switch account, or logout"
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      cliStatus?.signedIn
                        ? 'bg-[#34d399] shadow-[0_0_8px_rgba(52,211,153,0.6)]'
                        : 'bg-[#fbbf24]'
                    }`}
                  />
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-[#8b94a5]" />
                  <span className="hidden max-w-[105px] truncate xl:inline">
                    {cliStatus?.accountLabel || (cliStatus?.signedIn ? 'agy CLI' : 'CLI Sign In')}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="titlebar-no-drag flex shrink-0 items-center gap-1.5 sm:gap-2">
            {activeProject && (
              <>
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
                  <span className="hidden rounded-md border border-white/10 bg-black/30 px-1.5 py-0.5 font-sans text-[10px] text-[#9ca3af] 2xl:inline">
                    Ctrl+K
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    logClick('open_notes');
                    setShowNotes(true);
                  }}
                  className="hidden h-8 items-center gap-1.5 rounded-xl border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] px-2.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all hover:border-white/[0.2] hover:brightness-110 active:scale-[0.97] md:inline-flex"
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

                <span className="mx-0.5 hidden h-4 w-px bg-white/[0.08] md:inline-block" />

                <button
                  type="button"
                  onClick={() =>
                    setShowLeftSidebar((v) => {
                      const next = !v;
                      logClick('toggle_left_sidebar', { open: next });
                      return next;
                    })
                  }
                  className="hidden h-8 w-8 items-center justify-center rounded-xl border border-transparent text-[#9ca3af] transition hover:border-white/[0.1] hover:bg-white/[0.06] hover:text-white md:flex"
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
                  className="hidden h-8 w-8 items-center justify-center rounded-xl border border-transparent text-[#9ca3af] transition hover:border-white/[0.1] hover:bg-white/[0.06] hover:text-white md:flex"
                  title="Toggle Topic Roadmap"
                >
                  {showRightRoadmap ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
                </button>
              </>
            )}

            {isElectronDesktop() && (
              <>
                <span className="mx-0.5 h-4 w-px bg-white/[0.08]" />
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => getStudyAPI().windowControls.minimize()}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[#9ca3af] transition hover:border-white/[0.1] hover:bg-white/[0.06] hover:text-white"
                    title="Minimize"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => getStudyAPI().windowControls.maximize()}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[#9ca3af] transition hover:border-white/[0.1] hover:bg-white/[0.06] hover:text-white"
                    title={isMaximized ? 'Restore Window' : 'Maximize / Fullscreen'}
                  >
                    {isMaximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => getStudyAPI().windowControls.close()}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[#9ca3af] transition hover:border-red-500/30 hover:bg-red-500/20 hover:text-red-300"
                    title="Close Korsa"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Main Content */}
        {!activeProject ? (
          <ProjectLauncher
            projects={projects}
            isLoading={isLauncherBusy}
            onCreateFromDirectory={handleCreateFromDirectory}
            onCreateFromMobileFiles={handleCreateFromMobileFiles}
            onSelectProject={openProjectWorkspace}
            onDeleteProject={handleDeleteProject}
            onOpenCourseQr={(proj) => {
              setQrTargetProject(proj);
              setShowConnectPhone(true);
            }}
            onOpenPhoneSync={() => {
              setQrTargetProject(null);
              setShowConnectPhone(true);
            }}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {isMobileViewport && mobileTab === 'sources' ? (
            <SourceTreeSidebar
              projectId={activeProject.id}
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
              onSelectThread={(tid) => {
                handleSelectThread(tid);
                setMobileTab('chat');
              }}
              onCreateThread={(title) => {
                handleCreateThread(title);
                setMobileTab('chat');
              }}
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
              onAddMobileFiles={handleAddMobileFiles}
              onCreateMobileFolder={handleCreateMobileFolder}
              onVirtualDrop={handleVirtualDrop}
              onResetVirtualLayout={handleResetVirtualLayout}
            />
          ) : isMobileViewport && mobileTab === 'roadmap' ? (
            <TopicRoadmapPanel
              roadmap={displayedRoadmap}
              activeTopicId={activeTopic?.id ?? null}
              isGlobalThread={Boolean(activeThread?.isGlobal)}
              roadmapScope={effectiveScope}
              hasGlobalRoadmap={globalRoadmap.length > 0}
              expandedTopicIds={expandedTopicIds}
              onChangeExpandedTopicIds={(ids) => {
                setExpandedTopicIds(ids);
                logClick('toggle_roadmap_topics', { expandedCount: ids.length });
              }}
              onChangeRoadmapScope={handleChangeRoadmapScope}
              onSyncFromGlobal={handleSyncThreadFromGlobal}
              onSelectTopic={(node) => {
                handleSelectTopic(node);
                setMobileTab('chat');
              }}
              onRequestStandardAnswer={handleRequestStandardAnswer}
              onCycleStatus={handleCycleStatus}
              onUpdateRoadmap={handleUpdateRoadmap}
              onRequestBreakdown={() => {
                setMobileTab('chat');
                handleSendMessage(ROADMAP_AI_REQUEST_TEXT, undefined, { syllabusMapper: true });
              }}
            />
          ) : (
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
            onOpenAiSettings={() => setShowAiSettings(true)}
            onOpenDiagramToken={handleOpenDiagramToken}
            onOpenSourceLink={handleOpenSourceLink}
            onSaveToNotes={handleSaveToNotes}
            onDropSourceRef={handleDropSourceRef}
            onRemoveFocusedRef={(relPath) =>
              setFocusedRefs((prev) => prev.filter((r) => r.relPath !== relPath))
            }
          />
          )}

          {!isMobileViewport && pinnedSplit && readerTarget && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                onMouseDown={(e) => startPanelResize('split', e)}
                onDoubleClick={() => setSplitReaderWidth(460)}
                title="Drag to resize split reader width (double-click to reset)"
                className={`group relative z-30 -mx-1 hidden w-2 shrink-0 cursor-col-resize items-center justify-center transition-colors md:flex ${
                  resizingPanel === 'split' ? 'bg-[#38bdf8]/35' : 'bg-transparent hover:bg-[#38bdf8]/20'
                }`}
              >
                <span className="h-8 w-[2px] rounded-full bg-[#38bdf8] opacity-0 transition-opacity group-hover:opacity-100" />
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

          {!isMobileViewport && showRightRoadmap && !pinnedSplit && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                onMouseDown={(e) => startPanelResize('right', e)}
                onDoubleClick={() => setRightRoadmapWidth(328)}
                title="Drag to resize roadmap panel width (double-click to reset)"
                className={`group relative z-30 -mx-1 hidden w-2 shrink-0 cursor-col-resize items-center justify-center transition-colors md:flex ${
                  resizingPanel === 'right' ? 'bg-[#38bdf8]/35' : 'bg-transparent hover:bg-[#38bdf8]/20'
                }`}
              >
                <span className="h-8 w-[2px] rounded-full bg-[#38bdf8] opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
              <TopicRoadmapPanel
                width={rightRoadmapWidth}
                roadmap={displayedRoadmap}
                activeTopicId={activeTopic?.id ?? null}
                isGlobalThread={Boolean(activeThread?.isGlobal)}
                roadmapScope={effectiveScope}
                hasGlobalRoadmap={globalRoadmap.length > 0}
                expandedTopicIds={expandedTopicIds}
                onChangeExpandedTopicIds={(ids) => {
                  setExpandedTopicIds(ids);
                  logClick('toggle_roadmap_topics', { expandedCount: ids.length });
                }}
                onChangeRoadmapScope={handleChangeRoadmapScope}
                onSyncFromGlobal={handleSyncThreadFromGlobal}
                onSelectTopic={handleSelectTopic}
                onRequestStandardAnswer={handleRequestStandardAnswer}
                onCycleStatus={handleCycleStatus}
                onUpdateRoadmap={handleUpdateRoadmap}
                onRequestBreakdown={() =>
                  handleSendMessage(ROADMAP_AI_REQUEST_TEXT, undefined, { syllabusMapper: true })
                }
              />
            </>
          )}
          </div>
          {isMobileViewport && (
            <nav className="flex h-12 shrink-0 items-center justify-around border-t border-white/[0.08] bg-[#121317] px-1 md:hidden">
              <button
                type="button"
                onClick={() => setMobileTab('chat')}
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium transition ${
                  mobileTab === 'chat' ? 'text-[#7aa8ff]' : 'text-[#71717a]'
                }`}
              >
                <MessageSquare className="h-4 w-4" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('sources')}
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium transition ${
                  mobileTab === 'sources' ? 'text-[#7aa8ff]' : 'text-[#71717a]'
                }`}
              >
                <Folder className="h-4 w-4" />
                <span>Sources</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('roadmap')}
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium transition ${
                  mobileTab === 'roadmap' ? 'text-[#7aa8ff]' : 'text-[#71717a]'
                }`}
              >
                <ListTree className="h-4 w-4" />
                <span>Roadmap</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNotes(true)}
                className="relative flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium text-[#71717a] transition active:text-[#fbbf24]"
              >
                <NotebookPen className="h-4 w-4 text-[#fbbf24]" />
                <span>Notes{notes.length > 0 ? ` (${notes.length})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowFlashcards(true)}
                className="relative flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium text-[#71717a] transition active:text-[#34d399]"
              >
                <Layers className="h-4 w-4 text-[#34d399]" />
                <span>Cards{dueCardCount > 0 ? ` (${dueCardCount})` : ''}</span>
              </button>
            </nav>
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
          onOpenDiagramToken={(token) => {
            if (pinnedSplit) setShowNotes(false);
            handleOpenDiagramToken(token);
          }}
          onOpenSourceLink={(href, label) => {
            if (pinnedSplit) setShowNotes(false);
            handleOpenSourceLink(href, label);
          }}
        />
      )}

      <ConnectPhoneModal
        isOpen={showConnectPhone}
        initialProject={qrTargetProject ?? activeProject}
        allProjects={projects}
        onClose={() => setShowConnectPhone(false)}
        onSyncComplete={(syncedPid) => {
          void (async () => {
            const list = await getStudyAPI().projects.list();
            setProjects(list);
            const target = syncedPid ? list.find((p) => p.id === syncedPid) : list[0];
            if (target && !activeProjectRef.current) {
              await openProjectWorkspace(target);
            } else if (target && activeProjectRef.current?.id === target.id) {
              await openProjectWorkspace(target);
            }
          })();
        }}
      />

      <AiEngineSettingsModal
        isOpen={showAiSettings}
        onClose={() => setShowAiSettings(false)}
        onConfigSaved={(savedCfg) => {
          getStudyAPI().agy.listModels(true).then(setModels).catch(() => {});
          setSelectedModel('');
          if (savedCfg.activeEngine === 'agy') {
            setThreads((prev) =>
              prev.map((t) =>
                t.conversationId && /^(?:oai-|gem-|gemini-)/i.test(t.conversationId)
                  ? { ...t, conversationId: undefined }
                  : t,
              ),
            );
          }
        }}
      />

      <CliAccountModal
        isOpen={showCliAccount}
        status={cliStatus}
        onStatusUpdated={(next) => {
          setCliStatus(next);
          getStudyAPI().agy.listModels(true).then(setModels).catch(() => {});
        }}
        onClose={() => setShowCliAccount(false)}
      />

      <SelectionAskDoubtFloater
        disabled={Boolean(doubtTarget)}
        onAskDoubt={(target) => setDoubtTarget(target)}
      />

      <DoubtChatOverlay
        target={doubtTarget}
        projectId={activeProject?.id}
        projectRoot={activeProject?.rootPath}
        extraDirs={linkedPaths}
        model={selectedModel || undefined}
        onClose={() => setDoubtTarget(null)}
        onSaveToNotes={(content, topicTitle) => {
          handleSaveToNotes(topicTitle || 'Clarified Doubt', content);
        }}
        onOpenAiSettings={() => {
          setDoubtTarget(null);
          setShowAiSettings(true);
        }}
        onContinueInMainChat={
          activeProject
            ? (prompt) => {
                setMobileTab('chat');
                void handleSendMessage(prompt);
              }
            : undefined
        }
      />
    </div>
  );
};

export default App;
