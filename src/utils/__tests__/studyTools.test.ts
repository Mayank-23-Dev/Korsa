import { describe, it, expect } from 'vitest';
import type { ChatThread, FileNode, SourceIndex, StudyProject, StudyTopicNode } from '@/types/study';
import {
  createFlashcard,
  extractFlashcardsFromThreads,
  isCardDue,
  parseFlashcardsFromAiResponse,
  sm2Schedule,
} from '../flashcards';
import { buildRevisionMarkdown } from '../exportRevision';
import { searchWorkspace } from '../globalSearch';

describe('studyTools (flashcards, exportRevision, globalSearch)', () => {
  it('schedules flashcards with SM-2 and extracts from chat threads & AI blocks', () => {
    const now = new Date('2026-11-30T10:00:00Z');
    const card = createFlashcard('What is Belady Anomaly?', 'FIFO faults increase with frames.', 'OS', undefined, now);
    expect(isCardDue(card, now)).toBe(true);

    const reviewed = sm2Schedule(card, 'good', now);
    expect(reviewed.repetitions).toBe(1);
    expect(reviewed.intervalDays).toBe(1);
    expect(isCardDue(reviewed, now)).toBe(false);

    const threads: ChatThread[] = [
      {
        id: 't1',
        title: 'Unit 4',
        updatedAt: now.toISOString(),
        messages: [
          { id: 'm1', role: 'user', content: 'Explain TLB EAT', timestamp: now.toISOString() },
          {
            id: 'm2',
            role: 'assistant',
            content: 'Nice!\n[[STANDARD_ANSWER]]\nEAT = h(t+m) + (1-h)(t+2m)\n[[/STANDARD_ANSWER]]',
            timestamp: now.toISOString(),
          },
        ],
      },
    ];

    const extracted = extractFlashcardsFromThreads(threads, []);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].front).toBe('Explain TLB EAT');

    const aiCards = parseFlashcardsFromAiResponse(
      '[[FLASHCARDS]][{"front":"Define DFA","back":"5-tuple (Q, Sigma, delta, q0, F)"}][[/FLASHCARDS]]',
      'TAFL',
    );
    expect(aiCards).toHaveLength(1);
    expect(aiCards[0].topicTitle).toBe('TAFL');
  });

  it('builds Markdown revision export and performs global search across OCR/diagrams/topics', () => {
    const project: StudyProject = {
      id: 'p1',
      name: 'Sem 3',
      rootPath: 'D:/Sem3',
      createdAt: '',
      updatedAt: '',
      selectedPaths: ['os.pdf'],
      roadmap: [],
    };
    const roadmap: StudyTopicNode[] = [
      { id: 'u1', title: 'Deadlock Avoidance', level: 'unit', status: 'mastered', children: [] },
    ];
    const tree: FileNode[] = [
      { id: 'os.pdf', name: 'os.pdf', relPath: 'os.pdf', absPath: 'D:/Sem3/os.pdf', isDir: false, ext: '.pdf' },
    ];
    const index: SourceIndex = {
      rootPath: 'D:/Sem3',
      totalFiles: 1,
      totalDiagrams: 1,
      files: [
        {
          relPath: 'os.pdf',
          name: 'os.pdf',
          ext: '.pdf',
          sizeBytes: 100,
          pageCount: 10,
          diagramCount: 1,
          headings: [{ title: 'Banker Safety Algorithm', level: 2, page: 6 }],
          pageSummaries: [{ page: 6, snippet: 'Need = Max - Allocation' }],
          ocrText: 'Handwritten Banker Matrix Note',
        },
      ],
      diagrams: [
        {
          id: 'os.pdf#p6-fig1',
          file: 'os.pdf',
          page: 6,
          figLabel: 'Fig 1',
          caption: 'Resource Allocation Graph',
          kind: 'pdf-figure',
        },
      ],
    };

    const md = buildRevisionMarkdown(project, [], roadmap, [], []);
    expect(md).toContain('# Sem 3 — Revision & Derived Study Sheet');
    expect(md).toContain('[x] **Deadlock Avoidance**');

    const hits = searchWorkspace({
      query: 'banker',
      tree,
      excludedPaths: [],
      sourceIndex: index,
      roadmap,
      flashcards: [],
      annotations: [],
    });
    expect(hits.some((h) => h.kind === 'heading')).toBe(true);
    expect(hits.some((h) => h.title.includes('OCR Match'))).toBe(true);
  });
});
