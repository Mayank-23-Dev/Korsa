import type {
  ExamMarkTier,
  MentorMode,
  SourceIndex,
  StudyActivityMode,
  StudyTopicNode,
} from '@/types/study';
import { formatRoadmapForPrompt } from '@/utils/roadmapUtils';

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
  userMessage: string;
  isFirstTurn: boolean;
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
    opts.activeTopic?.title,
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
  },
): string {
  if (selectedPaths.length === 0) {
    return 'No specific files are checked yet. Ask the student to check relevant files/folders in the Source Tree, or scan the project root broadly if needed.';
  }

  const compact = Boolean(options?.compactDeltaOnly);
  const tokenSaver = options?.tokenSaver ?? true;
  const selectedSet = new Set(selectedPaths.map((p) => p.toLowerCase()));
  const pyqSet = new Set(pyqPaths.map((p) => p.toLowerCase()));
  const fileLines: string[] = [];
  const diagramLines: string[] = [];
  const ocrSnippets: string[] = [];

  if (sourceIndex) {
    for (const f of sourceIndex.files) {
      if (!selectedSet.has(f.relPath.toLowerCase())) continue;
      const isPyq = pyqSet.has(f.relPath.toLowerCase()) || /pyq|question|paper|20\d{2}/i.test(f.relPath);
      const headingLimit = compact ? 3 : tokenSaver ? 10 : 6;
      const topHeadings = f.headings
        .slice(0, headingLimit)
        .map((h) => (h.page ? `${h.title} (p.${h.page})` : h.title));
      fileLines.push(
        `- ${f.relPath}${isPyq ? ' [PYQ]' : ''} [${f.pageCount}p]${topHeadings.length ? ` | Headings: ${topHeadings.join('; ')}` : ''}`,
      );
      if (!compact && f.ocrText) {
        ocrSnippets.push(`- ${f.relPath} (OCR): ${f.ocrText.slice(0, 220)}`);
      }
    }

    const diagLimit = compact ? 15 : tokenSaver ? 30 : 60;
    for (const d of sourceIndex.diagrams) {
      if (!selectedSet.has(d.file.toLowerCase())) continue;
      const loc = d.page ? String(d.page) : d.line ? `L${d.line}` : '1';
      diagramLines.push(`- file="${d.file}" | loc="${loc}" | label="${d.figLabel}" | caption="${d.caption}"`);
      if (diagramLines.length >= diagLimit) break;
    }
  } else {
    for (const p of selectedPaths.slice(0, compact ? 15 : 40)) {
      fileLines.push(`- ${p}`);
    }
  }

  const scopeNote =
    options?.filteredOutCount && options.filteredOutCount > 0
      ? `SMART TOKEN-SAVER FOCUS (${selectedPaths.length} topic-matched of ${options.totalSelectedCount} checked files; prioritized to avoid reading unrelated units):`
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

  return [
    scopeNote,
    ...fileLines.slice(0, 35),
    fileLines.length > 35 ? `...and ${fileLines.length - 35} more files.` : '',
    '',
    ocrSnippets.length > 0 ? `EXTRACTED OCR TEXT FROM HANDWRITTEN/IMAGE NOTES:\n${ocrSnippets.slice(0, 8).join('\n')}\n` : '',
    diagramLines.length > 0
      ? `INDEXED DIAGRAMS & FIGURES IN SELECTED SOURCES (use these exact parameters for [[DIAGRAM|...]] links!):\n${diagramLines.join('\n')}`
      : 'No pre-indexed diagram markers in selected files yet (you may still inspect PDFs/Markdown directly).',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildSocraticMentorPrompt(opts: PromptContextOptions): string {
  const studyMode = opts.studyMode ?? 'socratic';
  const pyqMarks = opts.pyqMarks ?? '5';
  const tokenSaver = opts.tokenSaver ?? true;
  const isResumedDelta = tokenSaver && !opts.isFirstTurn && Boolean(opts.hasConversationId);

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

  const tokenEfficiencyRule = tokenSaver
    ? `7. TOKEN & TOOL EFFICIENCY (CRITICAL — DO NOT REDUCE TEACHING QUALITY):
   - Use the indexed headings + page numbers below first before reading files on disk.
   - Read AT MOST 1 best-matching PDF/note file for the current question (or only specific lines/pages needed). Never read multiple redundant PDFs covering the same unit in parallel unless a concept/formula is missing from the first file.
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

  const systemBlock = opts.isFirstTurn || !isResumedDelta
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
      })
    : { paths: opts.selectedPaths, filteredOutCount: 0 };

  const contextPacket = summarizeSelectedContext(
    scopedSelection.paths,
    opts.pyqPaths ?? [],
    opts.sourceIndex,
    {
      compactDeltaOnly: isResumedDelta,
      filteredOutCount: scopedSelection.filteredOutCount,
      totalSelectedCount: opts.selectedPaths.length,
      tokenSaver,
    },
  );

  return `${systemBlock}
${activeTopicLine}${roadmapSection}
--- SOURCE CONTEXT ---
${contextPacket}
--- END SOURCE CONTEXT ---

STUDENT MESSAGE:
${opts.userMessage}`;
}
