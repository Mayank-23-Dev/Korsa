import type {
  ExamMarkTier,
  MentorMode,
  SourceIndex,
  StudyActivityMode,
  StudyTopicNode,
} from '@/types/study';
import { formatRoadmapForPrompt } from '@/utils/roadmapUtils';

export type SyllabusMapperPhase = 'initial' | 'next-unit' | 'roadmap';

export interface SyllabusMappingProgress {
  detectedUnitCount?: number;
  detectedUnitList?: string;
  completedUnitNumbers: number[];
  nextUnitNumber: number;
}

interface PromptContextOptions {
  projectName: string;
  selectedPaths: string[];
  pyqPaths?: string[];
  sourceIndex: SourceIndex | null;
  mentorMode: MentorMode;
  studyMode?: StudyActivityMode;
  pyqMarks?: ExamMarkTier;
  activeTopic: StudyTopicNode | null;
  roadmap?: StudyTopicNode[];
  threadTitle?: string;
  focusedRelPaths?: string[];
  hasConversationId?: boolean;
  hasRoadmapAlready?: boolean;
  tokenSaver?: boolean;
  syllabusMapperPhase?: SyllabusMapperPhase;
  syllabusProgress?: SyllabusMappingProgress;
  exhaustiveStandardAnswer?: boolean;
  userMessage: string;
  isFirstTurn: boolean;
}

export function collectSubtreeTitles(node: StudyTopicNode): string[] {
  const titles: string[] = [node.title];
  for (const child of node.children ?? []) {
    titles.push(...collectSubtreeTitles(child));
  }
  return titles;
}

export function formatTargetSubtreeOutline(node: StudyTopicNode, depth = 0): string {
  const indent = '  '.repeat(depth);
  const lines = [`${indent}- (${node.level}) ${node.title}`];
  for (const child of node.children ?? []) {
    lines.push(formatTargetSubtreeOutline(child, depth + 1));
  }
  return lines.join('\n');
}

export const SYLLABUS_MAPPER_PROMPT = `ROLE
You are an exam-focused syllabus mapper. You work for any subject and any university or board. Use my uploaded sources as the main base.

STEP 0: DETECT (do this silently first, then print a 4-line summary)
Read all sources. Find the syllabus document (a file or section named syllabus, course outline, curriculum, scheme or similar). From it, detect:
1. Subject name and code
2. University, board or exam pattern (for example AKTU, VTU, GATE, CBSE, university semester exam). If not stated, write "not stated".
3. Number of units, in the syllabus order, with their exact titles
4. Exam style hints from the sources (marks per question, numerical vs theory weight, previous year questions)
Print them like this, then continue:
Subject: ... | Exam pattern: ... | Units found: N | Style: ...
If you cannot find a syllabus, do not guess. Build the units from the headings and structure of my notes, and say so in the summary line.

UNIT COUNT (decide this yourself, never assume)
- The number of units is not fixed. It can be 3, 4, 5, 6, 8 or any other number. Count what the syllabus actually lists.
- Units may be called Unit, Module, Chapter, Part, Section or numbered I, II, III or 1, 2, 3. Treat them all as units.
- If the syllabus has sub-parts inside one unit (for example Unit 3: Part A and Part B), keep them inside that one unit. Do not split them into separate units.
- If my notes have more or fewer divisions than the syllabus, follow the syllabus. Place the extra note sections in the closest unit.
- If two or more sources disagree on the unit count, use the official syllabus document. Mention the difference in the summary line.
- Print the full numbered list of unit titles in the detection summary, so I can check the count. Then continue.
- Use the detected count everywhere: every unit from Unit 1 to Unit N, and the roadmap steps must all follow the real unit count.

GOAL
Give me the COMPLETE topic tree of the whole subject: topics, subtopics and sub-subtopics. Nothing important may be missing, even a tiny point that can fetch 1 or 2 marks. Then give me a topic-wise study roadmap.

HOW TO WORK
1. Build the tree from my sources. Follow the unit titles and order of the syllabus. Cover every unit and every topic named in the syllabus, even if my notes do not cover it.
2. Merge duplicates. If the same topic appears in several sources, notes or units, list it ONCE in the best unit with all its sub-points combined. Never list a topic twice anywhere in the answer, including the roadmap.
3. Build your own GAP CHECKLIST: think of what a standard textbook for this subject at this level would cover, plus what is usually asked in exams of this pattern (definitions, types, algorithms, formulas, derivations, comparisons, diagrams, case studies, numerical types, applications, advantages and disadvantages). Compare it with my sources. For every item that is missing or only mentioned in passing in my sources, still add it in the right place of the tree and tag it [NOT IN SOURCES]. Only name the topic and its short sub-points. Do not explain it.
4. Do not invent content for topics that are in my sources. Do not add topics that are outside the syllabus or outside the level of this course.

NUMBERING AND STRUCTURE (strict)
- Group by the units you detected. Heading: UNIT 1: <title from syllabus>
- Number every level:
  Topic: 1. , 2. , 3. ...
  Subtopic: 1.1 , 1.2 , 1.3 ...
  Sub-subtopic: 1.1.1 , 1.1.2 ...
- Numbering restarts inside each unit.
- Each line is a short label (3 to 10 words). No paragraphs. No definitions.
- Add tags only where they apply:
  [N] = numerical or calculation question possible
  [D] = diagram usually asked
  [T] = table or comparison usually asked
  [C] = code, program, circuit, pseudocode or algorithm usually asked
  [P] = proof, derivation or theorem usually asked
  [NOT IN SOURCES] = missing or very thin in my sources
- Include every: definition, type, classification, law, theorem, formula, algorithm, method, condition, advantage, disadvantage, comparison, example, case study, application, diagram and numerical type that can be asked.

OUTPUT MODE (all units and roadmap in ONE complete reply)
- Output EVERYTHING in ONE single response — do NOT stop at Unit 1 and do NOT ask the user to "Say NEXT" or "Say ROADMAP".
- Output in this exact order:
  1. STEP 0 detection summary ("Subject: ... | Exam pattern: ... | Units found: N | Style: ...") and the full numbered list of all N unit titles.
  2. ALL N units from UNIT 1 through UNIT N in exact syllabus order. At the end of each unit add one line: "Missing from sources in this unit:" followed by its [NOT IN SOURCES] topics.
  3. The complete ROADMAP study table across all N units.
- Do not shorten later units. Every unit from Unit 1 to Unit N must have the exact same depth.

ROADMAP
Give a topic-wise study roadmap as a table with these columns: Step, Topics (use the tree numbers, for example "Unit 2: 3.1 to 3.4"), Why this order, What to practise (numerical types, diagrams, algorithms, derivations to write), Time needed (Light, Medium, Heavy).
- Order by dependency (what must be learned before what), then by marks and difficulty.
- Put numerical-heavy or derivation-heavy topics in their own early steps.
- Add a final step for all [NOT IN SOURCES] topics, then previous-year-question practice.
- Each topic appears in exactly one step. No repeats.

FINAL CHECK (before reply)
- All N units (Unit 1 through Unit N) and the ROADMAP table are included in this single response.
- The unit count matches the syllabus, and the unit list matches what I was shown at the start.
- No topic or subtopic appears twice.
- Every line is numbered in the 1. / 1.1 / 1.1.1 style.
- Every topic named in the syllabus is present.
- Nothing from my sources is skipped.`;

