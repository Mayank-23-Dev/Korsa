import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  FileNode,
  SourceIndex,
  StudyProject,
  StudyTopicNode,
  ChatMessage,
  ChatThread,
  FlashcardItem,
  ProjectUiState,
  ReaderAnnotation,
  StudyNoteItem,
} from '../../src/types/study';

const IGNORE_DIRS = new Set([
  '__pycache__',
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '.study-studio',
  'dist',
  'dist-electron',
  'release',
]);

export interface ProjectSessionState {
  threads?: ChatThread[];
  activeThreadId?: string;
  flashcards?: FlashcardItem[];
  annotations?: ReaderAnnotation[];
  notes?: StudyNoteItem[];
  uiState?: ProjectUiState;
  // Legacy fields kept optional for backward-compatible migration
  messages?: ChatMessage[];
  conversationId?: string;
  activeTopicId?: string;
}

export interface AppGlobalState {
  lastActiveProjectId: string | null;
  updatedAt?: string;
}

export class ProjectStore {
  private readonly dataDir: string;
  private readonly projectsPath: string;
  private readonly appStatePath: string;
  private readonly indexesDir: string;
  private readonly sessionsDir: string;
  private saveQueues = new Map<string, Promise<void>>();

  constructor(userDataPath: string) {
    this.dataDir = path.join(userDataPath, 'socratic-study-data');
    this.projectsPath = path.join(this.dataDir, 'projects.json');
    this.appStatePath = path.join(this.dataDir, 'app-state.json');
    this.indexesDir = path.join(this.dataDir, 'indexes');
    this.sessionsDir = path.join(this.dataDir, 'sessions');
    fs.mkdirSync(this.indexesDir, { recursive: true });
    fs.mkdirSync(this.sessionsDir, { recursive: true });
  }

  getDataDir(): string {
    return this.dataDir;
  }

  readAppState(): AppGlobalState {
    if (!fs.existsSync(this.appStatePath)) return { lastActiveProjectId: null };
    try {
      return JSON.parse(fs.readFileSync(this.appStatePath, 'utf-8')) as AppGlobalState;
    } catch {
      return { lastActiveProjectId: null };
    }
  }

