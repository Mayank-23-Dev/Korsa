import { describe, it, expect } from 'vitest';
import type { ChatMessage, SourceIndex, StudyTopicNode } from '@/types/study';
import {
  addChildTopic,
  addRootTopic,
  collectExpandableTopicIds,
  computeRoadmapStats,
  extractSubtreeFromGlobal,
  findUnrecognizedTopicSuggestions,
  formatRoadmapForPrompt,
  mergeRoadmapNodes,
  recoverRoadmapFromMessages,
  removeTopicFromTree,
  renameTopicInTree,
  setNodeStatusWithHierarchy,
  syncTopicStatusByTitle,
} from '../roadmapUtils';

const baseRoadmap: StudyTopicNode[] = [
  {
    id: 'u1',
    title: 'UNIT 1: Introduction to OS',
    level: 'unit',
    status: 'mastered',
    children: [
      {
        id: 't1',
        title: '1.1 Booting Process',
        level: 'topic',
        status: 'in_progress',
        children: [],
      },
    ],
  },
];

describe('roadmapUtils', () => {
  it('supports adding, renaming, removing, and stats calculation', () => {
    let next = addRootTopic(baseRoadmap, 'UNIT 2: CPU Scheduling', 'unit');
    expect(next).toHaveLength(2);
    const unit2Id = next[1].id;

    next = addChildTopic(next, unit2Id, 'Round Robin Scheduling');
    expect(next[1].children).toHaveLength(1);
    expect(next[1].children[0].level).toBe('topic');

    next = renameTopicInTree(next, 't1', '1.1 BIOS & UEFI Booting');
    expect(next[0].children[0].title).toBe('1.1 BIOS & UEFI Booting');

    const expandable = collectExpandableTopicIds(next);
    expect(expandable).toEqual(['u1', unit2Id]);

    const stats = computeRoadmapStats(next);
    expect(stats.total).toBe(4);
    expect(stats.mastered).toBe(1);
    expect(stats.inProgress).toBe(1);

    next = removeTopicFromTree(next, 't1');
    expect(next[0].children).toHaveLength(0);
  });

  it('suggests unrecognized headings from active indexed sources', () => {
    const idx: SourceIndex = {
      rootPath: 'D:/Sem3/CS303',
      totalFiles: 2,
      totalDiagrams: 0,
      diagrams: [],
      files: [
        {
          relPath: 'notes.md',
          name: 'notes.md',
          ext: '.md',
          sizeBytes: 100,
          pageCount: 1,
          diagramCount: 0,
          pageSummaries: [],
          headings: [
            { title: '1.1 Booting Process', level: 2 },
            { title: '2.3 Banker Algorithm Deadlock Avoidance', level: 2, page: 18 },
            { title: 'Table of Contents', level: 1 },
          ],
        },
        {
          relPath: 'hidden.md',
          name: 'hidden.md',
          ext: '.md',
          sizeBytes: 100,
          pageCount: 1,
          diagramCount: 0,
          pageSummaries: [],
          headings: [{ title: 'Should Stay Hidden', level: 2 }],
        },
      ],
    };

    const suggestions = findUnrecognizedTopicSuggestions(
      idx,
      ['notes.md', 'hidden.md'],
      ['hidden.md'],
      baseRoadmap,
      [],
    );

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].title).toBe('2.3 Banker Algorithm Deadlock Avoidance');
    expect(suggestions[0].page).toBe(18);
  });

  it('merges unit roadmaps non-destructively without losing other units and recovers from chat messages', () => {
    const fullGlobal: StudyTopicNode[] = [
      { id: 'u1', title: 'Unit 1: Introduction', level: 'unit', status: 'mastered', children: [] },
      {
        id: 'u3',
        title: 'Unit 3: Concurrent Processes',
        level: 'unit',
        status: 'pending',
        children: [{ id: 's1', title: 'Semaphores', level: 'topic', status: 'derived', children: [] }],
      },
      { id: 'u5', title: 'Unit 5: File Systems', level: 'unit', status: 'pending', children: [] },
    ];

    const unit3Incoming: StudyTopicNode[] = [
      {
        id: 'new-u3',
        title: 'Unit 3: Concurrent Processes',
        level: 'unit',
        status: 'in_progress',
        children: [
          { id: 'new-s1', title: 'Semaphores', level: 'topic', status: 'pending', children: [] },
          { id: 'new-s2', title: 'Monitors', level: 'topic', status: 'pending', children: [] },
        ],
      },
    ];

    const merged = mergeRoadmapNodes(fullGlobal, unit3Incoming);
    expect(merged.map((u) => u.title)).toEqual([
      'Unit 1: Introduction',
      'Unit 3: Concurrent Processes',
      'Unit 5: File Systems',
    ]);
    // Keeps higher mastery status on Semaphores while adding Monitors
    expect(merged[1].children.find((c) => c.title === 'Semaphores')?.status).toBe('derived');
    expect(merged[1].children.some((c) => c.title === 'Monitors')).toBe(true);

    const sub = extractSubtreeFromGlobal(merged, 'Unit 3');
    expect(sub).toHaveLength(1);
    expect(sub[0].title).toBe('Unit 3: Concurrent Processes');

    const synced = syncTopicStatusByTitle(merged, 'new-s2', 'Monitors', 'mastered');
    expect(synced[1].children.find((c) => c.title === 'Monitors')?.status).toBe('mastered');

    const msgs: ChatMessage[] = [
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '',
        content: 'Here is Unit 1:\n[[ROADMAP]][{"title":"Unit 1: OS Intro","level":"unit","status":"pending","children":[]}][[/ROADMAP]]',
      },
    ];
    expect(recoverRoadmapFromMessages(msgs)).toHaveLength(1);
  });

  it('propagates in_progress upward to ancestors and derived downward to descendants', () => {
    const hierarchy: StudyTopicNode[] = [
      {
        id: 'u1',
        title: 'Unit 1: Cyber Security',
        level: 'unit',
        status: 'pending',
        children: [
          {
            id: 't1',
            title: 'Cyber Security Fundamentals',
            level: 'topic',
            status: 'pending',
            children: [
              {
                id: 's1',
                title: 'CIA Triad',
                level: 'subtopic',
                status: 'pending',
                children: [
                  { id: 'ss1', title: 'Confidentiality', level: 'subsubtopic', status: 'pending', children: [] },
                  { id: 'ss2', title: 'Integrity', level: 'subsubtopic', status: 'pending', children: [] },
                ],
              },
            ],
          },
          {
            id: 't2',
            title: 'Classifications',
            level: 'topic',
            status: 'pending',
            children: [],
          },
        ],
      },
    ];

    // Marking subsubtopic ss1 active marks ss1 -> s1 -> t1 -> u1 active, leaving sibling t2 & ss2 pending
    const activated = setNodeStatusWithHierarchy(hierarchy, 'ss1', 'in_progress');
    expect(activated[0].status).toBe('in_progress');
    expect(activated[0].children[0].status).toBe('in_progress');
    expect(activated[0].children[0].children[0].status).toBe('in_progress');
    expect(activated[0].children[0].children[0].children[0].status).toBe('in_progress');
    expect(activated[0].children[0].children[0].children[1].status).toBe('pending');
    expect(activated[0].children[1].status).toBe('pending');

    // Marking topic t1 derived cascades down to s1, ss1, and ss2
    const derivedTopic = setNodeStatusWithHierarchy(activated, 't1', 'derived');
    expect(derivedTopic[0].children[0].status).toBe('derived');
    expect(derivedTopic[0].children[0].children[0].status).toBe('derived');
    expect(derivedTopic[0].children[0].children[0].children[0].status).toBe('derived');
    expect(derivedTopic[0].children[0].children[0].children[1].status).toBe('derived');
    expect(derivedTopic[0].children[1].status).toBe('pending');

    const promptText = formatRoadmapForPrompt(derivedTopic, 't2');
    expect(promptText).toContain('[DERIVED] (subsubtopic) Confidentiality');
    expect(promptText).toContain('Classifications <-- CURRENT');
  });
});
