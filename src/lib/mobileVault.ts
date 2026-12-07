import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  AiProviderConfig,
  CourseSyncBundle,
  FileNode,
  HeadingRef,
  IndexedFileMeta,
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

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openVaultDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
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
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
  });
  return cachedDbPromise;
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

/**
 * Streams through IndexedDB with a cursor and returns only text-cached files
 * (skipping PDF/image ArrayBuffers so chat turns don't pull 100+ MB into RAM).
 */
export async function listMobileCourseTextFiles(
  projectId: string,
): Promise<Array<{ relPath: string; name: string; ext: string; cachedText: string }>> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const idx = tx.objectStore('files').index('projectId');
    const req = idx.openCursor(projectId);
    const results: Array<{ relPath: string; name: string; ext: string; cachedText: string }> = [];
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(results);
        return;
      }
      const val = cursor.value as StoredMobileFileRecord | undefined;
      if (val?.cachedText) {
        results.push({
          relPath: val.relPath,
          name: val.name,
          ext: val.ext,
          cachedText: val.cachedText,
        });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

async function listMobileCourseFileSizes(projectId: string): Promise<Map<string, number>> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const idx = tx.objectStore('files').index('projectId');
    const req = idx.openCursor(projectId);
    const sizes = new Map<string, number>();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(sizes);
        return;
      }
      const val = cursor.value as StoredMobileFileRecord | undefined;
      if (val && (val.buffer?.byteLength ?? 0) > 0) {
        sizes.set(val.relPath.replace(/\\/g, '/'), val.sizeBytes);
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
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
  const existingSizes = await listMobileCourseFileSizes(projectId);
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
      const cachedSize = existingSizes.get(normRel);
      if (cachedSize !== undefined && cachedSize === entry.sizeBytes) {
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

export interface MobileImportedFileInput {
  relPath: string;
  file: File;
}

const MOBILE_TEXT_EXTS = new Set([
  '.md',
  '.txt',
  '.py',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.json',
  '.csv',
  '.html',
  '.css',
  '.yaml',
  '.yml',
]);

function getExtLower(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}

function cleanRelativePath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

interface NativePickedFileEntry {
  relPath: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  filePath: string;
}

interface DirectoryPickerPluginInterface {
  pickDirectory(): Promise<{
    batchId: string;
    folderName: string;
    files: NativePickedFileEntry[];
  }>;
  cleanupBatch(opts: { batchId: string }): Promise<void>;
}

const NativeDirectoryPicker = registerPlugin<DirectoryPickerPluginInterface>('DirectoryPicker');

/**
 * Returns true synchronously if either Capacitor Android native SAF folder picker
 * or browser File System Access `showDirectoryPicker` is available.
 */
export function hasNativeDirectoryPicker(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('DirectoryPicker')) {
    return true;
  }
  const win = window as unknown as { showDirectoryPicker?: unknown };
  return typeof win.showDirectoryPicker === 'function';
}

/**
 * Uses the native Android SAF folder picker (ACTION_OPEN_DOCUMENT_TREE) when running
 * inside Capacitor, or the File System Access API (`window.showDirectoryPicker`) in supported browsers,
 * to recursively read an entire device folder while preserving nested folder paths.
 */
export async function pickMobileDirectoryFiles(): Promise<{
  folderName: string;
  files: MobileImportedFileInput[];
} | null> {
  if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('DirectoryPicker')) {
    let picked: { batchId: string; folderName: string; files: NativePickedFileEntry[] };
    try {
      picked = await NativeDirectoryPicker.pickDirectory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/aborted|cancel/i.test(msg)) {
        throw new DOMException('Folder selection cancelled', 'AbortError');
      }
      throw err;
    }

    try {
      const collected: MobileImportedFileInput[] = [];
      for (const entry of picked.files ?? []) {
        const fileUrl = Capacitor.convertFileSrc(entry.filePath);
        const resp = await fetch(fileUrl);
        if (!resp.ok) continue;
        const blob = await resp.blob();
        const file = new File([blob], entry.name, {
          type: entry.mimeType || blob.type || 'application/octet-stream',
        });
        collected.push({ relPath: entry.relPath, file });
      }
      return { folderName: picked.folderName || 'Mobile Course', files: collected };
    } finally {
      if (picked.batchId) {
        NativeDirectoryPicker.cleanupBatch({ batchId: picked.batchId }).catch(() => {});
      }
    }
  }

  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error('UNSUPPORTED_DIR_PICKER');
  }

  const rootHandle = await win.showDirectoryPicker({ mode: 'read' });
  const collected: MobileImportedFileInput[] = [];

  const walkDir = async (dirHandle: FileSystemDirectoryHandle, prefix: string) => {
    const entriesFn = (dirHandle as unknown as {
      values?: () => AsyncIterable<FileSystemHandle>;
    }).values;
    if (!entriesFn) return;
    for await (const handle of entriesFn.call(dirHandle)) {
      if (handle.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'file') {
        const fileHandle = handle as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        collected.push({ relPath: rel, file });
      } else if (handle.kind === 'directory') {
        await walkDir(handle as FileSystemDirectoryHandle, rel);
      }
    }
  };

  await walkDir(rootHandle, '');
  return { folderName: rootHandle.name || 'Mobile Course', files: collected };
}

