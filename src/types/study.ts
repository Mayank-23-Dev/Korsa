export type MentorMode = 'strict-socratic' | 'guided-auto-standard';

export type StudyActivityMode = 'socratic' | 'pyq-grader' | 'viva';

export type ExamMarkTier = '2' | '5' | '10';

export type TopicStatus = 'pending' | 'in_progress' | 'derived' | 'mastered';

export interface FileNode {
  id: string;
  name: string;
  relPath: string;
  absPath: string;
  isDir: boolean;
  ext?: string;
  sizeBytes?: number;
  children?: FileNode[];
}

export interface HeadingRef {
  title: string;
  level: number;
  page?: number;
  line?: number;
}

export interface DiagramRef {
  id: string;
  file: string;
  page?: number;
  line?: number;
  figLabel: string;
  caption: string;
  bbox?: [number, number, number, number] | null;
  kind: 'pdf-figure' | 'pdf-visual' | 'md-diagram' | 'md-image' | 'md-mermaid' | 'pptx-slide' | 'image-file';
}

export interface IndexedFileMeta {
  relPath: string;
  name: string;
  ext: string;
  sizeBytes: number;
  pageCount: number;
  headings: HeadingRef[];
  diagramCount: number;
  pageSummaries: { page: number; snippet: string }[];
  ocrText?: string;
  error?: string;
}

export interface SourceIndex {
  rootPath: string;
  totalFiles: number;
  totalDiagrams: number;
  files: IndexedFileMeta[];
  diagrams: DiagramRef[];
  indexedAt?: string;
}

export interface StudyTopicNode {
  id: string;
  title: string;
  level: 'unit' | 'topic' | 'subtopic' | 'subsubtopic';
  status: TopicStatus;
  sourceHint?: string;
  children: StudyTopicNode[];
}

export interface StudyProject {
  id: string;
  name: string;
  rootPath: string;
  createdAt: string;
  updatedAt: string;
  selectedPaths: string[];
  excludedPaths?: string[];
  linkedPaths?: string[];
  pyqPaths?: string[];
  virtualMoves?: Record<string, string>;
  virtualOrder?: Record<string, string[]>;
  roadmap: StudyTopicNode[];
  lastConversationId?: string;
  totalFiles?: number;
  totalDiagrams?: number;
}

export interface ChatToolActivity {
  stepIndex: number;
  toolName: string;
  state: 'ACTIVE' | 'DONE';
  summary: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  streaming?: boolean;
  tools?: ChatToolActivity[];
  error?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
}

export interface ChatThread {
  id: string;
  title: string;
  isGlobal?: boolean;
  topicId?: string;
  selectedPaths?: string[];
  mentorMode?: MentorMode;
  studyMode?: StudyActivityMode;
  pyqMarks?: ExamMarkTier;
  selectedModel?: string;
  roadmapScope?: 'thread' | 'global';
  tokenSaver?: boolean;
  conversationId?: string;
  messages: ChatMessage[];
  roadmap?: StudyTopicNode[];
  updatedAt: string;
}

export interface ProjectUiState {
  showLeftSidebar?: boolean;
  showRightRoadmap?: boolean;
  leftSidebarWidth?: number;
  rightRoadmapWidth?: number;
  splitReaderWidth?: number;
  expandedSourceFolders?: string[];
  expandedTopicIds?: string[];
  dismissedSuggestions?: string[];
  lastReaderTarget?: ReaderTarget | null;
  pinnedSplit?: boolean;
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  topicTitle: string;
  sourceRef?: string;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  dueAt: string;
  createdAt: string;
}

export interface ReaderAnnotation {
  id: string;
  relPath: string;
  page: number;
  title: string;
  note: string;
  createdAt: string;
}

export interface StudyNoteItem {
  id: string;
  title: string;
  content: string;
  topicTitle?: string;
  sourceThreadTitle?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgyModelInfo {
  slug: string;
  name: string;
}

export interface AgyStreamPayload {
  sessionId: string;
  event: 'init' | 'step_update' | 'result' | 'stderr' | 'exit' | 'error';
  conversationId?: string;
  stepType?: string;
  state?: 'ACTIVE' | 'DONE';
  stepIndex?: number;
  textDelta?: string;
  toolName?: string;
  toolSummary?: string;
  response?: string;
  status?: string;
  error?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
}

export interface ReaderTarget {
  absPath: string;
  relPath: string;
  name: string;
  ext: string;
  page?: number;
  line?: number;
  figLabel?: string;
  caption?: string;
  bbox?: [number, number, number, number] | null;
}

export interface SpeechEventPayload {
  type: 'ready' | 'status' | 'interim' | 'final' | 'level' | 'error' | 'stopped';
  text?: string;
  recognizer?: string;
  level?: number;
  error?: string;
}
