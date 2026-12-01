import type { ChatMessage, SourceIndex, StudyTopicNode, TopicStatus } from '@/types/study';
import { parseMentorContent } from '@/utils/citationParser';
import { isPathExcluded } from '@/utils/sourceTree';

const NEXT_STATUS: Record<TopicStatus, TopicStatus> = {
  pending: 'in_progress',
  in_progress: 'derived',
  derived: 'mastered',
  mastered: 'pending',
};

const CHILD_LEVEL: Record<StudyTopicNode['level'], StudyTopicNode['level']> = {
  unit: 'topic',
  topic: 'subtopic',
  subtopic: 'subsubtopic',
  subsubtopic: 'subsubtopic',
};

export interface TopicSuggestion {
  id: string;
  title: string;
  file: string;
  page?: number;
  suggestedLevel: StudyTopicNode['level'];
}

export interface RoadmapStats {
  total: number;
  mastered: number;
  derived: number;
  inProgress: number;
}

function makeTopicId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28);
  const rand = Math.random().toString(36).slice(2, 6);
  return `topic-${slug || 'item'}-${rand}`;
}

export function cycleNodeStatusInTree(nodes: StudyTopicNode[], targetId: string): StudyTopicNode[] {
  return nodes.map((n) => ({
    ...n,
    status: n.id === targetId ? NEXT_STATUS[n.status] : n.status,
    children: cycleNodeStatusInTree(n.children, targetId),
  }));
}

export function addRootTopic(
  nodes: StudyTopicNode[],
  title: string,
  level: StudyTopicNode['level'] = 'unit',
  sourceHint?: string,
): StudyTopicNode[] {
  const trimmed = title.trim();
  if (!trimmed) return nodes;
  return [
    ...nodes,
    {
      id: makeTopicId(trimmed),
      title: trimmed,
      level,
      status: 'pending',
      sourceHint,
      children: [],
    },
  ];
}

export function addChildTopic(
  nodes: StudyTopicNode[],
  parentId: string,
  title: string,
  sourceHint?: string,
): StudyTopicNode[] {
  const trimmed = title.trim();
  if (!trimmed) return nodes;
  return nodes.map((n) => {
    if (n.id === parentId) {
      return {
        ...n,
        children: [
          ...n.children,
          {
            id: makeTopicId(trimmed),
            title: trimmed,
            level: CHILD_LEVEL[n.level],
            status: 'pending',
            sourceHint,
            children: [],
          },
        ],
      };
    }
    return {
      ...n,
      children: addChildTopic(n.children, parentId, trimmed, sourceHint),
    };
  });
}

export function renameTopicInTree(
  nodes: StudyTopicNode[],
  targetId: string,
  newTitle: string,
): StudyTopicNode[] {
  const trimmed = newTitle.trim();
  if (!trimmed) return nodes;
  return nodes.map((n) => ({
    ...n,
    title: n.id === targetId ? trimmed : n.title,
    children: renameTopicInTree(n.children, targetId, trimmed),
  }));
}

export function removeTopicFromTree(nodes: StudyTopicNode[], targetId: string): StudyTopicNode[] {
  return nodes
    .filter((n) => n.id !== targetId)
    .map((n) => ({
      ...n,
      children: removeTopicFromTree(n.children, targetId),
    }));
}

export function collectExpandableTopicIds(nodes: StudyTopicNode[]): string[] {
  const ids: string[] = [];
  for (const n of nodes) {
    if (n.children.length > 0) {
      ids.push(n.id);
      ids.push(...collectExpandableTopicIds(n.children));
    }
  }
  return ids;
}

