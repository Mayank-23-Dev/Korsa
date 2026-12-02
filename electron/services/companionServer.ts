import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { AgyStreamPayload, CourseSyncBundle, FileNode, SyncFileEntry } from '../../src/types/study';
import type { AiConfigStore } from './aiConfigStore';
import type { AiRouter } from './aiRouter';
import type { PairManager } from './pairManager';
import type { ProjectStore } from './projectStore';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
};

function flattenSyncFiles(nodes: FileNode[]): SyncFileEntry[] {
  const out: SyncFileEntry[] = [];
  const walk = (arr: FileNode[]) => {
    for (const n of arr) {
      if (n.isDir) {
        if (n.children) walk(n.children);
      } else {
        out.push({
          relPath: n.relPath,
          name: n.name,
          ext: n.ext || path.extname(n.name).toLowerCase(),
          sizeBytes: n.sizeBytes ?? 0,
        });
      }
    }
  };
  walk(nodes);
  return out;
}

function findNodeByRelPath(nodes: FileNode[], relPath: string): FileNode | null {
  const norm = relPath.replace(/\\/g, '/');
  for (const n of nodes) {
    if (!n.isDir && n.relPath.replace(/\\/g, '/') === norm) return n;
    if (n.isDir && n.children) {
      const hit = findNodeByRelPath(n.children, norm);
      if (hit) return hit;
    }
  }
  return null;
}

