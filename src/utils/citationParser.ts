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
  activeTopicTitles: string[];
  derivedTopicTitles: string[];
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

/**
 * Normalizes LaTeX delimiters (`\[...\]` / `\(...\)`), promotes inline multi-step
 * `\implies` chains into aligned display equations, and puts diagram chips on
 * their own clean paragraph outside of table/code lines.
 */
export function normalizeStudyMarkdown(input: string): string {
  const segments = input.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      let out = seg
        .replace(/\\\[\s*([\s\S]*?)\s*\\\]/g, (_m, inner: string) => `\n\n$$\n${inner.trim()}\n$$\n\n`)
        .replace(/\\\(\s*([\s\S]*?)\s*\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

      // Normalize display `$$...$$` fences onto standalone lines so `$$\begin{aligned}` never turns `\begin{aligned}`
      // into an info string and `\end{aligned}$$ ##### Heading` never leaks unclosed math across the rest of the card.
      out = out.replace(/(?<!\\)\$\$([\s\S]*?)(?<!\\)\$\$/g, (_m, inner: string) => {
        let body = inner.trim();
        if (!body) return '';
        if (/\\end\{aligned\}/.test(body) && !/\\begin\{aligned\}/.test(body)) {
          body = `\\begin{aligned}\n${body}`;
        }
        if (/\\begin\{aligned\}/.test(body) && !/\\end\{aligned\}/.test(body)) {
          body = `${body}\n\\end{aligned}`;
        }
        if ((body.includes('\n') || /&=/.test(body) || /\\\\/.test(body)) && !/\\begin\{/.test(body)) {
          body = `\\begin{aligned}\n${body}\n\\end{aligned}`;
        }
        return `\n\n$$\n${body}\n$$\n\n`;
      });

      // If an unclosed `$$` still lingers (e.g., mid-stream or missing closing fence), cap it before headings/lists
      out = out.replace(/(^|\n)\$\$[^\n]*\n([\s\S]*?)(?=\n#{1,6}\s|\n\|)/g, (_m, lead: string, body: string) => {
        if (/\$\$/.test(body)) return _m;
        const cleanBody = body.trim();
        if (!cleanBody) return lead;
        return `${lead}\n$$\n${cleanBody}\n$$\n\n`;
      });

      out = out
        .split('\n')
        .map((line) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('|')) return line;
          // Promote dense inline step chains ($a \implies b \implies c$) into aligned display blocks
          const updatedLine = line.replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (full, expr: string) => {
            if (/\\(?:implies|Longrightarrow|Rightarrow|therefore)/.test(expr) && expr.length > 26) {
              const steps = expr
                .split(/\s*\\(?:implies|Longrightarrow|Rightarrow|therefore)\s*/)
                .map((s) => s.trim())
                .filter(Boolean);
              if (steps.length >= 2) {
                const body = steps
                  .map((s, i) => (i === 0 ? s : `\\implies ${s}`))
                  .join(' \\\\\n');
                return `\n\n$$\n\\begin{aligned}\n${body}\n\\end{aligned}\n$$\n\n`;
              }
            }
            return full;
          });
          return updatedLine;
        })
        .join('\n');

      // Put inline `[View Diagram: ...](study-ref://...)` onto its own line when trailing prose
      out = out.replace(/([^\s\n])\s*(\[View Diagram:[^\]]+\]\(study-ref:\/\/[^)]+\))/g, '$1\n\n$2\n\n');
      return out.replace(/\n{3,}/g, '\n\n');
    })
    .join('');
}

interface HastLikeNode {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastLikeNode[];
}

/**
 * Safe rehype plugin that converts literal `<br>` / `<br/>` breaks (often emitted
 * inside GFM Markdown table cells) into real `<br />` elements without exposing raw HTML.
 */
export function rehypeLiteralBr() {
  const walk = (node: HastLikeNode): void => {
    if (!node.children || node.children.length === 0) return;
    if (node.type === 'element' && (node.tagName === 'code' || node.tagName === 'pre')) {
      return;
    }

    const nextChildren: HastLikeNode[] = [];
    for (const child of node.children) {
      if (child.type === 'raw' && typeof child.value === 'string' && /^\s*<br\s*\/?>\s*$/i.test(child.value)) {
        nextChildren.push({ type: 'element', tagName: 'br', properties: {}, children: [] });
        continue;
      }
      if (child.type === 'text' && typeof child.value === 'string' && /<br\s*\/?>/i.test(child.value)) {
        const parts = child.value.split(/(<br\s*\/?>)/gi);
        for (const part of parts) {
          if (!part) continue;
          if (/^<br\s*\/?>$/i.test(part)) {
            nextChildren.push({ type: 'element', tagName: 'br', properties: {}, children: [] });
          } else {
            nextChildren.push({ type: 'text', value: part });
          }
        }
        continue;
      }
      walk(child);
      nextChildren.push(child);
    }
    node.children = nextChildren;
  };

  return (tree: HastLikeNode) => {
    walk(tree);
  };
}

