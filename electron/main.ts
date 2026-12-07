import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AgyManager } from './services/agyManager';
import { AiConfigStore } from './services/aiConfigStore';
import { AiRouter } from './services/aiRouter';
import { CompanionServer } from './services/companionServer';
import { PairManager } from './services/pairManager';
import {
  generateEngagingMentorScript,
  mergeVoiceCatalog,
  synthesizeMultiModelSpeech,
} from './services/neuralTtsService';
import { ProjectStore, type ProjectSessionState } from './services/projectStore';
import { renameEntryOnDisk } from './services/fileOps';
import { testAiConnection } from '../src/lib/aiStreamClient';
import type {
  AiProviderConfig,
  CliAccountStatus,
  SourceIndex,
  StudyProject,
  StudyTopicNode,
  TtsEngagingScriptResult,
  TtsSpeakResult,
  TtsVoiceInfo,
} from '../src/types/study';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;
let store: ProjectStore;
const agyManager = new AgyManager();
let aiConfigStore: AiConfigStore;
let pairManager: PairManager;
let aiRouter: AiRouter;
let companionServer: CompanionServer;
let companionEnabled = true;
let speechProc: ChildProcess | null = null;
let speechReady = false;

function stopSpeechProcess(forceQuit = false): void {
  const proc = speechProc;
  if (!proc) return;
  if (!forceQuit) {
    try {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.write(`${JSON.stringify({ cmd: 'flush' })}\n`);
      }
    } catch {
      // ignore
    }
    return;
  }

  speechProc = null;
  speechReady = false;
  try {
    if (proc.stdin && !proc.stdin.destroyed) {
      proc.stdin.write(`${JSON.stringify({ cmd: 'quit' })}\n`);
      proc.stdin.end();
    }
  } catch {
    // ignore pipe close errors
  }
  setTimeout(() => {
    try {
      if (!proc.killed) proc.kill();
    } catch {
      // already exited
    }
  }, 400);
}

function resolveDictateScript(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'python', 'win_speech.ps1');
  }
  return path.resolve(__dirname, '../python/win_speech.ps1');
}

function resolvePythonScript(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'python', 'index_sources.py');
  }
  return path.resolve(__dirname, '../python/index_sources.py');
}

function resolveOcrScript(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'python', 'win_ocr.ps1');
  }
  return path.resolve(__dirname, '../python/win_ocr.ps1');
}

