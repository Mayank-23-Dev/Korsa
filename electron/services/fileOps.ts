import fs from 'node:fs';
import path from 'node:path';

const INVALID_WIN_CHARS = /[<>:"/\\|?*\x00-\x1f]/;

export function assertInsideRoot(rootPath: string, relPath: string): string {
  const resolvedRoot = path.resolve(rootPath);
  const cleanedRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanedRel || cleanedRel === '.') {
    throw new Error('Cannot modify the project root directory itself.');
  }
  const candidate = path.resolve(resolvedRoot, cleanedRel);
  const relativeCheck = path.relative(resolvedRoot, candidate);
  if (
    !relativeCheck ||
    relativeCheck === '.' ||
    relativeCheck.startsWith('..') ||
    path.isAbsolute(relativeCheck)
  ) {
    throw new Error(`Path escapes project root: ${relPath}`);
  }
  return candidate;
}

export function validateEntryName(newName: string): string {
  const trimmed = newName.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error('Name cannot be empty.');
  }
  if (INVALID_WIN_CHARS.test(trimmed)) {
    throw new Error('Name contains invalid characters (< > : " / \\ | ? *).');
  }
  if (trimmed.endsWith('.') || trimmed.endsWith(' ')) {
    throw new Error('Name cannot end with a space or period.');
  }
  return trimmed;
}

export interface RenameResult {
  oldRelPath: string;
  newRelPath: string;
  oldAbsPath: string;
  newAbsPath: string;
  isDir: boolean;
}

export function renameEntryOnDisk(
  rootPath: string,
  oldRelPath: string,
  newName: string,
): RenameResult {
  const oldAbsPath = assertInsideRoot(rootPath, oldRelPath);
  if (!fs.existsSync(oldAbsPath)) {
    throw new Error(`Item no longer exists: ${oldRelPath}`);
  }

  const validName = validateEntryName(newName);
  const parentDir = path.dirname(oldAbsPath);
  const newAbsPath = path.join(parentDir, validName);
  const resolvedRoot = path.resolve(rootPath);
  const newRelPath = path.relative(resolvedRoot, newAbsPath).replace(/\\/g, '/');

  if (oldAbsPath === newAbsPath) {
    return {
      oldRelPath: oldRelPath.replace(/\\/g, '/'),
      newRelPath,
      oldAbsPath,
      newAbsPath,
      isDir: fs.statSync(oldAbsPath).isDirectory(),
    };
  }

  // Allow case-only renames on case-insensitive Windows filesystems, otherwise block collisions
  const sameNameDifferentCase =
    path.basename(oldAbsPath).toLowerCase() === validName.toLowerCase();
  if (!sameNameDifferentCase && fs.existsSync(newAbsPath)) {
    throw new Error(`An item named "${validName}" already exists in this folder.`);
  }

  const isDir = fs.statSync(oldAbsPath).isDirectory();
  fs.renameSync(oldAbsPath, newAbsPath);

  return {
    oldRelPath: oldRelPath.replace(/\\/g, '/'),
    newRelPath,
    oldAbsPath,
    newAbsPath,
    isDir,
  };
}