export function computeRoadmapStats(nodes: StudyTopicNode[]): RoadmapStats {
  const stats: RoadmapStats = { total: 0, mastered: 0, derived: 0, inProgress: 0 };
  const walk = (list: StudyTopicNode[]) => {
    for (const n of list) {
      stats.total += 1;
      if (n.status === 'mastered') stats.mastered += 1;
      else if (n.status === 'derived') stats.derived += 1;
      else if (n.status === 'in_progress') stats.inProgress += 1;
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return stats;
}

function normalizeTitleKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/^[0-9]+(?:\.[0-9]+)*\s*[:.\-]?\s*/, '')
    .replace(/`[^`]*`/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NOISE_HEADINGS = new Set([
  'table of contents',
  'master table of contents',
  'contents',
  'references',
  'bibliography',
  'appendix',
  'course outcomes',
]);

export function findUnrecognizedTopicSuggestions(
  sourceIndex: SourceIndex | null,
  selectedPaths: string[],
  excludedPaths: string[],
  roadmap: StudyTopicNode[],
  dismissedTitles: string[] = [],
  limit = 18,
): TopicSuggestion[] {
  if (!sourceIndex) return [];

  const existingKeys = new Set<string>();
  const collectExisting = (list: StudyTopicNode[]) => {
    for (const n of list) {
      const k = normalizeTitleKey(n.title);
      if (k) existingKeys.add(k);
      collectExisting(n.children);
    }
  };
  collectExisting(roadmap);

  const dismissedSet = new Set(dismissedTitles.map(normalizeTitleKey));
  const selectedSet = new Set(selectedPaths.map((p) => p.toLowerCase()));
  const useAllVisible = selectedSet.size === 0;

  const suggestions: TopicSuggestion[] = [];
  const seenKeys = new Set<string>();

  for (const fileMeta of sourceIndex.files) {
    if (isPathExcluded(fileMeta.relPath, excludedPaths)) continue;
    if (!useAllVisible && !selectedSet.has(fileMeta.relPath.toLowerCase())) continue;

    for (const h of fileMeta.headings) {
      const rawTitle = h.title.replace(/`\[[^\]]+\]`/g, '').trim();
      const key = normalizeTitleKey(rawTitle);
      if (!key || key.length < 4 || NOISE_HEADINGS.has(key)) continue;
      if (/^(as shown in|pranveer singh|institute of|department of|submitted by|semester|page \d+)/i.test(rawTitle)) continue;
      if (seenKeys.has(key) || dismissedSet.has(key)) continue;

      // Skip if already represented in roadmap (exact or strong substring overlap)
      let alreadyCovered = existingKeys.has(key);
      if (!alreadyCovered) {
        for (const existing of existingKeys) {
          if (existing.length >= 6 && (existing.includes(key) || key.includes(existing))) {
            alreadyCovered = true;
            break;
          }
        }
      }
      if (alreadyCovered) continue;

      seenKeys.add(key);
      const isUnit = /^unit\s+\d+/i.test(rawTitle) || h.level === 1;
      const suggestedLevel: StudyTopicNode['level'] = isUnit
        ? 'unit'
        : h.level === 2
          ? 'topic'
          : 'subtopic';

      suggestions.push({
        id: `sug-${fileMeta.relPath}-${key.slice(0, 24)}`,
        title: rawTitle,
        file: fileMeta.relPath,
        page: h.page,
        suggestedLevel,
      });

      if (suggestions.length >= limit) return suggestions;
    }
  }

  return suggestions;
}

const STATUS_RANK: Record<TopicStatus, number> = {
  pending: 0,
  in_progress: 1,
  derived: 2,
  mastered: 3,
};

function pickHigherStatus(a: TopicStatus, b: TopicStatus): TopicStatus {
  return STATUS_RANK[a] >= STATUS_RANK[b] ? a : b;
}

export function cloneTopicNodes(nodes: StudyTopicNode[]): StudyTopicNode[] {
  return nodes.map((n) => ({
    ...n,
    children: cloneTopicNodes(n.children),
  }));
}

/**
 * Non-destructively merges incoming [[ROADMAP]] units/topics into an existing roadmap.
 * Existing units/topics not mentioned in `incoming` are preserved intact, and higher
 * mastery statuses on matching nodes are retained.
 */
export function mergeRoadmapNodes(
  existing: StudyTopicNode[],
  incoming: StudyTopicNode[],
): StudyTopicNode[] {
  if (existing.length === 0) return cloneTopicNodes(incoming);
  if (incoming.length === 0) return cloneTopicNodes(existing);

  const result = cloneTopicNodes(existing);

  for (const inc of incoming) {
    const incKey = normalizeTitleKey(inc.title);
    const matchIdx = result.findIndex((ex) => {
      if (ex.id === inc.id) return true;
      const exKey = normalizeTitleKey(ex.title);
      return Boolean(exKey && incKey && (exKey === incKey || exKey.includes(incKey) || incKey.includes(exKey)));
    });

    if (matchIdx === -1) {
      result.push(cloneTopicNodes([inc])[0]);
    } else {
      const cur = result[matchIdx];
      result[matchIdx] = {
        ...cur,
        title: inc.title.length >= cur.title.length ? inc.title : cur.title,
        status: pickHigherStatus(cur.status, inc.status),
        sourceHint: inc.sourceHint ?? cur.sourceHint,
        children: mergeRoadmapNodes(cur.children, inc.children),
      };
    }
  }

  return result;
}

export function extractSubtreeFromGlobal(
  globalRoadmap: StudyTopicNode[],
  topicIdOrTitle?: string,
): StudyTopicNode[] {
  if (!topicIdOrTitle) return cloneTopicNodes(globalRoadmap);
  const targetKey = normalizeTitleKey(topicIdOrTitle);

  const findMatch = (list: StudyTopicNode[]): StudyTopicNode | null => {
    for (const n of list) {
      if (n.id === topicIdOrTitle) return n;
      const nKey = normalizeTitleKey(n.title);
      if (nKey && targetKey && (nKey === targetKey || nKey.includes(targetKey) || targetKey.includes(nKey))) {
        return n;
      }
      const childHit = findMatch(n.children);
      if (childHit) return childHit;
    }
    return null;
  };

  const matched = findMatch(globalRoadmap);
  return matched ? cloneTopicNodes([matched]) : [];
}

export function syncTopicStatusByTitle(
  nodes: StudyTopicNode[],
  topicId: string,
  title: string,
  status: TopicStatus,
): StudyTopicNode[] {
  const key = normalizeTitleKey(title);
  return nodes.map((n) => {
    const nKey = normalizeTitleKey(n.title);
    const matches = n.id === topicId || (Boolean(key) && nKey === key);
    return {
      ...n,
      status: matches ? status : n.status,
      children: syncTopicStatusByTitle(n.children, topicId, title, status),
    };
  });
}

export function recoverRoadmapFromMessages(messages: ChatMessage[]): StudyTopicNode[] {
  let recovered: StudyTopicNode[] = [];
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    const parsed = parseMentorContent(m.content);
    if (parsed.roadmap && parsed.roadmap.length > 0) {
      recovered = mergeRoadmapNodes(recovered, parsed.roadmap);
    }
  }
  return recovered;
}
