import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AgyModelInfo,
  AgyStreamPayload,
  FileNode,
  SourceIndex,
  SpeechEventPayload,
  StudyProject,
  StudyTopicNode,
} from '../src/types/study';
import type { AppGlobalState, ProjectSessionState } from './services/projectStore';

const studyAPI = {
  getDroppedFilePath: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  dialog: {
    pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickDirectory'),
    pickImages: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickImages'),
  },
  projects: {
    list: (): Promise<StudyProject[]> => ipcRenderer.invoke('projects:list'),
    createOrOpen: (dirPath: string, name?: string): Promise<StudyProject> =>
      ipcRenderer.invoke('projects:createOrOpen', dirPath, name),
    update: (projectId: string, patch: Partial<StudyProject>): Promise<StudyProject | null> =>
      ipcRenderer.invoke('projects:update', projectId, patch),
    updateRoadmap: (projectId: string, roadmap: StudyTopicNode[]): Promise<StudyProject | null> =>
      ipcRenderer.invoke('projects:updateRoadmap', projectId, roadmap),
    delete: (projectId: string): Promise<void> => ipcRenderer.invoke('projects:delete', projectId),
    readSession: (projectId: string): Promise<ProjectSessionState> =>
      ipcRenderer.invoke('projects:readSession', projectId),
    saveSession: (projectId: string, state: ProjectSessionState): Promise<void> =>
      ipcRenderer.invoke('projects:saveSession', projectId, state),
    readAppState: (): Promise<AppGlobalState> => ipcRenderer.invoke('projects:readAppState'),
    saveAppState: (state: AppGlobalState): Promise<void> =>
      ipcRenderer.invoke('projects:saveAppState', state),
    logActivity: (
      projectId: string,
      action: string,
      detail?: Record<string, unknown>,
    ): Promise<void> => ipcRenderer.invoke('projects:logActivity', projectId, action, detail),
    getDataDir: (): Promise<string> => ipcRenderer.invoke('projects:getDataDir'),
    openDataDir: (): Promise<string> => ipcRenderer.invoke('projects:openDataDir'),
  },
  fs: {
    scanDirectory: (rootPath: string, linkedPaths: string[] = []): Promise<FileNode[]> =>
      ipcRenderer.invoke('fs:scanDirectory', rootPath, linkedPaths),
    readTextFile: (absPath: string): Promise<string> =>
      ipcRenderer.invoke('fs:readTextFile', absPath),
    readBinaryFile: (absPath: string): Promise<Uint8Array> =>
      ipcRenderer.invoke('fs:readBinaryFile', absPath),
    openExternalPath: (absPath: string): Promise<string> =>
      ipcRenderer.invoke('fs:openExternalPath', absPath),
    renameEntry: (
      projectId: string,
      rootPath: string,
      relPath: string,
      newName: string,
    ): Promise<{
      oldRelPath: string;
      newRelPath: string;
      oldAbsPath: string;
      newAbsPath: string;
      isDir: boolean;
      updatedIndex: SourceIndex | null;
    }> => ipcRenderer.invoke('fs:renameEntry', projectId, rootPath, relPath, newName),
    saveMarkdownExport: (defaultFileName: string, content: string): Promise<string | null> =>
      ipcRenderer.invoke('fs:saveMarkdownExport', defaultFileName, content),
    ocrImage: (absPath: string): Promise<string> => ipcRenderer.invoke('fs:ocrImage', absPath),
    saveScratchpadPng: (dataUrl: string): Promise<string> =>
      ipcRenderer.invoke('fs:saveScratchpadPng', dataUrl),
    saveUploadedPhoto: (payload: {
      name?: string;
      sourcePath?: string;
      base64DataUrl?: string;
    }): Promise<{ absPath: string; name: string }> =>
      ipcRenderer.invoke('fs:saveUploadedPhoto', payload),
  },
  indexer: {
    getIndex: (projectId: string): Promise<SourceIndex | null> =>
      ipcRenderer.invoke('indexer:getIndex', projectId),
    buildIndex: (projectId: string, rootPath: string, linkedPaths: string[] = []): Promise<SourceIndex> =>
      ipcRenderer.invoke('indexer:buildIndex', projectId, rootPath, linkedPaths),
    saveIndex: (projectId: string, idx: SourceIndex): Promise<void> =>
      ipcRenderer.invoke('indexer:saveIndex', projectId, idx),
  },
  agy: {
    listModels: (forceRefresh = false): Promise<AgyModelInfo[]> =>
      ipcRenderer.invoke('agy:listModels', forceRefresh),
    sendTurn: (opts: {
      sessionId: string;
      prompt: string;
      projectRoot: string;
      extraDirs?: string[];
      model?: string;
      resumeConversationId?: string;
    }): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('agy:sendTurn', opts),
    stopSession: (sessionId: string): Promise<void> =>
      ipcRenderer.invoke('agy:stopSession', sessionId),
    onStreamEvent: (callback: (payload: AgyStreamPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: AgyStreamPayload) => callback(payload);
      ipcRenderer.on('agy:stream', listener);
      return () => {
        ipcRenderer.removeListener('agy:stream', listener);
      };
    },
  },
  speech: {
    start: (): Promise<{ ok: boolean; alreadyReady?: boolean; error?: string }> =>
      ipcRenderer.invoke('speech:start'),
    pushPcm: (b64: string, sampleRate: number): void =>
      ipcRenderer.send('speech:pushPcm', { b64, sampleRate }),
    stop: (): Promise<void> => ipcRenderer.invoke('speech:stop'),
    onEvent: (callback: (payload: SpeechEventPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: SpeechEventPayload) => callback(payload);
      ipcRenderer.on('speech:event', listener);
      return () => {
        ipcRenderer.removeListener('speech:event', listener);
      };
    },
  },
  windowControls: {
    minimize: (): Promise<void> => ipcRenderer.invoke('win:minimize'),
    maximize: (): Promise<void> => ipcRenderer.invoke('win:maximize'),
    close: (): Promise<void> => ipcRenderer.invoke('win:close'),
  },
};

contextBridge.exposeInMainWorld('studyAPI', studyAPI);

export type StudyAPI = typeof studyAPI;
