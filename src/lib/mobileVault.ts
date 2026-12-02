import type {
  AiProviderConfig,
  CourseSyncBundle,
  FileNode,
  SourceIndex,
  StudyProject,
} from '@/types/study';
import type { AppGlobalState, ProjectSessionState } from '../../electron/services/projectStore';

const DB_NAME = 'korsa-mobile-vault-v1';
const DB_VERSION = 1;

export interface MobilePairConnection {
  urls: string[];
  activeUrl: string;
  deviceToken: string;
  pairedAt: string;
}

export interface StoredMobileFileRecord {
  key: string; // `${projectId}::${relPath}`
  projectId: string;
  relPath: string;
  absPath?: string;
  name: string;
  ext: string;
  sizeBytes: number;
  buffer: ArrayBuffer;
  cachedText?: string;
  updatedAt: string;
}

interface StoredProjectBundleMeta {
  project: StudyProject;
  tree: FileNode[];
  sourceIndex: SourceIndex | null;
  syncedAt: string;
}

interface StoredSessionRecord {
  projectId: string;
  session: ProjectSessionState;
  dirty: boolean;
  updatedAt: string;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'project.id' });
      }
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains('files')) {
        const fileStore = db.createObjectStore('files', { keyPath: 'key' });
        fileStore.createIndex('projectId', 'projectId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName: string, val: unknown, key?: IDBValidKey): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = key !== undefined ? tx.objectStore(storeName).put(val, key) : tx.objectStore(storeName).put(val);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(storeName: string, key: IDBValidKey): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetByIndex<T>(storeName: string, indexName: string, key: IDBValidKey): Promise<T[]> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const idx = tx.objectStore(storeName).index(indexName);
    const req = idx.getAll(key);
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function ensurePersistentMobileStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore unsupported environments
  }
  return false;
}

export async function getMobilePairConnection(): Promise<MobilePairConnection | null> {
  const res = await idbGet<MobilePairConnection>('meta', 'pairConnection');
  return res ?? null;
}

export async function saveMobilePairConnection(conn: MobilePairConnection): Promise<void> {
  await ensurePersistentMobileStorage();
  await idbPut('meta', conn, 'pairConnection');
}

export async function clearMobilePairConnection(): Promise<void> {
  await idbDelete('meta', 'pairConnection');
}

export async function getMobileAiConfig(): Promise<AiProviderConfig> {
  const res = await idbGet<AiProviderConfig>('meta', 'aiConfig');
  return (
    res ?? {
      activeEngine: 'gemini',
      geminiApiKey: '',
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: 'https://api.groq.com/openai/v1',
      openaiApiKey: '',
      openaiModel: 'llama-3.3-70b-versatile',
      shareKeysWithPhone: true,
    }
  );
}

export async function saveMobileAiConfig(cfg: AiProviderConfig): Promise<void> {
  await idbPut('meta', cfg, 'aiConfig');
}

export async function getMobileAppState(): Promise<AppGlobalState> {
  const res = await idbGet<AppGlobalState>('meta', 'appState');
  return res ?? { lastActiveProjectId: null };
}

export async function saveMobileAppState(state: AppGlobalState): Promise<void> {
  await idbPut('meta', state, 'appState');
}

