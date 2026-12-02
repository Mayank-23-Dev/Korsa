import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../projectStore';
import { AiConfigStore } from '../aiConfigStore';

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'korsa-sync-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Two-Way Mobile Sync & AI Config Store', () => {
  it('merges mobile chats, notes, flashcards, and roadmap mastery without losing desktop entries', () => {
    const userData = makeTmpDir();
    const courseDir = makeTmpDir();
    const store = new ProjectStore(userData);
    const project = store.createOrOpenProject(courseDir, 'OS Notes');

    store.updateRoadmap(project.id, [
      { id: 'u1', title: 'Unit 1 Threads', level: 'unit', status: 'in_progress', children: [] },
    ]);

    store.saveSession(project.id, {
      threads: [
        {
          id: 'global-chat',
          title: 'Global Chat',
          isGlobal: true,
          updatedAt: '2026-12-01T10:00:00.000Z',
          messages: [
            {
              id: 'm1',
              role: 'user',
              content: 'Desktop question',
              timestamp: '2026-12-01T10:00:00.000Z',
            },
          ],
        },
      ],
      notes: [
        {
          id: 'n1',
          title: 'Desktop Note',
          content: 'Desktop content',
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      flashcards: [],
      annotations: [],
    });

    const merged = store.mergeSessionDelta(project.id, {
      threads: [
        {
          id: 'global-chat',
          title: 'Global Chat',
          isGlobal: true,
          updatedAt: '2026-12-01T11:00:00.000Z',
          messages: [
            {
              id: 'm2',
              role: 'user',
              content: 'Phone offline question',
              timestamp: '2026-12-01T11:00:00.000Z',
            },
          ],
        },
      ],
      notes: [
        {
          id: 'n2',
          title: 'Phone Note',
          content: 'Written offline on Android',
          createdAt: '2026-12-01T11:05:00.000Z',
          updatedAt: '2026-12-01T11:05:00.000Z',
        },
      ],
      roadmap: [
        { id: 'u1', title: 'Unit 1 Threads', level: 'unit', status: 'mastered', children: [] },
      ],
    });

    const globalTh = merged.threads?.find((t) => t.id === 'global-chat');
    expect(globalTh?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(merged.notes?.map((n) => n.id).sort()).toEqual(['n1', 'n2']);
    const updatedProj = store.listProjects().find((p) => p.id === project.id);
    expect(updatedProj?.roadmap[0].status).toBe('mastered');
  });

  it('persists and reads AI engine configuration cleanly', () => {
    const store = new AiConfigStore(makeTmpDir());
    const saved = store.saveConfig({
      activeEngine: 'gemini',
      geminiApiKey: 'AIza-test-123',
      geminiModel: 'gemini-2.5-pro',
      shareKeysWithPhone: true,
    });
    expect(saved.activeEngine).toBe('gemini');
    expect(saved.geminiApiKey).toBe('AIza-test-123');
    expect(saved.geminiModel).toBe('gemini-2.5-pro');
  });
});
