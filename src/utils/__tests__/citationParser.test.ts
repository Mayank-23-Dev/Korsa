// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { describe, it, expect } from 'vitest';
import {
  decodeDiagramStudyUrl,
  normalizeStudyMarkdown,
  parseMentorContent,
  prepareNoteMarkdownForPreview,
  rehypeLiteralBr,
} from '../citationParser';
import { buildStudyMarkdownComponents } from '@/components/studyMarkdownComponents';

describe('citationParser', () => {
  it('extracts roadmap, standard answer cards, and clickable diagram links', () => {
    const raw = `
[[ROADMAP]]
[
  {
    "title": "Unit 2: Process Management",
    "level": "unit",
    "status": "in_progress",
    "children": [
      {
        "title": "7-State Transition Model",
        "level": "subtopic",
        "status": "pending",
        "children": [
          { "title": "Suspended Ready vs Suspended Blocked", "level": "subsubtopic", "status": "pending", "children": [] }
        ]
      }
    ]
  }
]
[[/ROADMAP]]

Check this diagram: [[DIAGRAM|CS303/Notes/FINAL NOTES/PDF/01_CS303_OS_DETAILED_NOTES.pdf|14|FIG 3|Process State Transitions]]

[[STANDARD_ANSWER]]
A process transitions from Running to Blocked when waiting on I/O.
[[DIAGRAM|MUst Notes/operating_system_unit_3.pdf|5|p.5|Many-to-one, one-to-one and many-to-many threading models]]
[[/STANDARD_ANSWER]]
    `;

    const parsed = parseMentorContent(raw);
    expect(parsed.roadmap).toHaveLength(1);
    expect(parsed.roadmap?.[0].children[0].children[0].level).toBe('subsubtopic');
    expect(parsed.standardAnswers[0]).toContain('A process transitions from Running to Blocked when waiting on I/O.');
    expect(parsed.standardAnswers[0]).toContain('study-ref://diagram?');
    expect(parsed.standardAnswers[0]).not.toContain('[[DIAGRAM|');
    expect(parsed.cleanMarkdown).toContain('study-ref://diagram?');
    expect(parsed.cleanMarkdown).toContain('> [[STD_CARD_0]]');

    const urlMatch = parsed.cleanMarkdown.match(/\((study-ref:\/\/diagram\?[^)]+)\)/);
    expect(urlMatch).not.toBeNull();
    const decoded = decodeDiagramStudyUrl(urlMatch![1]);
    expect(decoded).toEqual({
      file: 'CS303/Notes/FINAL NOTES/PDF/01_CS303_OS_DETAILED_NOTES.pdf',
      page: 14,
      line: undefined,
      figLabel: 'FIG 3',
      caption: 'Process State Transitions',
    });
  });

  it('masks partial streaming ROADMAP, FLASHCARDS, and half-typed DIAGRAM tags', () => {
    const partial = `Here is your roadmap:\n[[ROADMAP]]\n[{"title":"Unit 1","level":"unit","children":[{"title":"Booting`;
    const res1 = parseMentorContent(partial);
    expect(res1.roadmapStatus).toBe('streaming');
    expect(res1.cleanMarkdown).toContain('> [[ROADMAP_STREAMING]]');
    expect(res1.cleanMarkdown).not.toContain('"level":"unit"');

    const partialDiag = `Check [[DIAGRAM|notes.pdf|12|FIG`;
    const res2 = parseMentorContent(partialDiag);
    expect(res2.cleanMarkdown).toBe('Check');

    const partialAns = `Good intuition!\n[[STANDARD_ANSWER]]\nA semaphore is an integer variable`;
    const res3 = parseMentorContent(partialAns);
    expect(res3.standardAnswers).toEqual(['A semaphore is an integer variable']);
    expect(res3.cleanMarkdown).toContain('> [[STD_CARD_0]]');
  });

  it('heals inline $$\\begin{aligned}...\\end{aligned}$$ before headings and converts table <br> tags without KaTeX red bleed', () => {
    const raw = `
| Category | Mapped Areas |
| --- | --- |
| Behavioural | 1. Self-awareness<br>2. Career Motivation<br/>3. Adaptability |

$$\\begin{aligned} \\text{Total Weight} &= 7\\% + 9\\% \\\\ &= 16\\% \\end{aligned}$$ ##### 1. Self-awareness (Weight: $7\\%$)
**What it tests:** Genuine clarity.
`;
    const normalized = normalizeStudyMarkdown(raw);
    const html = renderToStaticMarkup(
      React.createElement(
        ReactMarkdown,
        {
          remarkPlugins: [remarkGfm, remarkMath],
          rehypePlugins: [rehypeLiteralBr, [rehypeKatex, { strict: false }]],
        },
        normalized,
      ),
    );

    expect(html).not.toContain('katex-error');
    expect(html).not.toContain('&lt;br&gt;');
    expect(html).toContain('<br/>');
    expect(html).toContain('<h5>1. Self-awareness');
  });

  it('restores legacy diagram references and renders clickable diagram & source buttons for notes', () => {
    const noteMd = [
      '## DAC Architecture',
      '> **Diagram Reference:** R-2R Ladder Circuit (`unit4.pdf`, 12)',
      '[[DIAGRAM|unit4.pdf|L45|FIG 2|Weighted Resistor Network]]',
      '[View Notes](notes.md#L10)',
    ].join('\n\n');

    const prepared = prepareNoteMarkdownForPreview(noteMd);
    expect(prepared).toContain('study-ref://diagram?');
    expect(prepared).not.toContain('[[DIAGRAM|');

    const html = renderToStaticMarkup(
      React.createElement(
        ReactMarkdown,
        {
          remarkPlugins: [remarkGfm, remarkMath],
          rehypePlugins: [rehypeLiteralBr, [rehypeKatex, { strict: false }]],
          urlTransform: (url: string) => url,
          components: buildStudyMarkdownComponents(() => {}, () => {}),
        },
        prepared,
      ),
    );

    expect(html).toContain('<button type="button"');
    expect(html).toContain('View Diagram: R-2R Ladder Circuit (p. 12)');
    expect(html).toContain('View Diagram: Weighted Resistor Network');
    expect(html).toContain('View Notes');
  });

  it('extracts and combines multiple [[ROADMAP]] blocks with trailing commas', () => {
    const raw = `
[[ROADMAP]]
[{"title":"UNIT 1: Automata","level":"unit","children":[{"title":"1. DFA","level":"topic","children":[],}],},]
[[/ROADMAP]]

[[ROADMAP]]
[{"title":"UNIT 2: CFG","level":"unit","children":[{"title":"1. Ambiguity","level":"topic","children":[]}]}]
[[/ROADMAP]]
`;
    const parsed = parseMentorContent(raw);
    expect(parsed.roadmapStatus).toBe('ready');
    expect(parsed.roadmap).toHaveLength(2);
    expect(parsed.roadmap?.[0].title).toBe('UNIT 1: Automata');
    expect(parsed.roadmap?.[1].title).toBe('UNIT 2: CFG');
    expect(parsed.cleanMarkdown).not.toContain('[[ROADMAP]]');
  });
});
