import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  assertInsideRoot,
  renameEntryOnDisk,
  validateEntryName,
} from '../fileOps';

describe('fileOps', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'socratic-fileops-'));
    fs.mkdirSync(path.join(tmpRoot, 'Unit 1'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'Unit 1', 'notes.md'), '# Unit 1', 'utf-8');
    fs.writeFileSync(path.join(tmpRoot, 'Unit 1', 'other.md'), '# Other', 'utf-8');
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('blocks path traversal and root modification', () => {
    expect(() => assertInsideRoot(tmpRoot, '../outside.txt')).toThrow();
    expect(() => assertInsideRoot(tmpRoot, '.')).toThrow();
    expect(() => assertInsideRoot(tmpRoot, '')).toThrow();
  });

  it('validates entry names against Windows reserved characters', () => {
    expect(validateEntryName('  Unit 2.pdf  ')).toBe('Unit 2.pdf');
    expect(() => validateEntryName('bad/name.pdf')).toThrow();
    expect(() => validateEntryName('bad:name.pdf')).toThrow();
    expect(() => validateEntryName('trailing.')).toThrow();
    expect(() => validateEntryName('   ')).toThrow();
  });

  it('renames files and folders cleanly while preventing sibling collisions', () => {
    const fileRes = renameEntryOnDisk(tmpRoot, 'Unit 1/notes.md', 'renamed.md');
    expect(fileRes.newRelPath).toBe('Unit 1/renamed.md');
    expect(fileRes.isDir).toBe(false);
    expect(fs.existsSync(path.join(tmpRoot, 'Unit 1', 'renamed.md'))).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, 'Unit 1', 'notes.md'))).toBe(false);

    expect(() => renameEntryOnDisk(tmpRoot, 'Unit 1/renamed.md', 'other.md')).toThrow(/already exists/);

    const dirRes = renameEntryOnDisk(tmpRoot, 'Unit 1', 'Unit 1 Revised');
    expect(dirRes.newRelPath).toBe('Unit 1 Revised');
    expect(dirRes.isDir).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, 'Unit 1 Revised', 'renamed.md'))).toBe(true);
  });
});