/**
 * Normalizes a FileList (from `<input type="file" webkitdirectory>` or `<input type="file" multiple>`)
 * into clean relative paths and detects the shared root folder name if present.
 */
export function normalizeWebkitFileList(
  fileList: FileList | File[],
  stripSharedRoot: boolean,
): { folderName: string; files: MobileImportedFileInput[] } {
  const arr = Array.from(fileList).filter((f) => !f.name.startsWith('.'));
  if (arr.length === 0) return { folderName: 'Mobile Course', files: [] };

  const relParts = arr.map((f) => {
    const raw = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    return cleanRelativePath(raw);
  });

  const firstSegs = relParts.map((p) => (p.includes('/') ? p.split('/')[0] : ''));
  const hasSharedRoot =
    firstSegs[0] !== '' && firstSegs.every((seg) => seg === firstSegs[0]);
  const detectedFolder = hasSharedRoot ? firstSegs[0] : 'Mobile Course';

  const items: MobileImportedFileInput[] = arr.map((file, idx) => {
    let rel = relParts[idx] || cleanRelativePath(file.name);
    if (stripSharedRoot && hasSharedRoot && rel.startsWith(`${detectedFolder}/`)) {
      rel = rel.slice(detectedFolder.length + 1);
    }
    return { relPath: rel || file.name, file };
  });

  return { folderName: detectedFolder, files: items };
}

function sortFileNodes(nodes: FileNode[]): FileNode[] {
  return [...nodes]
    .sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    })
    .map((n) => (n.isDir && n.children ? { ...n, children: sortFileNodes(n.children) } : n));
}

export function mergeEntriesIntoTree(
  existingTree: FileNode[],
  entries: Array<{ relPath: string; sizeBytes?: number; isDirOnly?: boolean }>,
): FileNode[] {
  const cloneTree = (list: FileNode[]): FileNode[] =>
    list.map((n) => ({
      ...n,
      children: n.children ? cloneTree(n.children) : undefined,
    }));

  const root = cloneTree(existingTree);

  for (const entry of entries) {
    const cleaned = cleanRelativePath(entry.relPath);
    if (!cleaned) continue;
    const parts = cleaned.split('/');
    let level = root;
    let curRel = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      curRel = curRel ? `${curRel}/${part}` : part;
      const isLast = i === parts.length - 1;
      const isDir = !isLast || Boolean(entry.isDirOnly);

      let node = level.find((n) => n.relPath === curRel);
      if (!node) {
        node = isDir
          ? {
              id: `mob-dir-${curRel}`,
              name: part,
              relPath: curRel,
              absPath: curRel,
              isDir: true,
              children: [],
            }
          : {
              id: `mob-file-${curRel}`,
              name: part,
              relPath: curRel,
              absPath: curRel,
              isDir: false,
              ext: getExtLower(part),
              sizeBytes: entry.sizeBytes ?? 0,
            };
        level.push(node);
      } else if (!isDir && entry.sizeBytes !== undefined) {
        node.sizeBytes = entry.sizeBytes;
      }

      if (isDir) {
        if (!node.children) node.children = [];
        level = node.children;
      }
    }
  }

  return sortFileNodes(root);
}

