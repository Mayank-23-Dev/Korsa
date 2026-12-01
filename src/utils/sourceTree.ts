import type { FileNode } from '@/types/study';

export type SelectionState = 'checked' | 'indeterminate' | 'unchecked';

export function collectFilePaths(node: FileNode): string[] {
  if (!node.isDir) return [node.relPath];
  const out: string[] = [];
  for (const child of node.children ?? []) {
    out.push(...collectFilePaths(child));
  }
  return out;
}

export function collectAllFiles(nodes: FileNode[]): FileNode[] {
  const out: FileNode[] = [];
  for (const node of nodes) {
    if (!node.isDir) {
      out.push(node);
    } else if (node.children) {
      out.push(...collectAllFiles(node.children));
    }
  }
  return out;
}

export function getNodeSelectionState(node: FileNode, selectedSet: Set<string>): SelectionState {
  if (!node.isDir) {
    return selectedSet.has(node.relPath) ? 'checked' : 'unchecked';
  }
  const files = collectFilePaths(node);
  if (files.length === 0) return 'unchecked';
  let count = 0;
  for (const f of files) {
    if (selectedSet.has(f)) count++;
  }
  if (count === 0) return 'unchecked';
  if (count === files.length) return 'checked';
  return 'indeterminate';
}

export function toggleNodeSelection(node: FileNode, currentSelected: string[]): string[] {
  const next = new Set(currentSelected);
  const state = getNodeSelectionState(node, next);
  const targetFiles = collectFilePaths(node);

  if (state === 'checked') {
    for (const f of targetFiles) next.delete(f);
  } else {
    for (const f of targetFiles) next.add(f);
  }
  return Array.from(next);
}

export function filterFileTree(nodes: FileNode[], query: string): FileNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const filtered: FileNode[] = [];
  for (const node of nodes) {
    if (!node.isDir) {
      if (node.name.toLowerCase().includes(q) || node.relPath.toLowerCase().includes(q)) {
        filtered.push(node);
      }
      continue;
    }
    const selfMatches = node.name.toLowerCase().includes(q);
    const matchingChildren = selfMatches ? node.children ?? [] : filterFileTree(node.children ?? [], q);
    if (matchingChildren.length > 0) {
      filtered.push({ ...node, children: matchingChildren });
    }
  }
  return filtered;
}

export function findNodeByRelPath(nodes: FileNode[], relPath: string): FileNode | null {
  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  for (const node of nodes) {
    if (node.relPath.toLowerCase() === norm) return node;
    if (node.isDir && node.children) {
      const found = findNodeByRelPath(node.children, relPath);
      if (found) return found;
    }
  }
  return null;
}

export function formatBytes(bytes = 0): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function remapSelectedPaths(
  selectedPaths: string[],
  oldRelPath: string,
  newRelPath: string | null,
  isDir: boolean,
): string[] {
  const normOld = oldRelPath.replace(/\\/g, '/');
  const prefixOld = `${normOld}/`;
  const matches = (p: string) =>
    isDir ? p === normOld || p.startsWith(prefixOld) : p === normOld;

  if (newRelPath === null) {
    return selectedPaths.filter((p) => !matches(p));
  }

  const normNew = newRelPath.replace(/\\/g, '/');
  return selectedPaths.map((p) => {
    if (!matches(p)) return p;
    if (isDir) {
      return p === normOld ? normNew : `${normNew}/${p.slice(prefixOld.length)}`;
    }
    return normNew;
  });
}

export function isPathExcluded(relPath: string, excludedPaths: string[]): boolean {
  if (excludedPaths.length === 0) return false;
  const norm = relPath.replace(/\\/g, '/');
  return excludedPaths.some((ex) => {
    const cleanEx = ex.replace(/\\/g, '/');
    return norm === cleanEx || norm.startsWith(`${cleanEx}/`);
  });
}

export function excludeTreeNodes(nodes: FileNode[], excludedPaths: string[]): FileNode[] {
  if (excludedPaths.length === 0) return nodes;
  const out: FileNode[] = [];
  for (const node of nodes) {
    if (isPathExcluded(node.relPath, excludedPaths)) continue;
    if (node.isDir && node.children) {
      out.push({
        ...node,
        children: excludeTreeNodes(node.children, excludedPaths),
      });
    } else {
      out.push(node);
    }
  }
  return out;
}

function cloneTree(nodes: FileNode[]): FileNode[] {
  return nodes.map((n) => ({
    ...n,
    children: n.children ? cloneTree(n.children) : undefined,
  }));
}

function isDescendantPath(ancestorRel: string, candidateRel: string): boolean {
  const a = ancestorRel.replace(/\\/g, '/');
  const c = candidateRel.replace(/\\/g, '/');
  return c === a || c.startsWith(`${a}/`);
}

