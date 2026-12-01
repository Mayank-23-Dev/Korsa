import { describe, it, expect } from 'vitest';
import { decodeDiagramStudyUrl, parseMentorContent } from '../citationParser';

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
});