async function indexMobileImportedFile(
  relPath: string,
  name: string,
  ext: string,
  buffer: ArrayBuffer,
): Promise<{ indexedMeta: IndexedFileMeta; cachedText?: string }> {
  const lowerExt = ext.toLowerCase();

  if (lowerExt === '.pdf') {
    try {
      const [pdfjsLib, workerMod] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      if (!pdfjsLib.GlobalWorkerOptions.workerSrc && workerMod?.default) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      }
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) }).promise;
      const pageCount = doc.numPages || 1;
      const headings: HeadingRef[] = [];
      const pageSummaries: { page: number; snippet: string }[] = [];
      const maxPages = Math.min(pageCount, 120);

      for (let p = 1; p <= maxPages; p++) {
        try {
          const page = await doc.getPage(p);
          const textContent = await page.getTextContent();
          const line = textContent.items
            .map((item) => ('str' in item ? String(item.str) : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (line) {
            pageSummaries.push({ page: p, snippet: line.slice(0, 520) });
            if (headings.length < 40) {
              const firstSentence = line.slice(0, 90).trim();
              if (/^(?:unit|module|chapter|\d+\.)/i.test(firstSentence)) {
                headings.push({ title: firstSentence, level: 1, page: p });
              }
            }
          }
        } catch {
          // skip unreadable page
        }
      }

      if (headings.length === 0) {
        headings.push({ title: name.replace(/\.pdf$/i, ''), level: 1, page: 1 });
      }
      await doc.destroy();

      return {
        indexedMeta: {
          relPath,
          name,
          ext: lowerExt,
          sizeBytes: buffer.byteLength,
          pageCount,
          headings,
          diagramCount: 0,
          pageSummaries,
        },
      };
    } catch {
      return {
        indexedMeta: {
          relPath,
          name,
          ext: lowerExt,
          sizeBytes: buffer.byteLength,
          pageCount: 1,
          headings: [{ title: name, level: 1, page: 1 }],
          diagramCount: 0,
          pageSummaries: [],
        },
      };
    }
  }

  if (MOBILE_TEXT_EXTS.has(lowerExt) && buffer.byteLength < 3 * 1024 * 1024) {
    const text = new TextDecoder('utf-8').decode(buffer);
    const lines = text.split(/\r?\n/);
    const headings: HeadingRef[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const m = lines[idx].match(/^(#{1,3})\s+(.+)$/);
      if (m) {
        headings.push({ title: m[2].trim(), level: m[1].length, line: idx + 1 });
      }
    }
    if (headings.length === 0) {
      headings.push({ title: name, level: 1, line: 1 });
    }
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 520);
    return {
      cachedText: text,
      indexedMeta: {
        relPath,
        name,
        ext: lowerExt,
        sizeBytes: buffer.byteLength,
        pageCount: 1,
        headings: headings.slice(0, 40),
        diagramCount: 0,
        pageSummaries: snippet ? [{ page: 1, snippet }] : [],
      },
    };
  }

  return {
    indexedMeta: {
      relPath,
      name,
      ext: lowerExt,
      sizeBytes: buffer.byteLength,
      pageCount: 1,
      headings: [],
      diagramCount: 0,
      pageSummaries: [],
    },
  };
}

/**
 * Creates a brand-new offline Course Workspace on mobile from imported device folders/files.
 */
export async function createMobileCourseFromFiles(
  courseName: string,
  items: MobileImportedFileInput[],
  onProgress?: (done: number, total: number, currentFile?: string) => void,
): Promise<StudyProject> {
  await ensurePersistentMobileStorage();
  const projectId = `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanTitle = courseName.trim() || 'Mobile Course';
  const now = new Date().toISOString();

  const indexedFiles: IndexedFileMeta[] = [];
  const treeEntries: Array<{ relPath: string; sizeBytes: number }> = [];
  const defaultSelected: string[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const normRel = cleanRelativePath(item.relPath) || item.file.name;
    const name = normRel.split('/').pop() || item.file.name;
    const ext = getExtLower(name);
    onProgress?.(i, items.length, name);

    const buffer = await item.file.arrayBuffer();
    const { indexedMeta, cachedText } = await indexMobileImportedFile(normRel, name, ext, buffer);

    await saveMobileFile({
      key: `${projectId}::${normRel}`,
      projectId,
      relPath: normRel,
      absPath: normRel,
      name,
      ext,
      sizeBytes: buffer.byteLength,
      buffer,
      cachedText,
      updatedAt: now,
    });

    indexedFiles.push(indexedMeta);
    treeEntries.push({ relPath: normRel, sizeBytes: buffer.byteLength });
    if (['.md', '.pdf', '.txt'].includes(ext) && defaultSelected.length < 25) {
      defaultSelected.push(normRel);
    }
  }

  onProgress?.(items.length, items.length);

  const tree = mergeEntriesIntoTree([], treeEntries);
  const sourceIndex: SourceIndex = {
    rootPath: `mobile://${cleanTitle}`,
    totalFiles: indexedFiles.length,
    totalDiagrams: 0,
    files: indexedFiles,
    diagrams: [],
    indexedAt: now,
  };

  const project: StudyProject = {
    id: projectId,
    name: cleanTitle,
    rootPath: `mobile://${cleanTitle}`,
    createdAt: now,
    updatedAt: now,
    selectedPaths: defaultSelected,
    excludedPaths: [],
    linkedPaths: [],
    pyqPaths: [],
    roadmap: [],
    totalFiles: indexedFiles.length,
    totalDiagrams: 0,
  };

  await idbPut('projects', {
    project,
    tree,
    sourceIndex,
    syncedAt: now,
  } satisfies StoredProjectBundleMeta);

  await saveMobileSession(
    projectId,
    { threads: [], flashcards: [], annotations: [], notes: [] },
    false,
  );

  return project;
}