function findFolderNode(nodes: FileNode[], relPath: string): FileNode | null {
  for (const n of nodes) {
    if (n.isDir && n.relPath === relPath) return n;
    if (n.isDir && n.children) {
      const hit = findFolderNode(n.children, relPath);
      if (hit) return hit;
    }
  }
  return null;
}

export function applyVirtualLayout(
  nodes: FileNode[],
  virtualMoves: Record<string, string> = {},
  virtualOrder: Record<string, string[]> = {},
): FileNode[] {
  const cloned = cloneTree(nodes);
  const detached = new Map<string, FileNode>();

  // 1. Detach moved nodes first
  const stripMoved = (list: FileNode[]): FileNode[] => {
    const kept: FileNode[] = [];
    for (const item of list) {
      if (item.children) {
        item.children = stripMoved(item.children);
      }
      if (Object.prototype.hasOwnProperty.call(virtualMoves, item.relPath)) {
        detached.set(item.relPath, item);
      } else {
        kept.push(item);
      }
    }
    return kept;
  };

  const rootList = stripMoved(cloned);

  // 2. Re-insert moved nodes into target virtual folders (skipping invalid cycles)
  for (const [nodeRel, targetFolderRel] of Object.entries(virtualMoves)) {
    const movedNode = detached.get(nodeRel);
    if (!movedNode) continue;

    if (targetFolderRel && isDescendantPath(movedNode.relPath, targetFolderRel)) {
      rootList.push(movedNode);
      continue;
    }

    if (!targetFolderRel) {
      rootList.push(movedNode);
    } else {
      const targetFolder = findFolderNode(rootList, targetFolderRel) ?? findFolderNode(cloned, targetFolderRel);
      if (targetFolder && targetFolder.isDir) {
        targetFolder.children = targetFolder.children ?? [];
        targetFolder.children.push(movedNode);
      } else {
        rootList.push(movedNode);
      }
    }
  }

  // 3. Apply custom sibling ordering per parent folder
  const sortWithOrder = (list: FileNode[], parentKey: string): FileNode[] => {
    const order = virtualOrder[parentKey];
    const rank = new Map<string, number>();
    if (order) {
      order.forEach((rel, idx) => rank.set(rel, idx));
    }

    const sorted = [...list].sort((a, b) => {
      const ra = rank.get(a.relPath);
      const rb = rank.get(b.relPath);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return sorted.map((n) =>
      n.isDir && n.children ? { ...n, children: sortWithOrder(n.children, n.relPath) } : n,
    );
  };

  return sortWithOrder(rootList, '');
}

export function findParentRelPath(nodes: FileNode[], targetRelPath: string, currentParent = ''): string | null {
  for (const n of nodes) {
    if (n.relPath === targetRelPath) return currentParent;
    if (n.isDir && n.children) {
      const hit = findParentRelPath(n.children, targetRelPath, n.relPath);
      if (hit !== null) return hit;
    }
  }
  return null;
}

export function computeVirtualDropLayout(
  currentVisibleTree: FileNode[],
  draggedRelPath: string,
  targetRelPath: string,
  position: 'before' | 'after' | 'inside',
  prevMoves: Record<string, string> = {},
  prevOrder: Record<string, string[]> = {},
): { virtualMoves: Record<string, string>; virtualOrder: Record<string, string[]> } | null {
  if (draggedRelPath === targetRelPath) return null;
  if (isDescendantPath(draggedRelPath, targetRelPath)) return null;

  const targetParent =
    position === 'inside'
      ? targetRelPath
      : findParentRelPath(currentVisibleTree, targetRelPath) ?? '';

  if (isDescendantPath(draggedRelPath, targetParent)) return null;

  const nextMoves = { ...prevMoves, [draggedRelPath]: targetParent };
  const nextTree = applyVirtualLayout(currentVisibleTree, nextMoves, prevOrder);

  // Locate the siblings inside targetParent after moving
  const parentChildren =
    targetParent === ''
      ? nextTree
      : findFolderNode(nextTree, targetParent)?.children ?? [];

  const siblingRels = parentChildren.map((c) => c.relPath).filter((r) => r !== draggedRelPath);

  if (position === 'inside') {
    siblingRels.push(draggedRelPath);
  } else {
    const targetIdx = siblingRels.indexOf(targetRelPath);
    if (targetIdx === -1) {
      siblingRels.push(draggedRelPath);
    } else {
      const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
      siblingRels.splice(insertIdx, 0, draggedRelPath);
    }
  }

  return {
    virtualMoves: nextMoves,
    virtualOrder: {
      ...prevOrder,
      [targetParent]: siblingRels,
    },
  };
}
