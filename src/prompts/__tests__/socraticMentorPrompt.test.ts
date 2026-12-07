import { describe, expect, it } from 'vitest';
import {
  buildSocraticMentorPrompt,
  collectSubtreeTitles,
  detectAutoSyllabusNextStep,
  detectSyllabusMapperContinuation,
  extractSyllabusMappingProgress,
  formatTargetSubtreeOutline,
  selectRelevantPaths,
} from '../socraticMentorPrompt';
import type { IndexedFileMeta, SourceIndex, StudyTopicNode } from '@/types/study';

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

  it('uses the full Syllabus Mapper prompt and keeps all selected sources when syllabusMapperPhase is initial', () => {
    const allPaths = [...mockIndex.files.map((f) => f.relPath), 'Syllabus/Course_Outline_Unindexed.pdf'];
    const prompt = buildSocraticMentorPrompt({
      projectName: 'CS303 OS',
      selectedPaths: allPaths,
      sourceIndex: mockIndex,
      mentorMode: 'guided-auto-standard',
      activeTopic: null,
      hasConversationId: true,
      hasRoadmapAlready: true,
      tokenSaver: true,
      syllabusMapperPhase: 'initial',
      userMessage:
        'Map all selected sources in my context into the complete exam-focused syllabus topic tree (ALL detected units in full depth) and study roadmap table all at once.',
      isFirstTurn: false,
    });

    expect(prompt).toContain('You are an exam-focused syllabus mapper.');
    expect(prompt).toContain('STEP 0: DETECT');
    expect(prompt).toContain('UNIT COUNT (decide this yourself, never assume)');
    expect(prompt).toContain('Subject: ... | Exam pattern: ... | Units found: N | Style: ...');
    expect(prompt).toContain('Output EVERYTHING in ONE single response');
    expect(prompt).toContain('ALL N units from UNIT 1 through UNIT N');
    expect(prompt).toContain('GAP CHECKLIST');
    expect(prompt).toContain('[NOT IN SOURCES]');
    expect(prompt).toContain('[[ROADMAP]]');
    expect(prompt).toContain('include ALL N units in that JSON array');
    expect(prompt).not.toContain('Read AT MOST 1');
    expect(prompt).not.toContain('inspect files selectively');
    expect(prompt).not.toContain('STANDARD ANSWER POLICY');
    // All selected files (including unindexed ones) remain visible instead of being capped to 7
    for (const p of allPaths) {
      expect(prompt).toContain(p);
    }
  });

  it('detects NEXT and ROADMAP continuations only while Syllabus Mapper output is active', () => {
    const unit1Reply = [
      'Subject: CS303 OS | Exam pattern: AKTU | Units found: 5 | Style: 10M',
      'UNIT 1: Introduction',
      '1. OS Basics',
      'Missing from sources in this unit: None',
      'Say NEXT for Unit 2',
    ].join('\n');

    const lastUnitReply = [
      'UNIT 5: File Systems',
      '1. Disk Scheduling [N]',
      'Missing from sources in this unit: None',
      'All 5 units done. Say ROADMAP.',
    ].join('\n');

    const roadmapTableReply = '| Step | Topics | Why this order | What to practise | Time needed |\n|---|---|---|---|---|';

    expect(detectSyllabusMapperContinuation([{ role: 'assistant', content: unit1Reply }], 'NEXT')).toBe('next-unit');
    expect(detectSyllabusMapperContinuation([{ role: 'assistant', content: unit1Reply }], 'next unit')).toBe('next-unit');
    expect(detectSyllabusMapperContinuation([{ role: 'assistant', content: lastUnitReply }], 'ROADMAP')).toBe('roadmap');
    expect(detectSyllabusMapperContinuation([{ role: 'assistant', content: roadmapTableReply }], 'NEXT')).toBeUndefined();
    expect(detectSyllabusMapperContinuation([{ role: 'assistant', content: unit1Reply }], 'Explain 1.1')).toBeUndefined();
  });

  it('keeps Syllabus Mapper continuation turns out of Socratic DELTA UPDATE mode', () => {
    const allPaths = mockIndex.files.map((f) => f.relPath);
    const nextPrompt = buildSocraticMentorPrompt({
      projectName: 'CS303 OS',
      selectedPaths: allPaths,
      sourceIndex: mockIndex,
      mentorMode: 'guided-auto-standard',
      activeTopic: null,
      hasConversationId: true,
      hasRoadmapAlready: true,
      tokenSaver: true,
      syllabusMapperPhase: 'next-unit',
      userMessage: 'NEXT',
      isFirstTurn: false,
    });

    expect(nextPrompt).toContain('SYLLABUS MAPPER — NEXT UNIT CONTINUATION');
    expect(nextPrompt).not.toContain('DELTA UPDATE');
    expect(nextPrompt).not.toContain('Auto Ans — deliver [[STANDARD_ANSWER]]');

    const roadmapPrompt = buildSocraticMentorPrompt({
      projectName: 'CS303 OS',
      selectedPaths: allPaths,
      sourceIndex: mockIndex,
      mentorMode: 'guided-auto-standard',
      activeTopic: null,
      hasConversationId: true,
      hasRoadmapAlready: true,
      tokenSaver: true,
      syllabusMapperPhase: 'roadmap',
      userMessage: 'ROADMAP',
      isFirstTurn: false,
    });

    expect(roadmapPrompt).toContain('SYLLABUS MAPPER — FINAL ROADMAP PHASE');
    expect(roadmapPrompt).toContain('Step, Topics (use the tree numbers');
    expect(roadmapPrompt).not.toContain('DELTA UPDATE');
  });

  it('tracks multi-unit syllabus progress and auto-chains NEXT -> ROADMAP until all detected units finish', () => {
    const unit1 = [
      'Subject: CS301 TAFL | Exam pattern: AKTU | Units found: 5 | Style: 10M',
      '1. Finite Automata',
      '2. Regular Expressions',
      '3. Context-Free Grammars',
      '4. Pushdown Automata',
      '5. Turing Machines',
      'UNIT 1: Finite Automata',
      '1. DFA & NFA',
      'Missing from sources in this unit: None',
      'Say NEXT for Unit 2',
    ].join('\n');
    const unit2 = ['UNIT 2: Regular Expressions', '1. Kleene Theorem', 'Say NEXT for Unit 3'].join('\n');
    const unit5 = ['UNIT 5: Turing Machines', '1. Halting Problem', 'All 5 units done. Say ROADMAP.'].join('\n');
    const roadmapTable = '| Step | Topics | Why this order | What to practise | Time needed |\n|---|---|---|---|---|';

    const msgsAfterU1 = [{ role: 'assistant', content: unit1 }];
    expect(detectAutoSyllabusNextStep(unit1, msgsAfterU1)).toBe('NEXT');

    const msgsAfterU2 = [...msgsAfterU1, { role: 'user', content: 'NEXT' }, { role: 'assistant', content: unit2 }];
    const prog2 = extractSyllabusMappingProgress(msgsAfterU2);
    expect(prog2.detectedUnitCount).toBe(5);
    expect(prog2.completedUnitNumbers).toEqual([1, 2]);
    expect(prog2.nextUnitNumber).toBe(3);
    expect(prog2.detectedUnitList).toContain('5. Turing Machines');
    expect(detectAutoSyllabusNextStep(unit2, msgsAfterU2)).toBe('NEXT');

    const msgsAfterU5 = [...msgsAfterU2, { role: 'assistant', content: unit5 }];
    expect(detectAutoSyllabusNextStep(unit5, msgsAfterU5)).toBe('ROADMAP');

    const msgsAfterRoadmap = [...msgsAfterU5, { role: 'assistant', content: roadmapTable }];
    expect(detectAutoSyllabusNextStep(roadmapTable, msgsAfterRoadmap)).toBeNull();
  });

  it('includes the full recursive topic/subtopic/sub-subtopic hierarchy and removes 1-file limits for exhaustive Std answers', () => {
    const deepUnit: StudyTopicNode = {
      id: 'u3',
      title: 'UNIT 3: Concurrent Processes',
      level: 'unit',
      status: 'in_progress',
      children: [
        {
          id: 't1',
          title: '1. Threads',
          level: 'topic',
          status: 'pending',
          children: [
            {
              id: 'st1',
              title: '1.1 Multithreading Models [D]',
              level: 'subtopic',
              status: 'pending',
              children: [
                {
                  id: 'sst1',
                  title: '1.1.1 Many-to-One vs Many-to-Many [T]',
                  level: 'subsubtopic',
                  status: 'pending',
                  children: [],
                },
              ],
            },
          ],
        },
        {
          id: 't2',
          title: '2. Synchronization',
          level: 'topic',
          status: 'pending',
          children: [
            {
              id: 'st2',
              title: '2.1 Semaphores & Dining Philosophers [C]',
              level: 'subtopic',
              status: 'pending',
              children: [],
            },
          ],
        },
      ],
    };

    expect(collectSubtreeTitles(deepUnit)).toContain('1.1.1 Many-to-One vs Many-to-Many [T]');
    expect(formatTargetSubtreeOutline(deepUnit)).toContain('      - (subsubtopic) 1.1.1 Many-to-One vs Many-to-Many [T]');

    const allPaths = mockIndex.files.map((f) => f.relPath);
    const stdPrompt = buildSocraticMentorPrompt({
      projectName: 'CS303 OS',
      selectedPaths: allPaths,
      sourceIndex: mockIndex,
      mentorMode: 'guided-auto-standard',
      activeTopic: deepUnit,
      roadmap: [deepUnit],
      hasConversationId: true,
      hasRoadmapAlready: true,
      tokenSaver: true,
      exhaustiveStandardAnswer: true,
      userMessage: 'Give exhaustive Standard Answer for UNIT 3',
      isFirstTurn: false,
    });

    expect(stdPrompt).toContain('EXHAUSTIVE STANDARD ANSWER MANDATE');
    expect(stdPrompt).toContain('1.1.1 Many-to-One vs Many-to-Many [T]');
    expect(stdPrompt).toContain('2.1 Semaphores & Dining Philosophers [C]');
    expect(stdPrompt).toContain('NO MATTER HOW LONG');
    expect(stdPrompt).toContain('Notes/Unit-3.pdf');
    expect(stdPrompt).toContain('MustNotes/unit3_threads.pdf');
    expect(stdPrompt).not.toContain('Read AT MOST 1');
    expect(stdPrompt).not.toContain('DELTA UPDATE');
  });
});
