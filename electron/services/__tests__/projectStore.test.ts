import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../projectStore';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('ProjectStore full session, UI & activity persistence', () => {
  it('persists appState, per-thread context, uiState, and timestamped activity logs', () => {
    const userDataDir = makeTempDir('socratic-userdata-');
    const courseDir = makeTempDir('socratic-course-');
    fs.writeFileSync(path.join(courseDir, 'unit1.md'), '# Unit 1', 'utf-8');

    const store = new ProjectStore(userDataDir);
    const project = store.createOrOpenProject(courseDir, 'Operating Systems');

    store.saveAppState({ lastActiveProjectId: project.id });
    expect(store.readAppState().lastActiveProjectId).toBe(project.id);

    store.saveSession(project.id, {
      activeThreadId: 'th-unit3',
      threads: [
        {
          id: 'global-chat',
          title: 'Global Chat',
          isGlobal: true,
          messages: [],
          selectedPaths: ['unit1.md'],
          mentorMode: 'strict-socratic',
          studyMode: 'socratic',
          pyqMarks: '5',
          roadmapScope: 'global',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'th-unit3',
          title: 'Unit 3 Threads',
          topicId: 'top-3',
          messages: [],
          selectedPaths: ['unit1.md', 'unit3.pdf'],
          mentorMode: 'guided-auto-standard',
          studyMode: 'pyq-grader',
          pyqMarks: '10',
          selectedModel: 'gemini-pro',
          roadmapScope: 'thread',
          updatedAt: '2026-01-01T00:05:00.000Z',
        },
      ],
      flashcards: [],
      annotations: [],
      uiState: {
        showLeftSidebar: false,
        showRightRoadmap: true,
        expandedSourceFolders: ['Unit-3'],
        expandedTopicIds: ['unit-3', 'top-3'],
        dismissedSuggestions: ['Old Topic'],
        lastReaderTarget: {
          absPath: path.join(courseDir, 'unit1.md'),
          relPath: 'unit1.md',
          name: 'unit1.md',
          ext: '.md',
          page: 2,
        },
        pinnedSplit: true,
      },
    });

    store.appendActivityLog(project.id, 'select_topic', { topicId: 'top-3' });
    store.appendActivityLog(project.id, 'toggle_sources', { count: 2 });

    const reopened = new ProjectStore(userDataDir);
    const session = reopened.readSession(project.id);
    expect(session.activeThreadId).toBe('th-unit3');
    expect(session.threads?.[1].selectedPaths).toEqual(['unit1.md', 'unit3.pdf']);
    expect(session.threads?.[1].studyMode).toBe('pyq-grader');
    expect(session.threads?.[1].pyqMarks).toBe('10');
    expect(session.threads?.[1].topicId).toBe('top-3');
    expect(session.uiState?.showLeftSidebar).toBe(false);
    expect(session.uiState?.expandedSourceFolders).toEqual(['Unit-3']);
    expect(session.uiState?.expandedTopicIds).toEqual(['unit-3', 'top-3']);
    expect(session.uiState?.pinnedSplit).toBe(true);
    expect(session.uiState?.lastReaderTarget?.relPath).toBe('unit1.md');

    const logFile = path.join(reopened.getDataDir(), 'sessions', `${project.id}-activity.jsonl`);
    const lines = fs.readFileSync(logFile, 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).action).toBe('select_topic');
    expect(JSON.parse(lines[1]).count).toBe(2);
  });

  it('recovers non-empty chat threads from backup and clears stuck streaming flags', () => {
    const userDataDir = makeTempDir('socratic-userdata-bak-');
    const courseDir = makeTempDir('socratic-course-bak-');
    const store = new ProjectStore(userDataDir);
    const project = store.createOrOpenProject(courseDir, 'OS Backup Test');

    store.saveSession(project.id, {
      activeThreadId: 'th-1',
      threads: [
        {
          id: 'global-chat',
          title: 'Global Chat',
          isGlobal: true,
          messages: [
            {
              id: 'm1',
              role: 'user',
              content: 'Explain paging',
              timestamp: '2026-01-01T00:00:00.000Z',
            },
            {
              id: 'm2',
              role: 'assistant',
              content: 'Partial answer',
              timestamp: '2026-01-01T00:00:01.000Z',
              streaming: true,
            },
          ],
          updatedAt: '2026-01-01T00:00:01.000Z',
        },
      ],
    });

    // Simulate an empty overwrite of primary file
    const sessFile = path.join(store.getDataDir(), 'sessions', `${project.id}.json`);
    fs.writeFileSync(
      sessFile,
      JSON.stringify({
        activeThreadId: 'global-chat',
        threads: [{ id: 'global-chat', title: 'Global Chat', isGlobal: true, messages: [], updatedAt: 'x' }],
      }),
      'utf-8',
    );

    const recovered = new ProjectStore(userDataDir).readSession(project.id);
    expect(recovered.threads?.[0].messages).toHaveLength(2);
    expect(recovered.threads?.[0].messages[1].streaming).toBe(false);
  });
});
