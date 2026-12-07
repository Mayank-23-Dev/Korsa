import { describe, expect, it } from 'vitest';
import { mergeEntriesIntoTree, normalizeWebkitFileList } from '../mobileVault';

describe('mobileVault folder & file tree helpers', () => {
  it('merges nested relative paths and empty folders into a sorted FileNode tree', () => {
    const initial = mergeEntriesIntoTree([], [
      { relPath: 'Unit 2/Deadlock.pdf', sizeBytes: 2048 },
      { relPath: 'Unit 1/Intro.md', sizeBytes: 512 },
      { relPath: 'Syllabus.pdf', sizeBytes: 1024 },
      { relPath: 'Unit 3', isDirOnly: true },
    ]);

    expect(initial.map((n) => n.name)).toEqual(['Unit 1', 'Unit 2', 'Unit 3', 'Syllabus.pdf']);
    expect(initial[0].isDir).toBe(true);
    expect(initial[0].children?.[0].relPath).toBe('Unit 1/Intro.md');
    expect(initial[2].isDir).toBe(true);
    expect(initial[2].children).toEqual([]);

    const updated = mergeEntriesIntoTree(initial, [
      { relPath: 'Unit 3/Paging.pdf', sizeBytes: 4096 },
    ]);
    expect(updated[2].children?.map((c) => c.name)).toEqual(['Paging.pdf']);
  });

  it('normalizes webkitRelativePath file lists and strips shared root when creating a new course', () => {
    const makeFakeFile = (name: string, webkitRelativePath?: string): File => {
      const f = new File(['hello'], name, { type: 'text/plain' });
      if (webkitRelativePath) {
        Object.defineProperty(f, 'webkitRelativePath', { value: webkitRelativePath });
      }
      return f;
    };

    const folderFiles = [
      makeFakeFile('notes.md', 'CS303 OS/Unit 1/notes.md'),
      makeFakeFile('syllabus.pdf', 'CS303 OS/syllabus.pdf'),
    ];

    const normalized = normalizeWebkitFileList(folderFiles, true);
    expect(normalized.folderName).toBe('CS303 OS');
    expect(normalized.files.map((x) => x.relPath)).toEqual([
      'Unit 1/notes.md',
      'syllabus.pdf',
    ]);

    const flatFiles = [makeFakeFile('lecture1.pdf'), makeFakeFile('lecture2.pdf')];
    const flatNormalized = normalizeWebkitFileList(flatFiles, false);
    expect(flatNormalized.folderName).toBe('Mobile Course');
    expect(flatNormalized.files.map((x) => x.relPath)).toEqual([
      'lecture1.pdf',
      'lecture2.pdf',
    ]);
  });
});
