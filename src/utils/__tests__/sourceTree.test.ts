import { describe, it, expect } from 'vitest';
import type { FileNode } from '@/types/study';
import {
  applyVirtualLayout,
  collectFilePaths,
  computeVirtualDropLayout,
  excludeTreeNodes,
  filterFileTree,
  findNodeByRelPath,
  getNodeSelectionState,
  isPathExcluded,
  remapSelectedPaths,
  toggleNodeSelection,
} from '../sourceTree';

const sampleTree: FileNode[] = [
  {
    id: 'CS303',
    name: 'CS303 - Operating System',
    relPath: 'CS303',
    absPath: 'D:/Sem3/CS303',
    isDir: true,
    children: [
      {
        id: 'CS303/Notes',
        name: 'Notes',
        relPath: 'CS303/Notes',
        absPath: 'D:/Sem3/CS303/Notes',
        isDir: true,
        children: [
          {
            id: 'CS303/Notes/unit1.pdf',
            name: 'unit1.pdf',
            relPath: 'CS303/Notes/unit1.pdf',
            absPath: 'D:/Sem3/CS303/Notes/unit1.pdf',
            isDir: false,
            ext: '.pdf',
            sizeBytes: 1024,
          },
          {
            id: 'CS303/Notes/revision.md',
            name: 'revision.md',
            relPath: 'CS303/Notes/revision.md',
            absPath: 'D:/Sem3/CS303/Notes/revision.md',
            isDir: false,
            ext: '.md',
            sizeBytes: 512,
          },
        ],
      },
    ],
  },
];

describe('sourceTree helpers', () => {
  it('collects nested file paths recursively', () => {
    expect(collectFilePaths(sampleTree[0])).toEqual([
      'CS303/Notes/unit1.pdf',
      'CS303/Notes/revision.md',
    ]);
  });

  it('computes tri-state folder selection accurately', () => {
    expect(getNodeSelectionState(sampleTree[0], new Set())).toBe('unchecked');
    expect(getNodeSelectionState(sampleTree[0], new Set(['CS303/Notes/unit1.pdf']))).toBe('indeterminate');
    expect(
      getNodeSelectionState(sampleTree[0], new Set(['CS303/Notes/unit1.pdf', 'CS303/Notes/revision.md'])),
    ).toBe('checked');
  });

  it('toggles an entire folder on and off', () => {
    const selected = toggleNodeSelection(sampleTree[0], []);
    expect(selected).toEqual(['CS303/Notes/unit1.pdf', 'CS303/Notes/revision.md']);
    const cleared = toggleNodeSelection(sampleTree[0], selected);
    expect(cleared).toEqual([]);
  });

  it('filters tree preserving parent directories and locates relative paths', () => {
    const filtered = filterFileTree(sampleTree, 'revision');
    expect(filtered[0].children?.[0].children).toHaveLength(1);
    expect(filtered[0].children?.[0].children?.[0].name).toBe('revision.md');

    const found = findNodeByRelPath(sampleTree, 'CS303\\Notes\\unit1.pdf');
    expect(found?.name).toBe('unit1.pdf');
  });

  it('remaps and prunes selected paths on file or folder rename and removal', () => {
    const initial = ['CS303/Notes/unit1.pdf', 'CS303/Notes/revision.md', 'CS301/tafl.pdf'];

    expect(remapSelectedPaths(initial, 'CS303/Notes/unit1.pdf', 'CS303/Notes/u1.pdf', false)).toEqual([
      'CS303/Notes/u1.pdf',
      'CS303/Notes/revision.md',
      'CS301/tafl.pdf',
    ]);

    expect(remapSelectedPaths(initial, 'CS303/Notes', 'CS303/FinalNotes', true)).toEqual([
      'CS303/FinalNotes/unit1.pdf',
      'CS303/FinalNotes/revision.md',
      'CS301/tafl.pdf',
    ]);

    expect(remapSelectedPaths(initial, 'CS303/Notes', null, true)).toEqual(['CS301/tafl.pdf']);
  });

  it('excludes files and folders from tree without touching disk', () => {
    expect(isPathExcluded('CS303/Notes/unit1.pdf', ['CS303/Notes'])).toBe(true);
    expect(isPathExcluded('CS303/Other/unit2.pdf', ['CS303/Notes'])).toBe(false);

    const prunedFile = excludeTreeNodes(sampleTree, ['CS303/Notes/unit1.pdf']);
    expect(prunedFile[0].children?.[0].children?.map((c) => c.name)).toEqual(['revision.md']);

    const prunedFolder = excludeTreeNodes(sampleTree, ['CS303/Notes']);
    expect(prunedFolder[0].children).toEqual([]);
  });

  it('applies virtual reordering and reparenting without mutating original tree', () => {
    const layout = computeVirtualDropLayout(
      sampleTree,
      'CS303/Notes/revision.md',
      'CS303/Notes/unit1.pdf',
      'before',
    );
    expect(layout).not.toBeNull();

    const reordered = applyVirtualLayout(
      sampleTree,
      layout!.virtualMoves,
      layout!.virtualOrder,
    );
    const notesChildren = reordered[0].children?.[0].children?.map((c) => c.name);
    expect(notesChildren).toEqual(['revision.md', 'unit1.pdf']);

    // Move nested file virtually to root ''
    const movedToRoot = computeVirtualDropLayout(
      reordered,
      'CS303/Notes/revision.md',
      '',
      'inside',
      layout!.virtualMoves,
      layout!.virtualOrder,
    );
    const rootTree = applyVirtualLayout(
      sampleTree,
      movedToRoot!.virtualMoves,
      movedToRoot!.virtualOrder,
    );
    expect(rootTree.map((n) => n.name)).toContain('revision.md');
    expect(rootTree[0].children?.[0].children?.map((c) => c.name)).toEqual(['unit1.pdf']);
  });
});