export async function listMobileProjects(): Promise<StudyProject[]> {
  const all = await idbGetAll<StoredProjectBundleMeta>('projects');
  return all
    .map((x) => x.project)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function getMobileProjectMeta(projectId: string): Promise<StoredProjectBundleMeta | null> {
  const hit = await idbGet<StoredProjectBundleMeta>('projects', projectId);
  return hit ?? null;
}

export async function updateMobileProject(
  projectId: string,
  patch: Partial<StudyProject>,
): Promise<StudyProject | null> {
  const existing = await getMobileProjectMeta(projectId);
  if (!existing) return null;
  const updated: StoredProjectBundleMeta = {
    ...existing,
    project: {
      ...existing.project,
      ...patch,
      updatedAt: new Date().toISOString(),
    },
  };
  await idbPut('projects', updated);
  return updated.project;
}

export async function deleteMobileProject(projectId: string): Promise<void> {
  await idbDelete('projects', projectId);
  await idbDelete('sessions', projectId);
  const files = await idbGetByIndex<StoredMobileFileRecord>('files', 'projectId', projectId);
  for (const f of files) {
    await idbDelete('files', f.key);
  }
}

export async function readMobileSession(projectId: string): Promise<ProjectSessionState> {
  const rec = await idbGet<StoredSessionRecord>('sessions', projectId);
  return rec?.session ?? { threads: [], flashcards: [], annotations: [], notes: [] };
}

export async function readMobileSessionRecord(projectId: string): Promise<StoredSessionRecord | null> {
  return (await idbGet<StoredSessionRecord>('sessions', projectId)) ?? null;
}

export async function saveMobileSession(
  projectId: string,
  session: ProjectSessionState,
  dirty = true,
): Promise<void> {
  await idbPut('sessions', {
    projectId,
    session,
    dirty,
    updatedAt: new Date().toISOString(),
  } satisfies StoredSessionRecord);
}

export async function saveMobileSourceIndex(projectId: string, sourceIndex: SourceIndex): Promise<void> {
  const existing = await getMobileProjectMeta(projectId);
  if (!existing) return;
  await idbPut('projects', { ...existing, sourceIndex });
}

export async function saveMobileFile(rec: StoredMobileFileRecord): Promise<void> {
  await idbPut('files', rec);
}

export async function listMobileCourseFiles(projectId: string): Promise<StoredMobileFileRecord[]> {
  return idbGetByIndex<StoredMobileFileRecord>('files', 'projectId', projectId);
}

export async function readMobileFileByPath(
  pathOrRel: string,
  projectIdHint?: string,
): Promise<StoredMobileFileRecord | null> {
  const norm = pathOrRel.replace(/\\/g, '/').toLowerCase();
  if (projectIdHint) {
    const direct = await idbGet<StoredMobileFileRecord>(
      'files',
      `${projectIdHint}::${pathOrRel.replace(/\\/g, '/')}`,
    );
    if (direct) return direct;
  }

  const all = projectIdHint
    ? await listMobileCourseFiles(projectIdHint)
    : await idbGetAll<StoredMobileFileRecord>('files');

  for (const f of all) {
    if (f.relPath.replace(/\\/g, '/').toLowerCase() === norm) return f;
    if (f.absPath && f.absPath.replace(/\\/g, '/').toLowerCase() === norm) return f;
  }
  return null;
}

export async function getMobileSyncStats(
  projectId: string,
): Promise<{ fileCount: number; totalBytes: number; dirty: boolean }> {
  const [files, sessRec] = await Promise.all([
    listMobileCourseFiles(projectId),
    readMobileSessionRecord(projectId),
  ]);
  const totalBytes = files.reduce((sum, f) => sum + (f.sizeBytes || f.buffer?.byteLength || 0), 0);
  return {
    fileCount: files.length,
    totalBytes,
    dirty: Boolean(sessRec?.dirty),
  };
}

export interface CourseSyncProgress {
  phase: 'merging' | 'metadata' | 'downloading' | 'done';
  completed: number;
  total: number;
  currentFile?: string;
}

function collectAbsMap(nodes: FileNode[], out = new Map<string, string>()): Map<string, string> {
  for (const n of nodes) {
    if (!n.isDir) {
      out.set(n.relPath.replace(/\\/g, '/'), n.absPath);
    } else if (n.children) {
      collectAbsMap(n.children, out);
    }
  }
  return out;
}

/**
 * Push any pending mobile edits back to laptop first, then download the complete
 * Course Workspace bundle AND every PDF/slide/image/note into on-phone offline storage.
 */
export async function syncCourseFromLaptop(
  conn: MobilePairConnection,
  projectId: string,
  onProgress?: (p: CourseSyncProgress) => void,
): Promise<CourseSyncBundle> {
  const headers = {
    Authorization: `Bearer ${conn.deviceToken}`,
    'Content-Type': 'application/json',
  };

  // 1. Push pending offline edits from phone to desktop before pulling
  const localSess = await readMobileSessionRecord(projectId);
  const localMeta = await getMobileProjectMeta(projectId);
  if (localSess?.dirty) {
    onProgress?.({ phase: 'merging', completed: 0, total: 1 });
    await fetch(`${conn.activeUrl}/api/sync/merge/${encodeURIComponent(projectId)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        threads: localSess.session.threads,
        notes: localSess.session.notes,
        flashcards: localSess.session.flashcards,
        annotations: localSess.session.annotations,
        roadmap: localMeta?.project.roadmap,
      }),
    }).catch(() => {});
  }

  // 2. Fetch full course bundle
  onProgress?.({ phase: 'metadata', completed: 0, total: 1 });
  const res = await fetch(`${conn.activeUrl}/api/sync/course/${encodeURIComponent(projectId)}`, {
    headers: { Authorization: `Bearer ${conn.deviceToken}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to sync course (${res.status})`);
  }
  const bundle = (await res.json()) as CourseSyncBundle;

  await idbPut('projects', {
    project: bundle.project,
    tree: bundle.tree,
    sourceIndex: bundle.sourceIndex,
    syncedAt: bundle.syncedAt,
  } satisfies StoredProjectBundleMeta);

  await saveMobileSession(projectId, bundle.session, false);

  // 3. Download ALL PDFs & files so course works 100% offline with laptop turned off
  const existingFiles = new Map(
    (await listMobileCourseFiles(projectId)).map((f) => [f.relPath.replace(/\\/g, '/'), f]),
  );
  const absMap = collectAbsMap(bundle.tree);
  const total = bundle.files.length;
  let completed = 0;

  const TEXT_EXTS = new Set(['.md', '.txt', '.py', '.java', '.c', '.cpp', '.ts', '.tsx', '.js', '.json']);
  const queue = [...bundle.files];

  const worker = async () => {
    while (queue.length > 0) {
      const entry = queue.shift();
      if (!entry) break;
      const normRel = entry.relPath.replace(/\\/g, '/');
      const cached = existingFiles.get(normRel);
      if (cached && cached.sizeBytes === entry.sizeBytes && cached.buffer.byteLength > 0) {
        completed++;
        onProgress?.({ phase: 'downloading', completed, total, currentFile: entry.name });
        continue;
      }

      try {
        const fileRes = await fetch(
          `${conn.activeUrl}/api/sync/file/${encodeURIComponent(projectId)}?relPath=${encodeURIComponent(normRel)}`,
          { headers: { Authorization: `Bearer ${conn.deviceToken}` } },
        );
        if (fileRes.ok) {
          const buffer = await fileRes.arrayBuffer();
          let cachedText: string | undefined;
          if (TEXT_EXTS.has(entry.ext.toLowerCase()) && buffer.byteLength < 2 * 1024 * 1024) {
            cachedText = new TextDecoder('utf-8').decode(buffer);
          }
          await saveMobileFile({
            key: `${projectId}::${normRel}`,
            projectId,
            relPath: normRel,
            absPath: absMap.get(normRel),
            name: entry.name,
            ext: entry.ext,
            sizeBytes: buffer.byteLength,
            buffer,
            cachedText,
            updatedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Continue syncing remaining files
      }
      completed++;
      onProgress?.({ phase: 'downloading', completed, total, currentFile: entry.name });
    }
  };

  await Promise.all([worker(), worker(), worker()]);
  onProgress?.({ phase: 'done', completed: total, total });
  return bundle;
}
