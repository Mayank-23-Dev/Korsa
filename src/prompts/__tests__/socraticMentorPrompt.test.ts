import { describe, expect, it } from 'vitest';
import { buildSocraticMentorPrompt, selectRelevantPaths } from '../socraticMentorPrompt';
import type { IndexedFileMeta, SourceIndex } from '@/types/study';

function makeFileMeta(
  relPath: string,
  pageCount: number,
  headings: Array<{ title: string; level: number; page: number }>,
): IndexedFileMeta {
  return {
    relPath,
    name: relPath.split('/').pop() || relPath,
    ext: '.pdf',
    sizeBytes: 1024,
    pageCount,
    diagramCount: 0,
    headings,
    pageSummaries: [],
  };
}

const mockIndex: SourceIndex = {
  rootPath: 'D:/Notes',
  totalFiles: 8,
  totalDiagrams: 0,
  indexedAt: '2026-01-01T00:00:00.000Z',
  files: [
    makeFileMeta('Notes/Unit-1.pdf', 20, [{ title: 'OS Architecture & System Calls', level: 1, page: 1 }]),
    makeFileMeta('Notes/Unit-2.pdf', 22, [{ title: 'CPU Scheduling & Deadlock', level: 1, page: 1 }]),
    makeFileMeta('Notes/Unit-3.pdf', 28, [
      { title: 'Threads & Concurrent Processes', level: 1, page: 1 },
      { title: 'Semaphores & Dining Philosophers', level: 2, page: 12 },
    ]),
    makeFileMeta('Notes/Unit-4.pdf', 18, [{ title: 'Memory Management & Paging', level: 1, page: 1 }]),
    makeFileMeta('Notes/Unit-5.pdf', 16, [{ title: 'File Systems & Disk Scheduling', level: 1, page: 1 }]),
    makeFileMeta('Notes/Extra-1.pdf', 10, [{ title: 'Linux Case Study', level: 1, page: 1 }]),
    makeFileMeta('Notes/Extra-2.pdf', 10, [{ title: 'Windows Case Study', level: 1, page: 1 }]),
    makeFileMeta('MustNotes/unit3_threads.pdf', 15, [{ title: 'Multithreading Models', level: 1, page: 1 }]),
  ],
  diagrams: [],
};

describe('Token Saver prompt & smart context scoping', () => {
  it('filters 8+ checked files down to topic-relevant files while keeping focused refs', () => {
    const allPaths = mockIndex.files.map((f) => f.relPath);
    const result = selectRelevantPaths(allPaths, mockIndex, {
      threadTitle: 'Unit-3 Revision',
      userMessage: 'Explain Threads and Semaphores',
      focusedRelPaths: ['Notes/Extra-1.pdf'],
      maxFiles: 4,
    });

    expect(result.paths).toContain('Notes/Unit-3.pdf');
    expect(result.paths).toContain('MustNotes/unit3_threads.pdf');
    expect(result.paths).toContain('Notes/Extra-1.pdf');
    expect(result.filteredOutCount).toBe(4);
  });

  it('compresses resumed follow-up turns compared to Full mode', () => {
    const allPaths = mockIndex.files.map((f) => f.relPath);
    const fullPrompt = buildSocraticMentorPrompt({
      projectName: 'CS303 OS',
      selectedPaths: allPaths,
      sourceIndex: mockIndex,
      mentorMode: 'strict-socratic',
      activeTopic: null,
      threadTitle: 'Unit-3 Revision',
      hasConversationId: true,
      hasRoadmapAlready: true,
      tokenSaver: false,
      userMessage: 'My intuition is threads share memory.',
      isFirstTurn: false,
    });

    const saverPrompt = buildSocraticMentorPrompt({
      projectName: 'CS303 OS',
      selectedPaths: allPaths,
      sourceIndex: mockIndex,
      mentorMode: 'strict-socratic',
      activeTopic: null,
      threadTitle: 'Unit-3 Revision',
      hasConversationId: true,
      hasRoadmapAlready: true,
      tokenSaver: true,
      userMessage: 'My intuition is threads share memory.',
      isFirstTurn: false,
    });

    expect(saverPrompt.length).toBeLessThan(fullPrompt.length);
    expect(saverPrompt).toContain('DELTA UPDATE');
    expect(saverPrompt).toContain('Notes/Unit-3.pdf');
  });
});
