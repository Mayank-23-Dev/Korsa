// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { StudyNoteItem } from '@/types/study';
import { NotesDrawer } from '../NotesDrawer';
import { compileNotesToMarkdown } from '@/utils/exportRevision';

const saveMarkdownExportMock = vi.fn(async () => 'D:/exports/compiled.md');

vi.mock('@/lib/studyApiClient', () => ({
  getStudyAPI: () => ({
    fs: {
      saveMarkdownExport: saveMarkdownExportMock,
    },
  }),
}));

const sampleNotes: StudyNoteItem[] = [
  {
    id: 'n1',
    title: 'Unit-4 N5',
    topicTitle: '5. DAC',
    content: 'Full DAC content line 1\n$$V_o = K V_{FS}$$\n[[DIAGRAM|unit4.pdf|8|FIG 1|R-2R Ladder]]',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  },
  {
    id: 'n2',
    title: 'Unit-4 N4',
    topicTitle: '4. ADC',
    content: 'Full ADC content with details and tables.\n\n| Type | Speed |\n| --- | --- |\n| Flash | Fastest |',
    createdAt: '2026-12-01T09:00:00Z',
    updatedAt: '2026-12-01T09:00:00Z',
  },
  {
    id: 'n3',
    title: 'Unit-4 N1',
    topicTitle: '1. DAS',
    content: 'DAS overview without any compression.',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
];

describe('NotesDrawer & compileNotesToMarkdown', () => {
  beforeEach(() => {
    saveMarkdownExportMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('compiles selected notes in exact numbered sequence without compression', () => {
    const compiled = compileNotesToMarkdown([sampleNotes[2], sampleNotes[0]], 'OE305');
    expect(compiled).toContain('# OE305 — Compiled Study Notes');
    expect(compiled).toContain('1. **Unit-4 N1** _(1. DAS)_');
    expect(compiled).toContain('2. **Unit-4 N5** _(5. DAC)_');
    expect(compiled).toContain('# 1. Unit-4 N1');
    expect(compiled).toContain('# 2. Unit-4 N5');
    expect(compiled).toContain(sampleNotes[2].content);
    expect(compiled).toContain(sampleNotes[0].content);

    const idx1 = compiled.indexOf('# 1. Unit-4 N1');
    const idx2 = compiled.indexOf('# 2. Unit-4 N5');
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(idx1);
  });

  it('lets the user select notes in custom numbered order and export one compiled .md file', () => {
    render(
      React.createElement(NotesDrawer, {
        isOpen: true,
        projectName: 'OE305',
        notes: sampleNotes,
        onClose: () => {},
        onUpdateNotes: () => {},
      }),
    );

    // Turn on sequence ordering mode
    fireEvent.click(screen.getByRole('button', { name: /Order/i }));

    // Pick Unit-4 N1 first (#1), then Unit-4 N5 (#2), then Unit-4 N4 (#3)
    fireEvent.click(screen.getByText('Unit-4 N1'));
    fireEvent.click(screen.getByText('Unit-4 N5'));
    fireEvent.click(screen.getByText('Unit-4 N4'));

    expect(screen.getByText('3 selected in order')).toBeTruthy();

    // Move Unit-4 N4 (currently #3) up to #2
    const moveUpButtons = screen.getAllByTitle('Move earlier in export sequence');
    fireEvent.click(moveUpButtons[1]); // Unit-4 N4 is second in sidebar list

    // Export compiled .md
    fireEvent.click(screen.getByRole('button', { name: /Export Compiled \.md \(3\)/i }));

    expect(saveMarkdownExportMock).toHaveBeenCalledTimes(1);
    const [filename, exportedMd] = saveMarkdownExportMock.mock.calls[0] as unknown as [string, string];
    expect(filename).toBe('OE305_Compiled_Notes.md');
    expect(exportedMd).toContain('# 1. Unit-4 N1');
    expect(exportedMd).toContain('# 2. Unit-4 N4');
    expect(exportedMd).toContain('# 3. Unit-4 N5');
    // Uncompressed full content preserved verbatim
    expect(exportedMd).toContain(sampleNotes[0].content);
    expect(exportedMd).toContain(sampleNotes[1].content);
    expect(exportedMd).toContain(sampleNotes[2].content);
  });

  it('renders clickable diagram buttons in Note preview and triggers onOpenDiagramToken', () => {
    const onOpenDiagramToken = vi.fn();
    render(
      React.createElement(NotesDrawer, {
        isOpen: true,
        projectName: 'OE305',
        notes: sampleNotes,
        onClose: () => {},
        onUpdateNotes: () => {},
        onOpenDiagramToken,
        onOpenSourceLink: () => {},
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Preview/i }));
    const diagramBtn = screen.getByRole('button', { name: /View Diagram: R-2R Ladder \(p\. 8\)/i });
    fireEvent.click(diagramBtn);

    expect(onOpenDiagramToken).toHaveBeenCalledTimes(1);
    expect(onOpenDiagramToken).toHaveBeenCalledWith({
      file: 'unit4.pdf',
      page: 8,
      line: undefined,
      figLabel: 'FIG 1',
      caption: 'R-2R Ladder',
    });
  });

  it('transitions cleanly from closed to open without hook-order errors and flushes typed edits on close', () => {
    const onUpdateNotes = vi.fn();
    const { rerender } = render(
      React.createElement(NotesDrawer, {
        isOpen: false,
        projectName: 'OE305',
        notes: sampleNotes,
        onClose: () => {},
        onUpdateNotes,
      }),
    );

    rerender(
      React.createElement(NotesDrawer, {
        isOpen: true,
        projectName: 'OE305',
        notes: sampleNotes,
        onClose: () => {},
        onUpdateNotes,
      }),
    );

    const titleInput = screen.getByPlaceholderText('Note title...') as HTMLInputElement;
    expect(titleInput.value).toBe('Unit-4 N5');
    fireEvent.change(titleInput, { target: { value: 'Unit-4 N5 Updated' } });

    rerender(
      React.createElement(NotesDrawer, {
        isOpen: false,
        projectName: 'OE305',
        notes: sampleNotes,
        onClose: () => {},
        onUpdateNotes,
      }),
    );

    expect(onUpdateNotes).toHaveBeenCalledTimes(1);
    const updated = onUpdateNotes.mock.calls[0][0] as StudyNoteItem[];
    expect(updated[0].title).toBe('Unit-4 N5 Updated');
  });
});