export function convertDiagramTokens(input: string): string {
  return normalizeStudyMarkdown(
    input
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
          return `\n\n[${label}](${url})\n\n`;
        },
      )
      .replace(/\[\[(?:DIAGRAM\|[^\]]*|ROADMAP[^\]]*|FLASHCARDS[^\]]*|STANDARD_ANSWER[^\]]*|ROADMAP_ACTIVE[^\]]*|ROADMAP_DERIVED[^\]]*)?$/i, ''),
  );
}

/**
 * Prepares saved study note markdown for interactive preview:
 * restores legacy `> **Diagram Reference:** ...` blockquotes, converts any raw
 * `[[DIAGRAM|...]]` tokens into `study-ref://diagram?...` chips, strips stray
 * `[[STANDARD_ANSWER]]` tags, and normalizes LaTeX math formatting.
 */
export function prepareNoteMarkdownForPreview(input: string): string {
  const cleaned = input
    .replace(/\[\[STANDARD_ANSWER\]\]\s*/gi, '\n### Standard Answer\n\n')
    .replace(/\[\[\/STANDARD_ANSWER\]\]/gi, '\n')
    .replace(
      /^>\s*\*\*Diagram Reference:\*\*\s*(.+?)\s*\(`([^`]+)`(?:,\s*([^)]+))?\)\s*$/gim,
      (_full, caption: string, file: string, loc?: string) => {
        const cleanFile = file.trim();
        const cleanLoc = (loc || '').trim();
        const isLine = /^L\d+$/i.test(cleanLoc);
        const numMatch = cleanLoc.match(/(\d+)/);
        const numVal = numMatch ? Number(numMatch[1]) : 0;
        const token: ParsedDiagramToken = {
          file: cleanFile,
          page: !isLine && numVal > 0 ? numVal : undefined,
          line: isLine && numVal > 0 ? numVal : undefined,
          figLabel: 'Figure',
          caption: caption.trim() || cleanFile,
        };
        const url = encodeDiagramStudyUrl(token);
        const label = `View Diagram: ${token.caption}${token.page ? ` (p. ${token.page})` : ''}`;
        return `\n\n[${label}](${url})\n\n`;
      },
    );
  return convertDiagramTokens(cleaned);
}

export function parseMentorContent(rawContent: string): ParsedMentorContent {
  let working = rawContent;
  let roadmap: StudyTopicNode[] | null = null;
  let roadmapStatus: 'none' | 'streaming' | 'ready' = 'none';
  let flashcardsStatus: 'none' | 'streaming' | 'ready' = 'none';
  const standardAnswers: string[] = [];
  const activeTopicTitles: string[] = [];
  const derivedTopicTitles: string[] = [];

  // Extract & strip [[ROADMAP_ACTIVE|...]] and [[ROADMAP_DERIVED|...]] progress tags
  working = working
    .replace(/\[\[ROADMAP_ACTIVE\|([^\]]+)\]\]/gi, (_m, title: string) => {
      const clean = title.trim();
      if (clean && !activeTopicTitles.includes(clean)) activeTopicTitles.push(clean);
      return '';
    })
    .replace(/\[\[ROADMAP_DERIVED\|([^\]]+)\]\]/gi, (_m, title: string) => {
      const clean = title.trim();
      if (clean && !derivedTopicTitles.includes(clean)) derivedTopicTitles.push(clean);
      return '';
    });

  // 1. Extract ALL completed [[ROADMAP]] ... [[/ROADMAP]] blocks (including optional outer code fences)
  const roadmapBlockRegex = /(?:```[a-z]*\s*\n?)?\[\[ROADMAP\]\]\s*([\s\S]*?)\s*\[\[\/ROADMAP\]\](?:\s*```)?/gi;
  const collectedRoadmapNodes: StudyTopicNode[] = [];
  working = working.replace(roadmapBlockRegex, (_full, inner: string) => {
    try {
      const jsonText = inner
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .replace(/,\s*([}\]])/g, '$1')
        .trim();
      const parsed = JSON.parse(jsonText);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.units)
          ? parsed.units
          : Array.isArray(parsed?.roadmap)
            ? parsed.roadmap
            : null;
      if (arr && arr.length > 0) {
        const normalized = normalizeTopicNodes(arr, 0);
        collectedRoadmapNodes.push(...normalized);
        return `\n\n> [[ROADMAP_READY_${normalized.length}]]\n\n`;
      }
    } catch {
      // Ignore malformed JSON
    }
    return '';
  });

  if (collectedRoadmapNodes.length > 0) {
    roadmap = collectedRoadmapNodes;
    roadmapStatus = 'ready';
  }

  // Handle partial/unclosed [[ROADMAP]] during live streaming so raw JSON never leaks
  const partialRoadmap = working.match(/(?:```[a-z]*\s*\n?)?\[\[ROADMAP\]\][\s\S]*$/i);
  if (partialRoadmap) {
    if (roadmapStatus === 'none') roadmapStatus = 'streaming';
    working = working.replace(partialRoadmap[0], '\n\n> [[ROADMAP_STREAMING]]\n\n');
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
    activeTopicTitles,
    derivedTopicTitles,
  };
}
