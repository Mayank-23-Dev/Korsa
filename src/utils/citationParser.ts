import type { StudyTopicNode } from '@/types/study';

export interface ParsedDiagramToken {
  file: string;
  page?: number;
  line?: number;
  figLabel: string;
  caption: string;
}

export interface ParsedMentorContent {
  cleanMarkdown: string;
  standardAnswers: string[];
  roadmap: StudyTopicNode[] | null;
  roadmapStatus: 'none' | 'streaming' | 'ready';
  flashcardsStatus: 'none' | 'streaming' | 'ready';
}

function normalizeTopicNodes(raw: unknown[], depth = 0): StudyTopicNode[] {
  const levels: StudyTopicNode['level'][] = ['unit', 'topic', 'subtopic', 'subsubtopic'];
  const fallbackLevel = levels[Math.min(depth, levels.length - 1)];

  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const title = typeof item.title === 'string' ? item.title.trim() : `Topic ${idx + 1}`;
      const id = typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `node-${depth}-${idx}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`;
      const level = (['unit', 'topic', 'subtopic', 'subsubtopic'].includes(String(item.level))
        ? String(item.level)
        : fallbackLevel) as StudyTopicNode['level'];
      const status = (['pending', 'in_progress', 'derived', 'mastered'].includes(String(item.status))
        ? String(item.status)
        : 'pending') as StudyTopicNode['status'];
      const children = Array.isArray(item.children) ? normalizeTopicNodes(item.children, depth + 1) : [];
      return {
        id,
        title,
        level,
        status,
        sourceHint: typeof item.sourceHint === 'string' ? item.sourceHint : undefined,
        children,
      };
    });
}

export function encodeDiagramStudyUrl(token: ParsedDiagramToken): string {
  const params = new URLSearchParams();
  params.set('file', token.file);
  if (token.page && token.page > 0) params.set('page', String(token.page));
  if (token.line && token.line > 0) params.set('line', String(token.line));
  if (token.figLabel) params.set('fig', token.figLabel);
  if (token.caption) params.set('caption', token.caption);
  return `study-ref://diagram?${params.toString()}`;
}

export function decodeDiagramStudyUrl(href: string): ParsedDiagramToken | null {
  if (!href.startsWith('study-ref://')) return null;
  try {
    const queryIdx = href.indexOf('?');
    if (queryIdx === -1) return null;
    const params = new URLSearchParams(href.slice(queryIdx + 1));
    const file = params.get('file');
    if (!file) return null;
    const pageRaw = params.get('page');
    const lineRaw = params.get('line');
    return {
      file,
      page: pageRaw ? Number(pageRaw) : undefined,
      line: lineRaw ? Number(lineRaw) : undefined,
      figLabel: params.get('fig') || 'Figure',
      caption: params.get('caption') || file,
    };
  } catch {
    return null;
  }
}

function convertDiagramTokens(input: string): string {
  return input
    .replace(
      /(?:`+)?\[\[DIAGRAM\|([^|\]]+)\|([^|\]]*)\|([^|\]]*)\|([^\]]*)\]\](?:`+)?/gi,
      (_full, file: string, pageOrLine: string, figLabel: string, caption: string) => {
        const cleanFile = file.trim();
        const cleanLoc = pageOrLine.trim();
        const isLine = cleanLoc.toUpperCase().startsWith('L');
        const numVal = Number(cleanLoc.replace(/[^0-9]/g, ''));
        const token: ParsedDiagramToken = {
          file: cleanFile,
          page: !isLine && numVal > 0 ? numVal : undefined,
          line: isLine && numVal > 0 ? numVal : undefined,
          figLabel: figLabel.trim() || 'Figure',
          caption: caption.trim() || `${figLabel.trim()} (${cleanFile})`,
        };
        const url = encodeDiagramStudyUrl(token);
        const label = `View Diagram: ${token.caption}${token.page ? ` (p. ${token.page})` : ''}`;
        return `[${label}](${url})`;
      },
    )
    .replace(/\[\[(?:DIAGRAM\|[^\]]*|ROADMAP[^\]]*|FLASHCARDS[^\]]*|STANDARD_ANSWER[^\]]*)?$/i, '');
}