  saveAppState(state: AppGlobalState): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(
      this.appStatePath,
      JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2),
      'utf-8',
    );
  }

  appendActivityLog(projectId: string, action: string, detail?: Record<string, unknown>): void {
    const logPath = path.join(this.sessionsDir, `${projectId}-activity.jsonl`);
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      action,
      ...(detail ?? {}),
    });
    fs.appendFileSync(logPath, `${entry}\n`, 'utf-8');
  }

  appendActivityLogAsync(projectId: string, action: string, detail?: Record<string, unknown>): void {
    const logPath = path.join(this.sessionsDir, `${projectId}-activity.jsonl`);
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      action,
      ...(detail ?? {}),
    });
    fs.promises.appendFile(logPath, `${entry}\n`, 'utf-8').catch(() => {});
  }

  listProjects(): StudyProject[] {
    if (!fs.existsSync(this.projectsPath)) return [];
    try {
      const raw = fs.readFileSync(this.projectsPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveProjects(projects: StudyProject[]): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.projectsPath, JSON.stringify(projects, null, 2), 'utf-8');
  }

  createOrOpenProject(dirPath: string, customName?: string): StudyProject {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Directory does not exist: ${resolved}`);
    }

    const projects = this.listProjects();
    const existing = projects.find(
      (p) => path.resolve(p.rootPath).toLowerCase() === resolved.toLowerCase(),
    );
    if (existing) {
      existing.updatedAt = new Date().toISOString();
      this.saveProjects(projects);
      return existing;
    }

    const now = new Date().toISOString();
    const project: StudyProject = {
      id: crypto.randomUUID(),
      name: customName?.trim() || path.basename(resolved) || resolved,
      rootPath: resolved,
      createdAt: now,
      updatedAt: now,
      selectedPaths: [],
      excludedPaths: [],
      linkedPaths: [],
      pyqPaths: [],
      virtualMoves: {},
      virtualOrder: {},
      roadmap: [],
    };
    projects.unshift(project);
    this.saveProjects(projects);
    return project;
  }

  updateProject(
    projectId: string,
    patch: Partial<
      Pick<
        StudyProject,
        | 'name'
        | 'selectedPaths'
        | 'excludedPaths'
        | 'linkedPaths'
        | 'pyqPaths'
        | 'virtualMoves'
        | 'virtualOrder'
        | 'roadmap'
        | 'lastConversationId'
        | 'totalFiles'
        | 'totalDiagrams'
      >
    >,
  ): StudyProject | null {
    const projects = this.listProjects();
    const idx = projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return null;
    projects[idx] = {
      ...projects[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.saveProjects(projects);
    return projects[idx];
  }

  updateRoadmap(projectId: string, roadmap: StudyTopicNode[]): StudyProject | null {
    return this.updateProject(projectId, { roadmap });
  }

  deleteProject(projectId: string): void {
    const projects = this.listProjects().filter((p) => p.id !== projectId);
    this.saveProjects(projects);
    const idxFile = path.join(this.indexesDir, `${projectId}.json`);
    const sessFile = path.join(this.sessionsDir, `${projectId}.json`);
    if (fs.existsSync(idxFile)) fs.unlinkSync(idxFile);
    if (fs.existsSync(sessFile)) fs.unlinkSync(sessFile);
  }

  getIndexFilePath(projectId: string): string {
    return path.join(this.indexesDir, `${projectId}.json`);
  }

  readIndex(projectId: string): SourceIndex | null {
    const idxFile = this.getIndexFilePath(projectId);
    if (!fs.existsSync(idxFile)) return null;
    try {
      return JSON.parse(fs.readFileSync(idxFile, 'utf-8')) as SourceIndex;
    } catch {
      return null;
    }
  }

  remapIndexPaths(
    projectId: string,
    oldRelPath: string,
    newRelPath: string | null,
    isDir: boolean,
  ): SourceIndex | null {
    const idx = this.readIndex(projectId);
    if (!idx) return null;

    const normOld = oldRelPath.replace(/\\/g, '/');
    const prefixOld = `${normOld}/`;
    const matches = (p: string) =>
      isDir ? p === normOld || p.startsWith(prefixOld) : p === normOld;

    if (newRelPath === null) {
      idx.files = idx.files.filter((f) => !matches(f.relPath));
      idx.diagrams = idx.diagrams.filter((d) => !matches(d.file));
    } else {
      const normNew = newRelPath.replace(/\\/g, '/');
      const replacePath = (p: string) =>
        isDir
          ? p === normOld
            ? normNew
            : p.startsWith(prefixOld)
              ? `${normNew}/${p.slice(prefixOld.length)}`
              : p
          : p === normOld
            ? normNew
            : p;

      idx.files = idx.files.map((f) => {
        if (!matches(f.relPath)) return f;
        const nextRel = replacePath(f.relPath);
        return {
          ...f,
          relPath: nextRel,
          name: nextRel.split('/').pop() || f.name,
        };
      });
      idx.diagrams = idx.diagrams.map((d) => {
        if (!matches(d.file)) return d;
        const nextFile = replacePath(d.file);
        const hashIdx = d.id.indexOf('#');
        const nextId = hashIdx >= 0 ? `${nextFile}${d.id.slice(hashIdx)}` : nextFile;
        return { ...d, file: nextFile, id: nextId };
      });
    }

    idx.totalFiles = idx.files.length;
    idx.totalDiagrams = idx.diagrams.length;
    fs.writeFileSync(this.getIndexFilePath(projectId), JSON.stringify(idx), 'utf-8');
    this.updateProject(projectId, {
      totalFiles: idx.totalFiles,
      totalDiagrams: idx.totalDiagrams,
    });
    return idx;
  }

  readSession(projectId: string): ProjectSessionState {
    const sessFile = path.join(this.sessionsDir, `${projectId}.json`);
    const backupFile = path.join(this.sessionsDir, `${projectId}.backup.json`);

    const parseFile = (filePath: string): ProjectSessionState | null => {
      if (!fs.existsSync(filePath)) return null;
      try {
        return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as ProjectSessionState;
      } catch {
        return null;
      }
    };

    const hasRealContent = (s: ProjectSessionState | null): boolean =>
      Boolean(
        s &&
          ((s.threads && s.threads.length > 1) ||
            s.threads?.some((t) => (t.messages?.length ?? 0) > 0) ||
            (s.messages?.length ?? 0) > 0),
      );

    let parsed = parseFile(sessFile);
    if (!hasRealContent(parsed)) {
      const backupParsed = parseFile(backupFile);
      if (hasRealContent(backupParsed)) {
        parsed = backupParsed;
      }
    }

    if (!parsed) return { threads: [], flashcards: [], annotations: [] };

    // Migrate legacy single-thread sessions cleanly
    if ((!parsed.threads || parsed.threads.length === 0) && parsed.messages && parsed.messages.length > 0) {
      const defaultThread: ChatThread = {
        id: 'default-thread',
        title: 'General Study',
        topicId: parsed.activeTopicId,
        conversationId: parsed.conversationId,
        messages: parsed.messages.map((m) => (m.streaming ? { ...m, streaming: false } : m)),
        updatedAt: new Date().toISOString(),
      };
      return {
        ...parsed,
        threads: [defaultThread],
        activeThreadId: defaultThread.id,
        flashcards: parsed.flashcards ?? [],
        annotations: parsed.annotations ?? [],
      };
    }

    const sanitizedThreads = (parsed.threads ?? []).map((t) => ({
      ...t,
      messages: (t.messages ?? []).map((m) => (m.streaming ? { ...m, streaming: false } : m)),
    }));

    return {
      threads: sanitizedThreads,
      activeThreadId: parsed.activeThreadId,
      flashcards: parsed.flashcards ?? [],
      annotations: parsed.annotations ?? [],
      notes: parsed.notes ?? [],
      uiState: parsed.uiState ?? {},
    };
  }

  saveIndex(projectId: string, idx: SourceIndex): void {
    fs.writeFileSync(this.getIndexFilePath(projectId), JSON.stringify(idx), 'utf-8');
  }

  getScratchpadDir(): string {
    const dir = path.join(this.dataDir, 'scratchpad');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  saveSession(projectId: string, state: ProjectSessionState): void {
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    const sessFile = path.join(this.sessionsDir, `${projectId}.json`);
    const tmpFile = path.join(this.sessionsDir, `${projectId}.tmp.json`);
    const payload = JSON.stringify(state);
    fs.writeFileSync(tmpFile, payload, 'utf-8');
    fs.renameSync(tmpFile, sessFile);

    const hasChatContent =
      (state.threads?.length ?? 0) > 1 ||
      Boolean(state.threads?.some((t) => (t.messages?.length ?? 0) > 0));
    if (hasChatContent) {
      const backupFile = path.join(this.sessionsDir, `${projectId}.backup.json`);
      fs.writeFileSync(backupFile, payload, 'utf-8');
    }
  }

  saveSessionAsync(projectId: string, state: ProjectSessionState): Promise<void> {
    const prev = this.saveQueues.get(projectId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        await fs.promises.mkdir(this.sessionsDir, { recursive: true });
        const sessFile = path.join(this.sessionsDir, `${projectId}.json`);
        const tmpFile = path.join(this.sessionsDir, `${projectId}.tmp.json`);
        const payload = JSON.stringify(state);
        await fs.promises.writeFile(tmpFile, payload, 'utf-8');
        await fs.promises.rename(tmpFile, sessFile);

        const hasChatContent =
          (state.threads?.length ?? 0) > 1 ||
          Boolean(state.threads?.some((t) => (t.messages?.length ?? 0) > 0));
        if (hasChatContent) {
          const backupFile = path.join(this.sessionsDir, `${projectId}.backup.json`);
          await fs.promises.writeFile(backupFile, payload, 'utf-8');
        }
      });
    this.saveQueues.set(projectId, next);
    return next;
  }

  async flushPendingSaves(): Promise<void> {
    await Promise.allSettled(Array.from(this.saveQueues.values()));
  }

  /**
   * Non-destructively merge offline mobile changes (threads, messages, notes,
   * flashcards, annotations, and roadmap status updates) into desktop storage.
   */
  mergeSessionDelta(
    projectId: string,
    incoming: {
      threads?: ChatThread[];
      flashcards?: FlashcardItem[];
      annotations?: ReaderAnnotation[];
      notes?: StudyNoteItem[];
      roadmap?: StudyTopicNode[];
    },
  ): ProjectSessionState {
    const existing = this.readSession(projectId);

    // 1. Merge threads by ID; within each thread merge messages by ID ordered by timestamp
    const threadMap = new Map<string, ChatThread>();
    for (const t of existing.threads ?? []) {
      threadMap.set(t.id, t);
    }
    for (const incT of incoming.threads ?? []) {
      const curT = threadMap.get(incT.id);
      if (!curT) {
        threadMap.set(incT.id, {
          ...incT,
          messages: (incT.messages ?? []).map((m) => (m.streaming ? { ...m, streaming: false } : m)),
        });
        continue;
      }
      const msgMap = new Map<string, ChatMessage>();
      for (const m of curT.messages ?? []) msgMap.set(m.id, m);
      for (const m of incT.messages ?? []) {
        const cleanMsg = m.streaming ? { ...m, streaming: false } : m;
        const prevM = msgMap.get(cleanMsg.id);
        if (!prevM || cleanMsg.content.length >= prevM.content.length) {
          msgMap.set(cleanMsg.id, cleanMsg);
        }
      }
      const mergedMsgs = Array.from(msgMap.values()).sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
      const latestUpdate =
        new Date(incT.updatedAt).getTime() > new Date(curT.updatedAt).getTime() ? incT : curT;
      threadMap.set(incT.id, {
        ...curT,
        ...latestUpdate,
        title: latestUpdate.title || curT.title,
        messages: mergedMsgs,
        updatedAt: latestUpdate.updatedAt || curT.updatedAt,
      });
    }

    // 2. Merge Study Notes by ID using latest updatedAt
    const noteMap = new Map<string, StudyNoteItem>();
    for (const n of existing.notes ?? []) noteMap.set(n.id, n);
    for (const incN of incoming.notes ?? []) {
      const curN = noteMap.get(incN.id);
      if (!curN || new Date(incN.updatedAt).getTime() >= new Date(curN.updatedAt).getTime()) {
        noteMap.set(incN.id, incN);
      }
    }

    // 3. Merge Flashcards by ID (prefer newer repetitions / creation)
    const cardMap = new Map<string, FlashcardItem>();
    for (const c of existing.flashcards ?? []) cardMap.set(c.id, c);
    for (const incC of incoming.flashcards ?? []) {
      const curC = cardMap.get(incC.id);
      if (!curC || (incC.repetitions ?? 0) >= (curC.repetitions ?? 0)) {
        cardMap.set(incC.id, incC);
      }
    }

    // 4. Merge Bookmarks / Annotations by ID
    const annMap = new Map<string, ReaderAnnotation>();
    for (const a of existing.annotations ?? []) annMap.set(a.id, a);
    for (const incA of incoming.annotations ?? []) {
      if (!annMap.has(incA.id)) annMap.set(incA.id, incA);
    }

    const mergedSession: ProjectSessionState = {
      ...existing,
      threads: Array.from(threadMap.values()),
      notes: Array.from(noteMap.values()).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      ),
      flashcards: Array.from(cardMap.values()),
      annotations: Array.from(annMap.values()),
    };

    this.saveSession(projectId, mergedSession);

    if (incoming.roadmap && incoming.roadmap.length > 0) {
      const proj = this.listProjects().find((p) => p.id === projectId);
      if (proj) {
        const mergeNodes = (base: StudyTopicNode[], ext: StudyTopicNode[]): StudyTopicNode[] => {
          const rank: Record<string, number> = { pending: 0, in_progress: 1, derived: 2, mastered: 3 };
          const map = new Map<string, StudyTopicNode>(base.map((n) => [n.id, n]));
          for (const node of ext) {
            const cur = map.get(node.id);
            if (!cur) {
              map.set(node.id, node);
            } else {
              const bestStatus = (rank[node.status] ?? 0) >= (rank[cur.status] ?? 0) ? node.status : cur.status;
              map.set(node.id, {
                ...cur,
                status: bestStatus,
                children: mergeNodes(cur.children, node.children),
              });
            }
          }
          return Array.from(map.values());
        };
        this.updateRoadmap(projectId, mergeNodes(proj.roadmap ?? [], incoming.roadmap));
      }
    }

    return mergedSession;
  }

  scanDirectoryTree(rootPath: string, linkedPaths: string[] = []): FileNode[] {
    const resolvedRoot = path.resolve(rootPath);
    if (!fs.existsSync(resolvedRoot)) return [];

    const walk = (baseRoot: string, dirPath: string, relPrefix = ''): FileNode[] => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return [];
      }

      const dirs: FileNode[] = [];
      const files: FileNode[] = [];

      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const absPath = path.join(dirPath, entry.name);
        const subRel = path.relative(baseRoot, absPath).replace(/\\/g, '/');
        const relPath = relPrefix ? `${relPrefix}/${subRel}` : subRel;

        if (entry.isDirectory()) {
          if (IGNORE_DIRS.has(entry.name)) continue;
          const children = walk(baseRoot, absPath, relPrefix);
          dirs.push({
            id: relPath,
            name: entry.name,
            relPath,
            absPath,
            isDir: true,
            children,
          });
        } else if (entry.isFile()) {
          let sizeBytes = 0;
          try {
            sizeBytes = fs.statSync(absPath).size;
          } catch {
            sizeBytes = 0;
          }
          files.push({
            id: relPath,
            name: entry.name,
            relPath,
            absPath,
            isDir: false,
            ext: path.extname(entry.name).toLowerCase(),
            sizeBytes,
          });
        }
      }

      dirs.sort((a, b) => a.name.localeCompare(b.name));
      files.sort((a, b) => a.name.localeCompare(b.name));
      return [...dirs, ...files];
    };

    const mainNodes = walk(resolvedRoot, resolvedRoot);
    const linkedNodes: FileNode[] = [];

    for (const rawExtra of linkedPaths) {
      const absExtra = path.resolve(rawExtra);
      if (!fs.existsSync(absExtra)) continue;
      // Skip if already inside project root
      const relCheck = path.relative(resolvedRoot, absExtra);
      if (relCheck && !relCheck.startsWith('..') && !path.isAbsolute(relCheck)) continue;
      if (absExtra.toLowerCase() === resolvedRoot.toLowerCase()) continue;

      const baseName = path.basename(absExtra);
      const relPrefix = `@linked/${baseName}`;
      try {
        const stat = fs.statSync(absExtra);
        if (stat.isDirectory()) {
          linkedNodes.push({
            id: relPrefix,
            name: baseName,
            relPath: relPrefix,
            absPath: absExtra,
            isDir: true,
            children: walk(absExtra, absExtra, relPrefix),
          });
        } else if (stat.isFile()) {
          linkedNodes.push({
            id: relPrefix,
            name: baseName,
            relPath: relPrefix,
            absPath: absExtra,
            isDir: false,
            ext: path.extname(baseName).toLowerCase(),
            sizeBytes: stat.size,
          });
        }
      } catch {
        // Ignore unreadable linked path
      }
    }

    return [...mainNodes, ...linkedNodes];
  }
}