function resolveAppIcon(): string | undefined {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, 'build', 'icon.ico'),
        path.join(process.resourcesPath, 'build', 'icon.png'),
      ]
    : [
        path.resolve(__dirname, '../build/icon.ico'),
        path.resolve(__dirname, '../build/icon.png'),
      ];
  return candidates.find((p) => fs.existsSync(p));
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 720,
    minHeight: 540,
    icon: resolveAppIcon(),
    backgroundColor: '#0a0b0e',
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const emitMaxState = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('win:maximizedChanged', mainWindow.isMaximized());
    }
  };
  mainWindow.on('maximize', emitMaxState);
  mainWindow.on('unmaximize', emitMaxState);

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Never spawn Chromium PDF popup windows from clicked links; allow external https/http only
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc(): void {
  ipcMain.handle('dialog:pickDirectory', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          properties: ['openDirectory'],
          title: 'Select Course / Notes Directory',
        })
      : await dialog.showOpenDialog({
          properties: ['openDirectory'],
          title: 'Select Course / Notes Directory',
        });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('dialog:pickImages', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      title: 'Upload Study Photos / Handwritten Notes',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (result.canceled) return [];
    return result.filePaths;
  });

  ipcMain.handle('projects:list', () => store.listProjects());

  ipcMain.handle('projects:createOrOpen', (_evt, dirPath: string, name?: string) =>
    store.createOrOpenProject(dirPath, name),
  );

  ipcMain.handle('projects:update', (_evt, projectId: string, patch: Partial<StudyProject>) =>
    store.updateProject(projectId, patch),
  );

  ipcMain.handle('projects:updateRoadmap', (_evt, projectId: string, roadmap: StudyTopicNode[]) =>
    store.updateRoadmap(projectId, roadmap),
  );

  ipcMain.handle('projects:delete', (_evt, projectId: string) => {
    store.deleteProject(projectId);
  });

  ipcMain.handle('projects:readSession', (_evt, projectId: string) => store.readSession(projectId));

  ipcMain.handle('projects:saveSession', (_evt, projectId: string, state: ProjectSessionState) =>
    store.saveSessionAsync(projectId, state),
  );

  ipcMain.handle('projects:readAppState', () => store.readAppState());

  ipcMain.handle('projects:saveAppState', (_evt, state: { lastActiveProjectId: string | null }) => {
    store.saveAppState(state);
  });

  ipcMain.handle(
    'projects:logActivity',
    (_evt, projectId: string, action: string, detail?: Record<string, unknown>) => {
      store.appendActivityLogAsync(projectId, action, detail);
    },
  );

  ipcMain.handle('projects:getDataDir', () => store.getDataDir());

  ipcMain.handle('projects:openDataDir', () => shell.openPath(store.getDataDir()));

  ipcMain.handle('fs:scanDirectory', (_evt, rootPath: string, linkedPaths: string[] = []) =>
    store.scanDirectoryTree(rootPath, linkedPaths),
  );

  ipcMain.handle('fs:readTextFile', (_evt, absPath: string) =>
    fs.promises.readFile(path.resolve(absPath), 'utf-8'),
  );

  ipcMain.handle('fs:readBinaryFile', async (_evt, absPath: string) => {
    const buf = await fs.promises.readFile(path.resolve(absPath));
    return new Uint8Array(buf);
  });

  ipcMain.handle('fs:openExternalPath', (_evt, absPath: string) =>
    shell.openPath(path.resolve(absPath)),
  );

  ipcMain.handle(
    'fs:renameEntry',
    (_evt, projectId: string, rootPath: string, relPath: string, newName: string) => {
      const res = renameEntryOnDisk(rootPath, relPath, newName);
      const updatedIndex = store.remapIndexPaths(projectId, res.oldRelPath, res.newRelPath, res.isDir);
      return { ...res, updatedIndex };
    },
  );

  ipcMain.handle(
    'fs:saveMarkdownExport',
    async (_evt, defaultFileName: string, content: string): Promise<string | null> => {
      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const opts: Electron.SaveDialogOptions = {
        title: 'Export Revision Sheet',
        defaultPath: defaultFileName,
        filters: [{ name: 'Markdown Files', extensions: ['md'] }],
      };
      const res = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return null;
      fs.writeFileSync(res.filePath, content, 'utf-8');
      return res.filePath;
    },
  );

  ipcMain.handle('fs:ocrImage', async (_evt, absPath: string): Promise<string> => {
    const script = resolveOcrScript();
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, path.resolve(absPath)],
      { timeout: 25000, windowsHide: true },
    );
    return stdout.trim();
  });

  ipcMain.handle(
    'fs:saveScratchpadPng',
    (_evt, dataUrl: string): string => {
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      const outFile = path.join(store.getScratchpadDir(), `sketch-${Date.now()}.png`);
      fs.writeFileSync(outFile, Buffer.from(base64, 'base64'));
      return outFile;
    },
  );

  ipcMain.handle(
    'fs:saveUploadedPhoto',
    (
      _evt,
      payload: { name?: string; sourcePath?: string; base64DataUrl?: string },
    ): { absPath: string; name: string } => {
      const photosDir = path.join(store.getScratchpadDir(), 'photos');
      fs.mkdirSync(photosDir, { recursive: true });
      const rawName = (payload.name || 'photo.png').replace(/[^a-zA-Z0-9._-]+/g, '_');
      const extMatch = rawName.match(/\.(png|jpg|jpeg|webp|bmp|gif)$/i);
      const ext = extMatch ? extMatch[0].toLowerCase() : '.png';
      const base = rawName.replace(/\.[^.]+$/, '') || 'photo';
      const finalName = `${base}-${Date.now()}${ext}`;
      const outFile = path.join(photosDir, finalName);

      if (payload.sourcePath && fs.existsSync(path.resolve(payload.sourcePath))) {
        fs.copyFileSync(path.resolve(payload.sourcePath), outFile);
      } else if (payload.base64DataUrl) {
        const cleaned = payload.base64DataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        fs.writeFileSync(outFile, Buffer.from(cleaned, 'base64'));
      } else {
        throw new Error('No image source or data URL provided.');
      }

      return { absPath: outFile, name: payload.name || finalName };
    },
  );

  ipcMain.handle('indexer:saveIndex', (_evt, projectId: string, idx: SourceIndex) => {
    store.saveIndex(projectId, idx);
  });

  ipcMain.handle('indexer:getIndex', (_evt, projectId: string) => store.readIndex(projectId));

  ipcMain.handle(
    'indexer:buildIndex',
    async (_evt, projectId: string, rootPath: string, linkedPaths: string[] = []) => {
      const scriptPath = resolvePythonScript();
      const outPath = store.getIndexFilePath(projectId);
      const extraArgs = linkedPaths.map((p) => path.resolve(p));
      await execFileAsync('python', [scriptPath, path.resolve(rootPath), outPath, ...extraArgs], {
        timeout: 180000,
        windowsHide: true,
      });
      const idx = JSON.parse(fs.readFileSync(outPath, 'utf-8')) as SourceIndex;
      idx.indexedAt = new Date().toISOString();
      fs.writeFileSync(outPath, JSON.stringify(idx), 'utf-8');
      store.updateProject(projectId, {
        totalFiles: idx.totalFiles,
        totalDiagrams: idx.totalDiagrams,
      });
      return idx;
    },
  );

  ipcMain.handle('agy:listModels', (_evt, forceRefresh = false) => aiRouter.listModels(forceRefresh));

  ipcMain.handle(
    'agy:sendTurn',
    (
      _evt,
      opts: {
        sessionId: string;
        prompt: string;
        projectRoot: string;
        extraDirs?: string[];
        model?: string;
        resumeConversationId?: string;
      },
    ) => {
      return aiRouter.sendTurn(opts, (payload) => {
        companionServer?.emitStreamEvent(payload);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agy:stream', payload);
        }
      });
    },
  );

  ipcMain.handle('agy:stopSession', (_evt, sessionId: string) => {
    aiRouter.stopSession(sessionId);
  });

  ipcMain.handle('aiSettings:get', () => aiConfigStore.readConfig());

  ipcMain.handle('aiSettings:save', (_evt, patch: Partial<AiProviderConfig>) => {
    agyManager.killAll();
    return aiConfigStore.saveConfig(patch);
  });

  ipcMain.handle('aiSettings:test', (_evt, cfg: AiProviderConfig) => testAiConnection(cfg));

  ipcMain.handle(
    'companion:getPairInfo',
    async (_evt, projectId?: string, projectName?: string) => {
      const port = companionEnabled ? await companionServer.start(4789) : companionServer.getPort();
      return pairManager.issuePairingInfo({
        enabled: companionEnabled,
        port,
        projectId,
        projectName,
      });
    },
  );

  ipcMain.handle('companion:setEnabled', async (_evt, enabled: boolean) => {
    companionEnabled = enabled;
    if (enabled) {
      await companionServer.start(4789);
    } else {
      companionServer.stop();
    }
    return { enabled: companionEnabled, port: companionServer.getPort() };
  });

  ipcMain.handle('companion:revokeDevice', (_evt, deviceId: string) => {
    pairManager.revokeDevice(deviceId);
    return pairManager.listDevices();
  });

  ipcMain.handle('companion:revokeAll', () => {
    pairManager.revokeAll();
    return pairManager.listDevices();
  });

  ipcMain.handle('speech:start', () => {
    const emit = (payload: Record<string, unknown>) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('speech:event', payload);
      }
    };

    if (speechProc && !speechProc.killed && speechProc.stdin && !speechProc.stdin.destroyed) {
      if (speechReady) {
        emit({ type: 'ready', recognizer: 'windows-speech' });
      }
      return { ok: true, alreadyReady: speechReady };
    }

    const scriptPath = resolveDictateScript();
    if (!fs.existsSync(scriptPath)) {
      return { ok: false, error: `Windows speech helper missing: ${scriptPath}` };
    }

    speechReady = false;
    try {
      const child = spawn(
        'powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      speechProc = child;
      let buffer = '';
      let lastStderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf-8');
        let idx = buffer.indexOf('\n');
        while (idx >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) {
            try {
              const parsed = JSON.parse(line) as Record<string, unknown>;
              if (parsed.type === 'ready') speechReady = true;
              emit(parsed);
            } catch {
              // ignore non-JSON lines
            }
          }
          idx = buffer.indexOf('\n');
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        const msg = chunk.toString('utf-8').trim();
        if (msg) lastStderr = msg;
      });
      child.on('close', (code) => {
        if (speechProc === child) {
          speechProc = null;
          speechReady = false;
        }
        if (code && code !== 0 && lastStderr) {
          emit({ type: 'error', error: lastStderr });
        }
        emit({ type: 'stopped' });
      });
      return { ok: true, alreadyReady: false };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.on('speech:pushPcm', (_evt, payload: { b64: string; sampleRate: number }) => {
    if (!speechProc || speechProc.killed || !speechProc.stdin || speechProc.stdin.destroyed) return;
    try {
      speechProc.stdin.write(
        `${JSON.stringify({ cmd: 'pcm', b64: payload.b64, sampleRate: payload.sampleRate })}\n`,
      );
    } catch {
      // ignore pipe write race
    }
  });

  ipcMain.handle('speech:stop', () => {
    stopSpeechProcess(false);
  });

  ipcMain.handle('tts:listVoices', async (): Promise<TtsVoiceInfo[]> => {
    const cfg = aiConfigStore.readConfig();
    return mergeVoiceCatalog(cfg);
  });

  ipcMain.handle(
    'tts:speak',
    async (
      _evt,
      opts: { text: string; voice?: string; isHeading?: boolean; styleMode?: 'exact' | 'engaging' },
    ): Promise<TtsSpeakResult> => {
      const cfg = aiConfigStore.readConfig();
      return synthesizeMultiModelSpeech(opts, cfg);
    },
  );

  ipcMain.handle(
    'tts:makeEngagingScript',
    async (_evt, opts: { content: string }): Promise<TtsEngagingScriptResult> => {
      const cfg = aiConfigStore.readConfig();
      return generateEngagingMentorScript(opts.content, cfg);
    },
  );

  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('win:close', () => mainWindow?.close());
  ipcMain.handle('win:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  const readCliAccountStatus = async (forceRefresh = false): Promise<CliAccountStatus> => {
    const labelFile = path.join(store.getDataDir(), 'cli-meta.json');
    let accountLabel = '';
    try {
      if (fs.existsSync(labelFile)) {
        const parsed = JSON.parse(fs.readFileSync(labelFile, 'utf-8')) as { accountLabel?: string };
        accountLabel = parsed.accountLabel || '';
      }
    } catch {
      // ignore
    }

    let gcpProject: string | undefined;
    try {
      const agySettingsPath = path.join(process.env.USERPROFILE || '', '.gemini', 'antigravity-cli', 'settings.json');
      if (fs.existsSync(agySettingsPath)) {
        const raw = JSON.parse(fs.readFileSync(agySettingsPath, 'utf-8')) as {
          gcp?: { projectId?: string; project?: string };
        };
        gcpProject = raw.gcp?.projectId || raw.gcp?.project;
      }
    } catch {
      // ignore
    }

    try {
      const { stdout: verOut } = await execFileAsync('agy', ['--version'], {
        timeout: 6000,
        windowsHide: true,
      });
      const version = verOut.trim();
      const models = await agyManager.listModels(forceRefresh);
      return {
        installed: true,
        version,
        signedIn: models.length > 0,
        modelCount: models.length,
        accountLabel: accountLabel || undefined,
        gcpProject,
        message:
          models.length > 0
            ? `Authenticated (${models.length} models ready)`
            : 'Signed out or login required in agy CLI',
      };
    } catch (err) {
      return {
        installed: false,
        signedIn: false,
        modelCount: 0,
        accountLabel: accountLabel || undefined,
        gcpProject,
        message: err instanceof Error ? err.message : 'agy CLI not detected in PATH',
      };
    }
  };

  ipcMain.handle('cliAccount:getStatus', (_evt, forceRefresh = false) =>
    readCliAccountStatus(forceRefresh),
  );

  ipcMain.handle('cliAccount:setLabel', async (_evt, label: string) => {
    const labelFile = path.join(store.getDataDir(), 'cli-meta.json');
    fs.writeFileSync(labelFile, JSON.stringify({ accountLabel: label.trim() }), 'utf-8');
    return readCliAccountStatus(false);
  });

  ipcMain.handle('cliAccount:openLogin', () => {
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '"Korsa — agy CLI Account"', 'cmd.exe', '/k', 'agy'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      return {
        ok: true,
        message: 'Opened agy CLI terminal. Sign in via browser (or type /logout to switch account), then click Refresh.',
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('cliAccount:logout', async () => {
    agyManager.killAll();
    try {
      await new Promise<void>((resolve) => {
        const proc = spawn('agy', [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        setTimeout(() => {
          try {
            proc.stdin.write('/logout\n');
          } catch {
            // ignore
          }
        }, 600);
        setTimeout(() => {
          try {
            proc.stdin.write('/exit\n');
            proc.stdin.end();
          } catch {
            // ignore
          }
          setTimeout(() => {
            try {
              if (!proc.killed) proc.kill();
            } catch {
              // ignore
            }
            resolve();
          }, 500);
        }, 1800);
      });
    } catch {
      // ignore spawn errors
    }
    return readCliAccountStatus(true);
  });
}

app.setName('Korsa');

app.whenReady().then(() => {
  const legacyUserData = path.join(app.getPath('appData'), 'socratic-study-studio');
  const currentUserData = app.getPath('userData');
  const dataRoot = fs.existsSync(path.join(legacyUserData, 'socratic-study-data'))
    ? legacyUserData
    : currentUserData;
  store = new ProjectStore(dataRoot);
  const dataDir = store.getDataDir();
  aiConfigStore = new AiConfigStore(dataDir);
  pairManager = new PairManager(dataDir);
  aiRouter = new AiRouter(agyManager, aiConfigStore, store);
  companionServer = new CompanionServer(
    store,
    pairManager,
    aiConfigStore,
    aiRouter,
    path.resolve(__dirname, '../dist'),
  );
  if (companionEnabled) {
    companionServer.start(4789).catch(() => {});
  }
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  stopSpeechProcess(true);
  agyManager.killAll();
  companionServer?.stop();
  void store?.flushPendingSaves();
});

app.on('window-all-closed', () => {
  agyManager.killAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