export function parseMentorContent(rawContent: string): ParsedMentorContent {
  let working = rawContent;
  let roadmap: StudyTopicNode[] | null = null;
  let roadmapStatus: 'none' | 'streaming' | 'ready' = 'none';
  let flashcardsStatus: 'none' | 'streaming' | 'ready' = 'none';
  const standardAnswers: string[] = [];

  // 1. Extract completed [[ROADMAP]] ... [[/ROADMAP]] (including optional outer code fences)
  const roadmapMatch = working.match(
    /(?:```[a-z]*\s*\n?)?\[\[ROADMAP\]\]\s*([\s\S]*?)\s*\[\[\/ROADMAP\]\](?:\s*```)?/i,
  );
  if (roadmapMatch) {
    try {
      const jsonText = roadmapMatch[1]
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      const parsed = JSON.parse(jsonText);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.units) ? parsed.units : null;
      if (arr && arr.length > 0) {
        roadmap = normalizeTopicNodes(arr, 0);
        roadmapStatus = 'ready';
      }
    } catch {
      // Ignore malformed JSON
    }
    working = working.replace(
      roadmapMatch[0],
      roadmap ? `\n\n> [[ROADMAP_READY_${roadmap.length}]]\n\n` : '',
    );
  } else {
    // Handle partial/unclosed [[ROADMAP]] during live streaming so raw JSON never leaks
    const partialRoadmap = working.match(/(?:```[a-z]*\s*\n?)?\[\[ROADMAP\]\][\s\S]*$/i);
    if (partialRoadmap) {
      roadmapStatus = 'streaming';
      working = working.replace(partialRoadmap[0], '\n\n> [[ROADMAP_STREAMING]]\n\n');
    }
  }

  // 2. Strip completed & partial [[FLASHCARDS]] blocks cleanly
  if (/\[\[FLASHCARDS\]\][\s\S]*?\[\[\/FLASHCARDS\]\]/i.test(working)) {
    flashcardsStatus = 'ready';
    working = working.replace(
      /(?:```[a-z]*\s*\n?)?\[\[FLASHCARDS\]\][\s\S]*?\[\[\/FLASHCARDS\]\](?:\s*```)?/gi,
      '\n\n> [[FLASHCARDS_READY]]\n\n',
    );
  } else if (/\[\[FLASHCARDS\]\][\s\S]*$/i.test(working)) {
    flashcardsStatus = 'streaming';
    working = working.replace(
      /(?:```[a-z]*\s*\n?)?\[\[FLASHCARDS\]\][\s\S]*$/i,
      '\n\n> [[FLASHCARDS_STREAMING]]\n\n',
    );
  }

  // 3. Convert [[DIAGRAM|...]] tokens everywhere BEFORE extracting [[STANDARD_ANSWER]] so diagrams inside Standard Answer cards also render as clickable buttons
  working = convertDiagramTokens(working);

  // 4. Extract completed & partial [[STANDARD_ANSWER]] blocks
  working = working.replace(
    /\[\[STANDARD_ANSWER\]\]\s*([\s\S]*?)\s*\[\[\/STANDARD_ANSWER\]\]/gi,
    (_full, inner: string) => {
      const idx = standardAnswers.length;
      standardAnswers.push(convertDiagramTokens(inner).trim());
      return `\n\n> [[STD_CARD_${idx}]]\n\n`;
    },
  );
  working = working.replace(
    /\[\[STANDARD_ANSWER\]\]\s*([\s\S]*)$/i,
    (_full, inner: string) => {
      const idx = standardAnswers.length;
      standardAnswers.push(convertDiagramTokens(inner).trim());
      return `\n\n> [[STD_CARD_${idx}]]\n\n`;
    },
  );

  return {
    cleanMarkdown: working.trim(),
    standardAnswers,
    roadmap,
    roadmapStatus,
    flashcardsStatus,
  };
}