const SYLLABUS_MAPPER_SIDEBAR_SYNC_NOTE = `APP SIDEBAR SYNC & FULL-CONTEXT COVERAGE (REQUIRED):
- You MUST inspect EVERY relevant file listed in SOURCE CONTEXT (syllabus, all unit notes, question banks, practice sheets, and PYQ papers) — NEVER stop after reading only a few files. Structure everything in the selected context per the prompt above.
- After printing ALL N units and the ROADMAP table, append ONE complete [[ROADMAP]]...[[/ROADMAP]] JSON array containing EVERY SINGLE UNIT from UNIT 1 through UNIT N (levels: "unit" -> "topic" -> "subtopic" -> "subsubtopic", keeping the exact numbered titles & tags) so the app's Roadmap sidebar populates all N units at once:
[[ROADMAP]]
[
  {"title":"UNIT 1: <title>","level":"unit","children":[{"title":"1. <Topic>","level":"topic","children":[{"title":"1.1 <Subtopic>","level":"subtopic","children":[{"title":"1.1.1 <Sub-subtopic>","level":"subsubtopic","children":[]}]}]}]},
  {"title":"UNIT N: <title>","level":"unit","children":[...]}
]
[[/ROADMAP]]
- CRITICAL: Do NOT put only Unit 1 inside [[ROADMAP]]...[[/ROADMAP]] — include ALL N units in that JSON array!
- Do NOT wrap the visible topic tree in [[STANDARD_ANSWER]] tags.`;

const SYLLABUS_MAPPER_ROADMAP_RULES = `ROADMAP (when I say ROADMAP)
Give a topic-wise study roadmap as a table with these columns: Step, Topics (use the tree numbers, for example "Unit 2: 3.1 to 3.4"), Why this order, What to practise (numerical types, diagrams, algorithms, derivations to write), Time needed (Light, Medium, Heavy).
- Order by dependency (what must be learned before what), then by marks and difficulty.
- Put numerical-heavy or derivation-heavy topics in their own early steps.
- Add a final step for all [NOT IN SOURCES] topics, then previous-year-question practice.
- Each topic appears in exactly one step. No repeats.

FINAL CHECK (before reply)
- The unit count matches the syllabus, and the unit list matches what I was shown at the start.
- No topic or subtopic appears twice.
- Every topic named in the syllabus is present across the steps.
- Nothing from my sources is skipped.
- Do NOT emit [[STANDARD_ANSWER]] tags.`;

export function isSyllabusMapperSessionActive(
  messages: Array<{ role: string; content: string }>,
): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant' || !m.content?.trim()) continue;
    const text = m.content;
    return (
      /Say\s+NEXT\s+for\s+Unit\b/i.test(text) ||
      /Missing\s+from\s+sources\s+in\s+this\s+unit:/i.test(text) ||
      /(?:wait(?:ing)?\s+(?:for\s+)?(?:you\s+to\s+say\s+)?["'`]?ROADMAP["'`]?|\bsay\s+["'`]?ROADMAP["'`]?\b)/i.test(
        text,
      )
    );
  }
  return false;
}

