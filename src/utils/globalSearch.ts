import type {
  DiagramRef,
  FileNode,
  FlashcardItem,
  ReaderAnnotation,
  SourceIndex,
  StudyTopicNode,
} from '@/types/study';
import { collectAllFiles, excludeTreeNodes, isPathExcluded } from '@/utils/sourceTree';

export type SearchResultKind =
  | 'file'
  | 'heading'
  | 'snippet'
  | 'diagram'
  | 'topic'
  | 'flashcard'
  | 'bookmark';

export interface GlobalSearchHit {
  id: string;
  kind: SearchResultKind;
  title: string;
  subtitle: string;
  file?: string;
  page?: number;
  line?: number;
  diagram?: DiagramRef;
  topic?: StudyTopicNode;
  flashcard?: FlashcardItem;
}

export function searchWorkspace(opts: {
  query: string;
  tree: FileNode[];
  excludedPaths: string[];
  sourceIndex: SourceIndex | null;
  roadmap: StudyTopicNode[];
  flashcards: FlashcardItem[];
  annotations: ReaderAnnotation[];
  limit?: number;
}): GlobalSearchHit[] {
  const q = opts.query.trim().toLowerCase();
  const limit = opts.limit ?? 35;
  const hits: GlobalSearchHit[] = [];
  const visibleTree = excludeTreeNodes(opts.tree, opts.excludedPaths);
  const files = collectAllFiles(visibleTree);

  // 1. Files
  for (const f of files) {
    if (!q || f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q)) {
      hits.push({
        id: `file:${f.relPath}`,
        kind: 'file',
        title: f.name,
        subtitle: f.relPath,
        file: f.relPath,
      });
    }
    if (hits.length >= limit) return hits;
  }

  if (!q) {
    // Show bookmarks & topics right away when palette opens empty
    for (const b of opts.annotations.slice(0, 6)) {
      hits.push({
        id: `bm:${b.id}`,
        kind: 'bookmark',
        title: b.title || `${b.relPath} (p.${b.page})`,
        subtitle: b.note || `Page ${b.page}`,
        file: b.relPath,
        page: b.page,
      });
    }
    return hits.slice(0, limit);
  }

  // 2. Roadmap topics
  const walkTopics = (nodes: StudyTopicNode[]) => {
    for (const t of nodes) {
      if (t.title.toLowerCase().includes(q)) {
        hits.push({
          id: `topic:${t.id}`,
          kind: 'topic',
          title: t.title,
          subtitle: `${t.level.toUpperCase()} • ${t.status}`,
          topic: t,
        });
      }
      if (hits.length >= limit) return;
      walkTopics(t.children);
    }
  };
  walkTopics(opts.roadmap);

  // 3. Bookmarks
  for (const b of opts.annotations) {
    if (
      b.title.toLowerCase().includes(q) ||
      b.note.toLowerCase().includes(q) ||
      b.relPath.toLowerCase().includes(q)
    ) {
      hits.push({
        id: `bm:${b.id}`,
        kind: 'bookmark',
        title: b.title || b.relPath,
        subtitle: `p.${b.page} • ${b.note}`,
        file: b.relPath,
        page: b.page,
      });
    }
    if (hits.length >= limit) return hits;
  }

  // 4. Flashcards
  for (const fc of opts.flashcards) {
    if (
      fc.front.toLowerCase().includes(q) ||
      fc.back.toLowerCase().includes(q) ||
      fc.topicTitle.toLowerCase().includes(q)
    ) {
      hits.push({
        id: `fc:${fc.id}`,
        kind: 'flashcard',
        title: fc.front,
        subtitle: `Flashcard • ${fc.topicTitle}`,
        flashcard: fc,
      });
    }
    if (hits.length >= limit) return hits;
  }

  // 5. Indexed headings, page snippets, OCR text & diagrams
  if (opts.sourceIndex) {
    for (const diag of opts.sourceIndex.diagrams) {
      if (isPathExcluded(diag.file, opts.excludedPaths)) continue;
      if (
        diag.caption.toLowerCase().includes(q) ||
        diag.figLabel.toLowerCase().includes(q)
      ) {
        hits.push({
          id: `diag:${diag.id}`,
          kind: 'diagram',
          title: diag.caption,
          subtitle: `${diag.file}${diag.page ? ` • p.${diag.page}` : ''}`,
          file: diag.file,
          page: diag.page,
          line: diag.line,
          diagram: diag,
        });
      }
      if (hits.length >= limit) return hits;
    }

    for (const fmeta of opts.sourceIndex.files) {
      if (isPathExcluded(fmeta.relPath, opts.excludedPaths)) continue;
      for (const h of fmeta.headings) {
        if (h.title.toLowerCase().includes(q)) {
          hits.push({
            id: `head:${fmeta.relPath}:${h.title}:${h.page ?? h.line ?? 0}`,
            kind: 'heading',
            title: h.title,
            subtitle: `${fmeta.relPath}${h.page ? ` • p.${h.page}` : ''}`,
            file: fmeta.relPath,
            page: h.page,
            line: h.line,
          });
        }
        if (hits.length >= limit) return hits;
      }

      if (fmeta.ocrText && fmeta.ocrText.toLowerCase().includes(q)) {
        hits.push({
          id: `ocr:${fmeta.relPath}`,
          kind: 'snippet',
          title: `OCR Match in ${fmeta.name}`,
          subtitle: fmeta.ocrText.slice(0, 140),
          file: fmeta.relPath,
        });
      }

      for (const ps of fmeta.pageSummaries) {
        if (ps.snippet.toLowerCase().includes(q)) {
          hits.push({
            id: `snip:${fmeta.relPath}:p${ps.page}`,
            kind: 'snippet',
            title: `${fmeta.name} (p.${ps.page})`,
            subtitle: ps.snippet.slice(0, 150),
            file: fmeta.relPath,
            page: ps.page,
          });
        }
        if (hits.length >= limit) return hits;
      }
    }
  }

  return hits.slice(0, limit);
}