/**
 * Adds a folder or multiple files from mobile storage into an existing Course Workspace.
 */
export async function addMobileFilesToCourse(
  projectId: string,
  items: MobileImportedFileInput[],
  folderPrefix?: string,
  onProgress?: (done: number, total: number, currentFile?: string) => void,
): Promise<{
  project: StudyProject;
  tree: FileNode[];
  sourceIndex: SourceIndex;
  addedRelPaths: string[];
}> {
  const existing = await getMobileProjectMeta(projectId);
  if (!existing) throw new Error('Course workspace not found on device.');

  const now = new Date().toISOString();
  const cleanPrefix = folderPrefix ? cleanRelativePath(folderPrefix) : '';
  const treeEntries: Array<{ relPath: string; sizeBytes: number }> = [];
  const addedRelPaths: string[] = [];
  const nextIndexFiles = [...(existing.sourceIndex?.files ?? [])];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const baseRel = cleanRelativePath(item.relPath) || item.file.name;
    const normRel = cleanPrefix ? `${cleanPrefix}/${baseRel}` : baseRel;
    const name = normRel.split('/').pop() || item.file.name;
    const ext = getExtLower(name);
    onProgress?.(i, items.length, name);

    const buffer = await item.file.arrayBuffer();
    const { indexedMeta, cachedText } = await indexMobileImportedFile(normRel, name, ext, buffer);

    await saveMobileFile({
      key: `${projectId}::${normRel}`,
      projectId,
      relPath: normRel,
      absPath: normRel,
      name,
      ext,
      sizeBytes: buffer.byteLength,
      buffer,
      cachedText,
      updatedAt: now,
    });

    treeEntries.push({ relPath: normRel, sizeBytes: buffer.byteLength });
    addedRelPaths.push(normRel);
    const existingIdx = nextIndexFiles.findIndex(
      (f) => f.relPath.toLowerCase() === normRel.toLowerCase(),
    );
    if (existingIdx >= 0) nextIndexFiles[existingIdx] = indexedMeta;
    else nextIndexFiles.push(indexedMeta);
  }

  onProgress?.(items.length, items.length);

  const nextTree = mergeEntriesIntoTree(existing.tree, treeEntries);
  const nextSourceIndex: SourceIndex = {
    rootPath: existing.project.rootPath,
    totalFiles: nextIndexFiles.length,
    totalDiagrams: existing.sourceIndex?.totalDiagrams ?? 0,
    files: nextIndexFiles,
    diagrams: existing.sourceIndex?.diagrams ?? [],
    indexedAt: now,
  };

  const nextSelected = Array.from(new Set([...existing.project.selectedPaths, ...addedRelPaths]));
  const nextProject: StudyProject = {
    ...existing.project,
    selectedPaths: nextSelected,
    totalFiles: nextIndexFiles.length,
    updatedAt: now,
  };

  await idbPut('projects', {
    project: nextProject,
    tree: nextTree,
    sourceIndex: nextSourceIndex,
    syncedAt: now,
  } satisfies StoredProjectBundleMeta);

  return {
    project: nextProject,
    tree: nextTree,
    sourceIndex: nextSourceIndex,
    addedRelPaths,
  };
}

/**
 * Creates an empty folder inside a mobile Course Workspace tree.
 */
export async function createMobileEmptyFolder(
  projectId: string,
  folderPath: string,
): Promise<FileNode[]> {
  const existing = await getMobileProjectMeta(projectId);
  if (!existing) throw new Error('Course workspace not found on device.');
  const cleaned = cleanRelativePath(folderPath);
  if (!cleaned) return existing.tree;

  const nextTree = mergeEntriesIntoTree(existing.tree, [{ relPath: cleaned, isDirOnly: true }]);
  await idbPut('projects', {
    ...existing,
    tree: nextTree,
    project: {
      ...existing.project,
      updatedAt: new Date().toISOString(),
    },
  } satisfies StoredProjectBundleMeta);

  return nextTree;
}