export function detectSyllabusMapperContinuation(
  messages: Array<{ role: string; content: string }>,
  userMessage: string,
): SyllabusMapperPhase | undefined {
  if (!isSyllabusMapperSessionActive(messages)) return undefined;
  if (/^\s*(?:(?:give|show|build|generate)\s+(?:me\s+)?(?:the\s+)?)?roadmap\b/i.test(userMessage)) {
    return 'roadmap';
  }
  if (/^\s*(?:next(?:\s+unit)?|continue|proceed|unit\s*\d+)\b/i.test(userMessage)) {
    return 'next-unit';
  }
  return undefined;
}

/**
 * Extracts detected unit count, unit list, and already-completed unit numbers
 * from the active Syllabus Mapper run in `messages`.
 */
export function extractSyllabusMappingProgress(
  messages: Array<{ role: string; content: string }>,
): SyllabusMappingProgress {
  let startIdx = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && /Subject:.*\|\s*Units\s+found:\s*\d+/i.test(m.content || '')) {
      startIdx = i;
      break;
    }
  }

  let detectedUnitCount: number | undefined;
  let detectedUnitList: string | undefined;
  const unitSet = new Set<number>();

  for (let i = startIdx; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant' || !m.content) continue;
    const text = m.content;

    const countMatch = text.match(/Units\s+found:\s*(\d+)/i);
    if (countMatch) {
      const parsed = Number(countMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) detectedUnitCount = parsed;
    }

    if (!detectedUnitList && countMatch) {
      const afterSummary = text.slice(text.indexOf(countMatch[0]) + countMatch[0].length);
      const beforeUnit1 = afterSummary.split(/^(?:#{1,4}\s*)?UNIT\s+1\s*[:.\-–]/im)[0] ?? '';
      const listLines = beforeUnit1
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^\d+[.)]\s+\S+/.test(l));
      if (listLines.length > 0) {
        detectedUnitList = listLines.join('\n');
      }
    }

    for (const um of text.matchAll(/^(?:#{1,4}\s*)?UNIT\s+(\d+)\s*[:.\-–]/gim)) {
      const uNum = Number(um[1]);
      if (Number.isFinite(uNum) && uNum > 0) unitSet.add(uNum);
    }
  }

  const completedUnitNumbers = Array.from(unitSet).sort((a, b) => a - b);
  const highest = completedUnitNumbers.length > 0 ? completedUnitNumbers[completedUnitNumbers.length - 1] : 0;
  return {
    detectedUnitCount,
    detectedUnitList,
    completedUnitNumbers,
    nextUnitNumber: highest + 1,
  };
}

/**
 * Determines the next automatic command ('NEXT' or 'ROADMAP') when the AI button
 * auto-chains through all detected syllabus units. Returns null when complete.
 */
export function detectAutoSyllabusNextStep(
  lastAssistantText: string,
  messages: Array<{ role: string; content: string }>,
): 'NEXT' | 'ROADMAP' | null {
  const text = (lastAssistantText || '').trim();
  if (!text) return null;

  // Already delivered the final roadmap table
  if (/\|\s*Step\s*\|\s*Topics\s*\|/i.test(text)) {
    return null;
  }

  if (
    /(?:All\s+\d+\s+units\s+done|\bsay\s+["'`]?ROADMAP["'`]?|wait(?:ing)?\s+(?:for\s+)?(?:you\s+to\s+say\s+)?["'`]?ROADMAP["'`]?)/i.test(
      text,
    )
  ) {
    return 'ROADMAP';
  }

  if (/(?:Say|Type|Reply)\s+["'`]?NEXT["'`]?(?:\s+for\s+Unit\s+\d+)?/i.test(text)) {
    return 'NEXT';
  }

  const progress = extractSyllabusMappingProgress(messages);
  if (progress.detectedUnitCount && progress.completedUnitNumbers.length > 0) {
    const highest = progress.completedUnitNumbers[progress.completedUnitNumbers.length - 1];
    if (highest < progress.detectedUnitCount) return 'NEXT';
    return 'ROADMAP';
  }

  return null;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'about',
  'this',
  'that',
  'what',
  'how',
  'why',
  'can',
  'you',
  'please',
  'revision',
  'revising',
  'study',
  'chat',
  'notes',
  'part',
  'pdf',
  'ppt',
  'pptx',
]);

function extractKeywords(...texts: Array<string | undefined>): string[] {
  const joined = texts.filter(Boolean).join(' ').toLowerCase();
  const raw = joined.match(/[a-z0-9]+/g) ?? [];
  const expanded = new Set<string>();
  for (const tok of raw) {
    if (tok.length >= 3 && !STOP_WORDS.has(tok)) expanded.add(tok);
  }
  // Normalize unit numbers like "unit 3", "unit-3", "u3" -> match unit3 / unit-3 / unit_3 / 3
  const unitMatches = joined.matchAll(/unit[\s_-]*([0-9ivx]+)/gi);
  for (const m of unitMatches) {
    const u = m[1].toLowerCase();
    expanded.add(`unit${u}`);
    expanded.add(`unit-${u}`);
    expanded.add(`unit_${u}`);
    expanded.add(`unit ${u}`);
  }
  return Array.from(expanded);
}

/**
 * Selects only the most topic-relevant checked files when Token Saver is active
 * so the mentor doesn't waste tens of thousands of tokens scanning unrelated units.
 */
export function selectRelevantPaths(
  selectedPaths: string[],
  sourceIndex: SourceIndex | null,
  opts: {
    activeTopic?: StudyTopicNode | null;
    threadTitle?: string;
    userMessage?: string;
    focusedRelPaths?: string[];
    isPyqMode?: boolean;
    pyqPaths?: string[];
    isFirstTurn?: boolean;
    maxFiles?: number;
  },
): { paths: string[]; filteredOutCount: number } {
  const cap = opts.maxFiles ?? 7;
  if (selectedPaths.length <= cap) {
    return { paths: selectedPaths, filteredOutCount: 0 };
  }

  const keywords = extractKeywords(
    ...(opts.activeTopic ? collectSubtreeTitles(opts.activeTopic) : []),
    opts.threadTitle,
    opts.userMessage,
  );
  if (keywords.length === 0 && (!opts.focusedRelPaths || opts.focusedRelPaths.length === 0)) {
    return { paths: selectedPaths, filteredOutCount: 0 };
  }

  const focusedSet = new Set((opts.focusedRelPaths ?? []).map((p) => p.toLowerCase()));
  const pyqSet = new Set((opts.pyqPaths ?? []).map((p) => p.toLowerCase()));
  const indexByPath = new Map(
    (sourceIndex?.files ?? []).map((f) => [f.relPath.toLowerCase(), f]),
  );

  const scored = selectedPaths.map((relPath) => {
    const low = relPath.toLowerCase();
    const indexed = indexByPath.get(low);
    const headingsText = indexed
      ? indexed.headings.map((h) => h.title).join(' ').toLowerCase()
      : '';
    const ocrText = indexed?.ocrText?.toLowerCase() ?? '';
    const searchable = `${low} ${headingsText} ${ocrText}`;

    let score = 0;
    if (focusedSet.has(low)) score += 100;
    if (opts.isFirstTurn && /syllabus/i.test(low)) score += 20;
    if (opts.isPyqMode && (pyqSet.has(low) || /pyq|question|paper|exam/i.test(low))) score += 25;

    for (const kw of keywords) {
      if (low.includes(kw)) score += 12;
      else if (headingsText.includes(kw)) score += 7;
      else if (searchable.includes(kw)) score += 3;
    }

    return { relPath, score };
  });

  const matching = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  if (matching.length === 0) {
    return { paths: selectedPaths, filteredOutCount: 0 };
  }

  const picked = matching.slice(0, cap).map((m) => m.relPath);
  return {
    paths: picked,
    filteredOutCount: Math.max(0, selectedPaths.length - picked.length),
  };
}

function summarizeSelectedContext(
  selectedPaths: string[],
  pyqPaths: string[],
  sourceIndex: SourceIndex | null,
  options?: {
    compactDeltaOnly?: boolean;
    filteredOutCount?: number;
    totalSelectedCount?: number;
    tokenSaver?: boolean;
    maxFileLines?: number;
    includeAllSources?: boolean;
  },
): string {
  if (selectedPaths.length === 0) {
    return 'No specific files are checked yet. Ask the student to check relevant files/folders in the Source Tree, or scan the project root broadly if needed.';
  }

  const compact = Boolean(options?.compactDeltaOnly);
  const includeAllSources = Boolean(options?.includeAllSources);
  const tokenSaver = includeAllSources ? false : (options?.tokenSaver ?? true);
  const maxFileLines = includeAllSources
    ? Math.max(selectedPaths.length, 200)
    : (options?.maxFileLines ?? 35);
  const selectedSet = new Set(selectedPaths.map((p) => p.toLowerCase()));
  const pyqSet = new Set(pyqPaths.map((p) => p.toLowerCase()));
  const fileLines: string[] = [];
  const diagramLines: string[] = [];
  const ocrSnippets: string[] = [];

  if (sourceIndex) {
    const seenIndexed = new Set<string>();
    for (const f of sourceIndex.files) {
      const low = f.relPath.toLowerCase();
      if (!selectedSet.has(low)) continue;
      seenIndexed.add(low);
      const isPyq = pyqSet.has(low) || /pyq|question|paper|20\d{2}/i.test(f.relPath);
      const headingLimit = compact ? 3 : includeAllSources ? 25 : tokenSaver ? 10 : 6;
      const topHeadings = f.headings
        .slice(0, headingLimit)
        .map((h) => (h.page ? `${h.title} (p.${h.page})` : h.title));
      fileLines.push(
        `- ${f.relPath}${isPyq ? ' [PYQ]' : ''} [${f.pageCount}p]${topHeadings.length ? ` | Headings: ${topHeadings.join('; ')}` : ''}`,
      );
      if (!compact && f.ocrText) {
        ocrSnippets.push(`- ${f.relPath} (OCR): ${f.ocrText.slice(0, includeAllSources ? 400 : 220)}`);
      }
    }

    // Ensure selected files not yet present in sourceIndex are still listed in context
    for (const relPath of selectedPaths) {
      const low = relPath.toLowerCase();
      if (seenIndexed.has(low)) continue;
      const isPyq = pyqSet.has(low) || /pyq|question|paper|20\d{2}/i.test(relPath);
      fileLines.push(`- ${relPath}${isPyq ? ' [PYQ]' : ''}`);
    }

    const diagLimit = compact ? 15 : includeAllSources ? 120 : tokenSaver ? 30 : 60;
    for (const d of sourceIndex.diagrams) {
      if (!selectedSet.has(d.file.toLowerCase())) continue;
      const loc = d.page ? String(d.page) : d.line ? `L${d.line}` : '1';
      diagramLines.push(`- file="${d.file}" | loc="${loc}" | label="${d.figLabel}" | caption="${d.caption}"`);
      if (diagramLines.length >= diagLimit) break;
    }
  } else {
    for (const p of selectedPaths.slice(0, compact ? 15 : Math.max(40, maxFileLines))) {
      fileLines.push(`- ${p}`);
    }
  }

  const scopeNote =
    options?.filteredOutCount && options.filteredOutCount > 0
      ? `SMART TOKEN-SAVER FOCUS (${selectedPaths.length} topic-matched of ${options.totalSelectedCount} checked files; prioritized to avoid reading unrelated units):`
      : includeAllSources
        ? `ALL SELECTED SOURCES IN CONTEXT (${selectedPaths.length} files — inspect EVERY relevant syllabus, notes, question bank, practice sheet, and PYQ file below so nothing in context is skipped):`
        : compact
          ? `ACTIVE FILES (${selectedPaths.length} checked — already in session context; inspect only 1 targeted file if a new detail is needed):`
          : `ACTIVE SELECTED CONTEXT FILES (${selectedPaths.length} selected; inspect files selectively using their indexed headings & page numbers):`;

  if (compact) {
    return [
      scopeNote,
      ...fileLines.slice(0, 12),
      fileLines.length > 12 ? `...and ${fileLines.length - 12} more.` : '',
      diagramLines.length > 0
        ? `RELEVANT DIAGRAM REFS (${diagramLines.length}):\n${diagramLines.join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const ocrLimit = includeAllSources ? ocrSnippets.length : 8;
  return [
    scopeNote,
    ...fileLines.slice(0, maxFileLines),
    fileLines.length > maxFileLines ? `...and ${fileLines.length - maxFileLines} more files.` : '',
    '',
    ocrSnippets.length > 0 ? `EXTRACTED OCR TEXT FROM HANDWRITTEN/IMAGE NOTES:\n${ocrSnippets.slice(0, ocrLimit).join('\n')}\n` : '',
    diagramLines.length > 0
      ? `INDEXED DIAGRAMS & FIGURES IN SELECTED SOURCES (use these exact parameters for [[DIAGRAM|...]] links!):\n${diagramLines.join('\n')}`
      : 'No pre-indexed diagram markers in selected files yet (you may still inspect PDFs/Markdown directly).',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildSyllabusMapperPrompt(
  opts: PromptContextOptions,
  phase: SyllabusMapperPhase,
  isResumedDelta: boolean,
): string {
  const contextPacket = summarizeSelectedContext(
    opts.selectedPaths,
    opts.pyqPaths ?? [],
    opts.sourceIndex,
    {
      compactDeltaOnly: false,
      filteredOutCount: 0,
      totalSelectedCount: opts.selectedPaths.length,
      tokenSaver: false,
      maxFileLines: Math.max(opts.selectedPaths.length, 200),
      includeAllSources: true,
    },
  );

  const progressNote = opts.syllabusProgress
    ? [
        opts.syllabusProgress.detectedUnitCount
          ? `DETECTED TOTAL UNITS: ${opts.syllabusProgress.detectedUnitCount}`
          : '',
        opts.syllabusProgress.detectedUnitList
          ? `DETECTED SYLLABUS UNIT LIST:\n${opts.syllabusProgress.detectedUnitList}`
          : '',
        opts.syllabusProgress.completedUnitNumbers.length > 0
          ? `ALREADY OUTPUT UNITS: ${opts.syllabusProgress.completedUnitNumbers.map((n) => `UNIT ${n}`).join(', ')}`
          : '',
        phase === 'next-unit'
          ? `TARGET UNIT FOR THIS TURN: Output ONLY UNIT ${opts.syllabusProgress.nextUnitNumber}${
              opts.syllabusProgress.detectedUnitCount
                ? ` of ${opts.syllabusProgress.detectedUnitCount}`
                : ''
            } (do NOT repeat earlier units).`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  let instructionBlock: string;
  if (phase === 'initial' || !isResumedDelta) {
    const phaseDirective =
      phase === 'initial'
        ? 'CURRENT TURN: Execute STEP 0 (read all selected sources in context, detect the exact syllabus unit count without assuming, print the 4-line summary and full numbered list of unit titles), then output EVERY SINGLE UNIT (UNIT 1 through UNIT N) in full depth with "Missing from sources in this unit: ..." after each unit, then output the complete ROADMAP table across all N units, and end with ONE complete [[ROADMAP]]...[[/ROADMAP]] JSON array containing ALL N units. Do NOT stop at Unit 1.'
        : phase === 'next-unit'
          ? `CURRENT TURN: Output ONLY UNIT ${opts.syllabusProgress?.nextUnitNumber ?? '<NEXT>'} in full depth (never shorten later units), keeping the exact 1. / 1.1 / 1.1.1 numbering, short 3-10 word labels, tags, "Missing from sources in this unit: ...", either "Say NEXT for Unit ${(opts.syllabusProgress?.nextUnitNumber ?? 1) + 1}" or "All N units done. Say ROADMAP." and wait if this is the last unit, and the [[ROADMAP]]...[[/ROADMAP]] JSON block for this unit.`
          : 'CURRENT TURN: Output ONLY the complete topic-wise study ROADMAP table across all detected units following the exact ROADMAP rules above (no repeats, dependency/marks/difficulty order, numerical/derivation early steps, final step for [NOT IN SOURCES] topics + PYQ practice).';

    instructionBlock = `COURSE / PROJECT: "${opts.projectName}"

${SYLLABUS_MAPPER_PROMPT}

${SYLLABUS_MAPPER_SIDEBAR_SYNC_NOTE}

${progressNote ? `${progressNote}\n\n` : ''}${phaseDirective}`;
  } else if (phase === 'roadmap') {
    instructionBlock = `[SYLLABUS MAPPER — FINAL ROADMAP PHASE]
${progressNote ? `${progressNote}\n\n` : ''}${SYLLABUS_MAPPER_ROADMAP_RULES}`;
  } else {
    instructionBlock = `[SYLLABUS MAPPER — NEXT UNIT CONTINUATION]
${progressNote ? `${progressNote}\n\n` : ''}Continue with ONLY UNIT ${opts.syllabusProgress?.nextUnitNumber ?? '<NEXT>'} from the detected unit list at the exact same depth as Unit 1.
- Inspect EVERY relevant source in SOURCE CONTEXT for this unit (syllabus, notes, question banks, practice sheets, PYQs) so nothing from the context is skipped.
- Follow the exact syllabus order and merge duplicates; add missing standard-textbook/exam items tagged [NOT IN SOURCES] using your GAP CHECKLIST.
- Strict numbering restarting inside this unit: Heading "UNIT <K>: <title from syllabus>", Topic "1. ", Subtopic "1.1 ", Sub-subtopic "1.1.1 ".
- Short labels (3 to 10 words), no paragraphs, no definitions, no [[STANDARD_ANSWER]] tags.
- Apply tags only where applicable: [N], [D], [T], [C], [P], [NOT IN SOURCES].
- End with "Missing from sources in this unit:" followed by its [NOT IN SOURCES] topics, then "Say NEXT for Unit <K+1>" (or "All N units done. Say ROADMAP." and wait if this is the last unit).
- Append ONE [[ROADMAP]]...[[/ROADMAP]] JSON block for ONLY this unit so the Roadmap sidebar updates.`;
  }

  return `${instructionBlock}

--- SOURCE CONTEXT ---
${contextPacket}
--- END SOURCE CONTEXT ---

STUDENT MESSAGE:
${opts.userMessage}`;
}

export function buildSocraticMentorPrompt(opts: PromptContextOptions): string {
  const studyMode = opts.studyMode ?? 'socratic';
  const pyqMarks = opts.pyqMarks ?? '5';
  const tokenSaver = opts.tokenSaver ?? true;
  const isResumedDelta = tokenSaver && !opts.isFirstTurn && Boolean(opts.hasConversationId);

  if (opts.syllabusMapperPhase) {
    return buildSyllabusMapperPrompt(opts, opts.syllabusMapperPhase, isResumedDelta);
  }

  const modeRule =
    opts.mentorMode === 'strict-socratic'
      ? `STANDARD ANSWER POLICY (STRICT SOCRATIC):
- NEVER give the complete standard answer, derivation, or full solution immediately unless the student asks for the standard answer explicitly.
- Wait until the student attempts/derives it OR explicitly says "give me the standard answer" / "reveal answer" / "show solution".
- When the student DOES derive it or explicitly requests it, output the verified textbook/exam answer inside:
[[STANDARD_ANSWER]]
...full formal definition, step-by-step derivation/working, and exam key points...
[[/STANDARD_ANSWER]]`
      : `STANDARD ANSWER POLICY (AUTO ANSWER / TOPIC-BY-TOPIC STUDY):
- Do NOT block or stall the student with diagnostic gatekeeping questions when they ask to learn a topic, request topic-by-topic revision, click Standard Answer, or say "done" / "next".
- Whenever the student asks about a topic, says "done"/"next" to advance to the next roadmap topic, or requests an answer, IMMEDIATELY deliver clear intuitive teaching PLUS the complete exam-ready answer inside:
[[STANDARD_ANSWER]]
...full formal definition, step-by-step derivation/working, and exam key points...
[[/STANDARD_ANSWER]]
- Optionally end with ONE short 1-line Quick Check question or "Say done when ready for <next roadmap topic>", WITHOUT withholding the standard answer.`;

  let activityInstructions = '';
  if (studyMode === 'pyq-grader') {
    activityInstructions = `
ACTIVITY MODE: PYQ & EXAM GRADER (${pyqMarks}-MARK QUESTION):
- Act as a strict university examiner (AKTU / B.Tech standard).
- If the student asks for a question or hasn't answered yet, pick a high-yield ${pyqMarks}-mark question from the [PYQ] files or core unit notes and ask them to write their answer (mentioning time budget & expected structure).
- When the student submits an answer, grade it strictly out of ${pyqMarks} marks (**Score: X/${pyqMarks}**), list exact **Strengths**, **Missing Keywords / Steps / Diagrams**, and provide the full model marking-scheme answer inside [[STANDARD_ANSWER]]...[[/STANDARD_ANSWER]].`;
  } else if (studyMode === 'viva') {
    activityInstructions = `
ACTIVITY MODE: ORAL VIVA / RAPID FIRE:
- Ask crisp, probing 1-2 sentence viva questions one at a time testing "why" and edge cases.
- Keep responses tight and conversational. Optionally emit [[FLASHCARDS]][{"front":"...","back":"...","topic":"..."}][[/FLASHCARDS]] when asked to generate flashcards.`;
  }

  const exhaustiveStd = Boolean(opts.exhaustiveStandardAnswer && opts.activeTopic);
  const tokenEfficiencyRule = tokenSaver
    ? `7. TOKEN & TOOL EFFICIENCY (CRITICAL — DO NOT REDUCE TEACHING QUALITY):
   - Use the indexed headings + page numbers below first before reading files on disk.
   - ${
     exhaustiveStd
       ? 'Inspect ALL relevant selected source files needed so every single topic, subtopic, and sub-subtopic in the target subtree is covered thoroughly from context.'
       : 'Read AT MOST 1 best-matching PDF/note file for the current question (or only specific lines/pages needed). Never read multiple redundant PDFs covering the same unit in parallel unless a concept/formula is missing from the first file.'
   }
   - ${
     opts.hasRoadmapAlready
       ? 'A Topic Roadmap is ALREADY loaded in the sidebar. Do NOT regenerate a huge [[ROADMAP]] JSON block unless the student asks to add/rebuild topics.'
       : 'Emit a compact [[ROADMAP]] only for the requested unit/topic scope.'
   }
   - Keep Socratic guiding replies focused and concise (no filler preambles); reserve exhaustive prose for [[STANDARD_ANSWER]].`
    : '';

  const roadmapOutline = formatRoadmapForPrompt(opts.roadmap ?? [], opts.activeTopic?.id, isResumedDelta ? 35 : 70);
  const roadmapSection = roadmapOutline
    ? `\nACTIVE STUDY ROADMAP (YOU MUST FOLLOW THIS EXACT SECTION SEQUENCE):\n${roadmapOutline}\n`
    : '';

  const targetSubtreeOutline = exhaustiveStd && opts.activeTopic ? formatTargetSubtreeOutline(opts.activeTopic) : '';
  const exhaustiveStdDirective = exhaustiveStd && opts.activeTopic
    ? `\nEXHAUSTIVE STANDARD ANSWER MANDATE (CLICKED "STD" ON ${opts.activeTopic.level.toUpperCase()}: "${opts.activeTopic.title}"):
- Deliver ONE complete, exhaustive, exam-ready answer inside [[STANDARD_ANSWER]]...[[/STANDARD_ANSWER]] strictly grounded in the selected source context.
- You MUST cover EVERY SINGLE nested item in the target hierarchy below—every topic, every subtopic, and every sub-subtopic—in full depth, NO MATTER HOW LONG the response becomes:
${targetSubtreeOutline}
- STRICT COMPLETENESS RULES:
  1. Create a dedicated, clearly numbered/headed section inside [[STANDARD_ANSWER]] for EVERY item listed above (unit -> topic -> subtopic -> sub-subtopic), in exact hierarchical order.
  2. NEVER summarize, skip, merge away, or use "etc." / "similarly" / "covered briefly" to shorten later topics, subtopics, or sub-subtopics. Give EVERY leaf and sub-item its own complete, self-contained detailed answer.
  3. For EACH item (as applicable from context & tags): include formal definition, full explanation/mechanism, step-by-step derivations/proofs in $$...$$ display math, key formulas, solved numerical examples/types (Given / Formula / Step-by-step Calculation / Final Answer), comparison tables, algorithms/code/circuits, advantages/disadvantages/applications, exam key points, and relevant [[DIAGRAM|...]] tags on standalone lines.
  4. Inspect all relevant selected source files (notes, textbook PDFs, PYQs) so nothing from the context is missed. If a nested item is tagged [NOT IN SOURCES] or absent from the selected sources, explicitly note "(Not detailed in selected sources)" and still provide complete standard exam-level coverage for that item.\n`
    : '';

  const systemBlock = opts.isFirstTurn || !isResumedDelta || exhaustiveStd
    ? `You are my dedicated Academic Course & Exam Socratic Mentor for "${opts.projectName}".

CORE RULES:
1. ${
      opts.mentorMode === 'strict-socratic'
        ? 'Never dump a full textbook answer before checking my intuition, unless I explicitly ask for the standard answer.'
        : 'Follow my requested pacing (topic-by-topic or question-by-question) directly without forcing a quiz before teaching unless Strict Socratic mode is requested.'
    }
2. STRICTLY FOLLOW THE ACTIVE ROADMAP ABOVE:
   - Never skip sections or invent arbitrary "Topic 1 / Topic 2" numbering that ignores the Roadmap hierarchy!
   - Work sequentially through the Roadmap (Unit -> Topic -> Sub-topic -> Sub-sub-topic).
   - When I say "done" or "next", automatically mark the completed section derived and move to the NEXT [TODO] section in the Roadmap above.
   - Emit status progress markers on their own lines so the UI tracks my progress automatically:
     [[ROADMAP_ACTIVE|Exact Node Title Currently Teaching]]
     [[ROADMAP_DERIVED|Exact Node Title Just Finished]] (only when moving past/finishing a node)
   - ${
     opts.hasRoadmapAlready
       ? 'Do NOT overwrite the existing Roadmap unless I ask to rebuild it.'
       : 'When I introduce a new unit/topic with no Roadmap yet, emit ONE structured JSON roadmap block inside [[ROADMAP]]...[[/ROADMAP]].'
   }
3. Adaptive teaching flow:
   - If I am in Strict Socratic mode, ask for intuition first and give one targeted hint at a time.
   - If I am in Auto Answer mode, explain clearly, cover sub-topics cleanly, emit [[STANDARD_ANSWER]]...[[/STANDARD_ANSWER]], and check understanding briefly at the end.
   - Always surface high-yield exam edge cases & mark weights (${pyqMarks}-mark depth when relevant).
4. DIAGRAM & PDF DEEP-LINKING (CRITICAL):
   Whenever a concept, state machine, architecture, or derivation has a matching figure/diagram in the indexed source files below, place a clickable diagram tag on its OWN standalone line (never at the end of a bullet sentence):
   [[DIAGRAM|relative/file/path.pdf|pageNumber|figLabel|Short Descriptive Caption]]
   (For Markdown lines use L123 as pageNumber, e.g. [[DIAGRAM|notes.md|L45|FIG 2|Memory Layout]]).
   Never invent a file path or page number — only cite paths and pages you observed in the Source Index or by reading the files!
5. MATHEMATICAL, DERIVATION & SOLVED NUMERICAL FORMATTING (CRITICAL FOR READABILITY):
   - Use single-dollar inline math ($ ... $) ONLY for short symbols/values inside text (e.g. $R_{T1} = 10\\text{ k}\\Omega$, $T_1 = 298\\text{ K}$).
   - ALWAYS put key formulas, derivations, and numerical calculations inside centered display math blocks ($$ ... $$ on their own lines, or $$\\begin{aligned} ... \\end{aligned}$$ with max ONE step per line).
   - NEVER cram multi-step equations or \\implies chains inline into a single wrapped paragraph or bullet!
   - Format every **Solved Numerical / Math Question Solution** cleanly with spacious structure:
     - **Given:** bullet list of known values + unit conversions
     - **Formula:** dedicated $$ ... $$ block
     - **Step-by-step Calculation:** separate clean lines or aligned equation block (substitution -> simplification -> numeric evaluation)
     - **Result highlight:** > **Final Answer:** $...$ (with units)
6. ${modeRule}
${tokenEfficiencyRule}
${activityInstructions}
`
    : `[DELTA UPDATE | MODE: ${studyMode.toUpperCase()}${studyMode === 'pyq-grader' ? ` (${pyqMarks}M)` : ''} | ${opts.mentorMode === 'strict-socratic' ? 'Strict Socratic — ask intuition before standard answer unless requested' : 'Auto Ans — deliver [[STANDARD_ANSWER]] directly following exact Roadmap sequence; when user says done/next, emit [[ROADMAP_DERIVED|<finished>]] and [[ROADMAP_ACTIVE|<next>]] and teach next TODO Roadmap item'} | Format math/numericals cleanly with Given / Formula $$...$$ / Step-by-step aligned calculation / > **Final Answer:** and keep [[DIAGRAM|...]] on its own line${tokenSaver ? ' | Token-Saver: inspect <=1 file only if needed; skip duplicate [[ROADMAP]]' : ''}]${activityInstructions}`;

  const activeTopicLine = opts.activeTopic
    ? `\nACTIVE FOCUS NODE: (${opts.activeTopic.level}) ${opts.activeTopic.title}\n`
    : '';

  const scopedSelection = tokenSaver
    ? selectRelevantPaths(opts.selectedPaths, opts.sourceIndex, {
        activeTopic: opts.activeTopic,
        threadTitle: opts.threadTitle,
        userMessage: opts.userMessage,
        focusedRelPaths: opts.focusedRelPaths,
        isPyqMode: studyMode === 'pyq-grader',
        pyqPaths: opts.pyqPaths,
        isFirstTurn: opts.isFirstTurn,
        maxFiles: exhaustiveStd ? 25 : 7,
      })
    : { paths: opts.selectedPaths, filteredOutCount: 0 };

  const contextPacket = summarizeSelectedContext(
    scopedSelection.paths,
    opts.pyqPaths ?? [],
    opts.sourceIndex,
    {
      compactDeltaOnly: exhaustiveStd ? false : isResumedDelta,
      filteredOutCount: scopedSelection.filteredOutCount,
      totalSelectedCount: opts.selectedPaths.length,
      tokenSaver,
      maxFileLines: exhaustiveStd ? 60 : 35,
    },
  );

  return `${systemBlock}
${activeTopicLine}${exhaustiveStdDirective}${roadmapSection}
--- SOURCE CONTEXT ---
${contextPacket}
--- END SOURCE CONTEXT ---

STUDENT MESSAGE:
${opts.userMessage}`;
}