async function readJsonBody(req: http.IncomingMessage, maxBytes = 25 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export class CompanionServer {
  private server: http.Server | null = null;
  private boundPort = 4789;
  private sseClients = new Map<string, Set<http.ServerResponse>>();

  constructor(
    private readonly projectStore: ProjectStore,
    private readonly pairManager: PairManager,
    private readonly aiConfigStore: AiConfigStore,
    private readonly aiRouter: AiRouter,
    private readonly distDir: string,
  ) {}

  getPort(): number {
    return this.boundPort;
  }

  isRunning(): boolean {
    return this.server !== null;
  }

  emitStreamEvent(payload: AgyStreamPayload): void {
    const clients = this.sseClients.get(payload.sessionId);
    if (!clients || clients.size === 0) return;
    const frame = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) {
      try {
        res.write(frame);
      } catch {
        clients.delete(res);
      }
    }
  }

  async start(preferredPort = 4789): Promise<number> {
    if (this.server) return this.boundPort;

    const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${this.boundPort}`);
      const pathname = reqUrl.pathname;

      const sendJson = (status: number, data: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      };

      try {
        // Public health ping
        if (pathname === '/api/ping' && req.method === 'GET') {
          sendJson(200, {
            ok: true,
            app: 'Korsa',
            version: '1.0.0',
            projectsCount: this.projectStore.listProjects().length,
          });
          return;
        }

        // Single-use QR token / 6-digit code redemption (Zero login!)
        if (pathname === '/api/pair/redeem' && req.method === 'POST') {
          const body = (await readJsonBody(req)) as {
            token?: string;
            code?: string;
            deviceLabel?: string;
          };
          const redeemed = this.pairManager.redeemPairingSecret(body);
          if (!redeemed) {
            sendJson(401, { error: 'Pairing QR or code has expired or was already used.' });
            return;
          }
          const aiCfg = this.aiConfigStore.readConfig();
          sendJson(200, {
            ok: true,
            device: redeemed.device,
            deviceToken: redeemed.deviceToken,
            projectId: redeemed.projectId,
            projectName: redeemed.projectName,
            projects: this.projectStore.listProjects(),
            aiConfig: aiCfg.shareKeysWithPhone
              ? aiCfg
              : {
                  ...aiCfg,
                  geminiApiKey: '',
                  openaiApiKey: '',
                },
          });
          return;
        }

        // All remaining /api routes require a valid paired device bearer token
        if (pathname.startsWith('/api/')) {
          const authHeader = req.headers.authorization || '';
          const token = authHeader.startsWith('Bearer ')
            ? authHeader.slice(7).trim()
            : reqUrl.searchParams.get('token') || '';
          const device = this.pairManager.verifyBearerToken(token);
          if (!device) {
            sendJson(401, { error: 'Unauthorized device. Re-scan QR code from Korsa desktop.' });
            return;
          }

          if (pathname === '/api/projects' && req.method === 'GET') {
            sendJson(200, { projects: this.projectStore.listProjects() });
            return;
          }

          // Full offline bundle metadata for a specific Course Workspace
          const syncCourseMatch = pathname.match(/^\/api\/sync\/course\/([^/]+)$/);
          if (syncCourseMatch && req.method === 'GET') {
            const projectId = decodeURIComponent(syncCourseMatch[1]);
            const project = this.projectStore.listProjects().find((p) => p.id === projectId);
            if (!project) {
              sendJson(404, { error: 'Course workspace not found' });
              return;
            }
            const tree = this.projectStore.scanDirectoryTree(project.rootPath, project.linkedPaths ?? []);
            const sess = this.projectStore.readSession(projectId);
            const sourceIndex = this.projectStore.readIndex(projectId);
            const files = flattenSyncFiles(tree);

            const bundle: CourseSyncBundle = {
              project,
              tree,
              session: {
                threads: sess.threads ?? [],
                activeThreadId: sess.activeThreadId,
                flashcards: sess.flashcards ?? [],
                annotations: sess.annotations ?? [],
                notes: sess.notes ?? [],
              },
              sourceIndex,
              files,
              syncedAt: new Date().toISOString(),
            };
            sendJson(200, bundle);
            return;
          }

          // Download any PDF / image / markdown file inside a project safely
          const fileMatch = pathname.match(/^\/api\/sync\/file\/([^/]+)$/);
          if (fileMatch && req.method === 'GET') {
            const projectId = decodeURIComponent(fileMatch[1]);
            const relPath = reqUrl.searchParams.get('relPath') || '';
            const project = this.projectStore.listProjects().find((p) => p.id === projectId);
            if (!project) {
              sendJson(404, { error: 'Course workspace not found' });
              return;
            }
            const tree = this.projectStore.scanDirectoryTree(project.rootPath, project.linkedPaths ?? []);
            const node = findNodeByRelPath(tree, relPath);
            if (!node || !fs.existsSync(node.absPath)) {
              sendJson(404, { error: 'File not found' });
              return;
            }
            const ext = path.extname(node.absPath).toLowerCase();
            const stat = fs.statSync(node.absPath);
            res.writeHead(200, {
              'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
              'Content-Length': stat.size,
            });
            fs.createReadStream(node.absPath).pipe(res);
            return;
          }

          // Merge phone's offline edits back into desktop ProjectStore
          const mergeMatch = pathname.match(/^\/api\/sync\/merge\/([^/]+)$/);
          if (mergeMatch && req.method === 'POST') {
            const projectId = decodeURIComponent(mergeMatch[1]);
            const body = (await readJsonBody(req)) as Record<string, unknown>;
            const merged = this.projectStore.mergeSessionDelta(projectId, body);
            const updatedProject = this.projectStore.listProjects().find((p) => p.id === projectId);
            sendJson(200, { ok: true, session: merged, project: updatedProject });
            return;
          }

          // Live AI endpoints when connected on LAN to PC
          if (pathname === '/api/ai/models' && req.method === 'GET') {
            sendJson(200, { models: await this.aiRouter.listModels(false) });
            return;
          }

          if (pathname === '/api/ai/config' && req.method === 'GET') {
            const aiCfg = this.aiConfigStore.readConfig();
            sendJson(
              200,
              aiCfg.shareKeysWithPhone ? aiCfg : { ...aiCfg, geminiApiKey: '', openaiApiKey: '' },
            );
            return;
          }

          const sseMatch = pathname.match(/^\/api\/ai\/stream\/([^/]+)$/);
          if (sseMatch && req.method === 'GET') {
            const sessionId = decodeURIComponent(sseMatch[1]);
            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              Connection: 'keep-alive',
            });
            res.write(`: connected ${sessionId}\n\n`);
            const set = this.sseClients.get(sessionId) ?? new Set<http.ServerResponse>();
            set.add(res);
            this.sseClients.set(sessionId, set);
            req.on('close', () => {
              set.delete(res);
              if (set.size === 0) this.sseClients.delete(sessionId);
            });
            return;
          }

          if (pathname === '/api/ai/sendTurn' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as {
              sessionId: string;
              prompt: string;
              projectId: string;
              model?: string;
              resumeConversationId?: string;
            };
            const project = this.projectStore.listProjects().find((p) => p.id === body.projectId);
            if (!project) {
              sendJson(404, { error: 'Project not found on desktop' });
              return;
            }
            const result = await this.aiRouter.sendTurn(
              {
                sessionId: body.sessionId,
                prompt: body.prompt,
                projectRoot: project.rootPath,
                extraDirs: project.linkedPaths,
                model: body.model,
                resumeConversationId: body.resumeConversationId,
              },
              (payload) => this.emitStreamEvent(payload),
            );
            sendJson(200, result);
            return;
          }

          if (pathname === '/api/ai/stopSession' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as { sessionId: string };
            this.aiRouter.stopSession(body.sessionId);
            sendJson(200, { ok: true });
            return;
          }

          sendJson(404, { error: 'Unknown API endpoint' });
          return;
        }

        // Static UI fallback (allows browser / PWA preview from desktop build)
        if (fs.existsSync(this.distDir)) {
          const safePath = pathname === '/' ? '/index.html' : pathname;
          const candidate = path.resolve(this.distDir, `.${safePath}`);
          if (candidate.startsWith(path.resolve(this.distDir)) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            const ext = path.extname(candidate).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
            fs.createReadStream(candidate).pipe(res);
            return;
          }
          const indexHtml = path.join(this.distDir, 'index.html');
          if (fs.existsSync(indexHtml)) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            fs.createReadStream(indexHtml).pipe(res);
            return;
          }
        }

        sendJson(404, { error: 'Not found' });
      } catch (err) {
        sendJson(500, { error: err instanceof Error ? err.message : String(err) });
      }
    };

    this.server = http.createServer((req, res) => {
      void handler(req, res);
    });

    await new Promise<void>((resolve) => {
      const s = this.server!;
      s.once('error', () => {
        s.listen(0, '0.0.0.0', () => resolve());
      });
      s.listen(preferredPort, '0.0.0.0', () => resolve());
    });

    const addr = this.server.address() as AddressInfo | null;
    this.boundPort = addr?.port ?? preferredPort;
    return this.boundPort;
  }

  stop(): void {
    if (!this.server) return;
    try {
      this.server.close();
    } catch {
      // ignore
    }
    this.server = null;
  }
}
