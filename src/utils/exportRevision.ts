import type {
  ChatThread,
  FlashcardItem,
  ReaderAnnotation,
  StudyNoteItem,
  StudyProject,
  StudyTopicNode,
} from '@/types/study';
import { parseMentorContent } from '@/utils/citationParser';

function renderTopicLines(nodes: StudyTopicNode[], depth = 0): string[] {
  const lines: string[] = [];
  const badge: Record<StudyTopicNode['status'], string> = {
    mastered: '[x]',
    derived: '[~]',
    in_progress: '[/]',
    pending: '[ ]',
  };
  for (const n of nodes) {
    const indent = '  '.repeat(depth);
    lines.push(`${indent}- ${badge[n.status]} **${n.title}** _(${n.level})_`);
    if (n.children.length > 0) {
      lines.push(...renderTopicLines(n.children, depth + 1));
    }
  }
  return lines;
}

export function buildRevisionMarkdown(
  project: StudyProject,
  threads: ChatThread[],
  roadmap: StudyTopicNode[],
  flashcards: FlashcardItem[],
  annotations: ReaderAnnotation[],
): string {
  const sections: string[] = [
    `# ${project.name} — Revision & Derived Study Sheet`,
    ``,
    `- **Generated:** ${new Date().toLocaleString()}`,
    `- **Source Root:** \`${project.rootPath}\``,
    `- **Threads:** ${threads.length} | **Flashcards:** ${flashcards.length} | **Bookmarks:** ${annotations.length}`,
    ``,
    `---`,
    ``,
  ];

  if (roadmap.length > 0) {
    sections.push(`## 1. Study Roadmap & Mastery Checklist`, ``);
    sections.push(...renderTopicLines(roadmap), ``, `---`, ``);
  }

  if (annotations.length > 0) {
    sections.push(`## 2. Bookmarked Pages & Margin Notes`, ``);
    for (const a of annotations) {
      sections.push(`- **${a.title || a.relPath}** (\`${a.relPath}\` • p.${a.page}): ${a.note}`);
    }
    sections.push(``, `---`, ``);
  }

  sections.push(`## 3. Derived Standard Answers & Study Notes`, ``);
  let hasAnswers = false;
  for (const thread of threads) {
    const threadAnswers: { prompt: string; answer: string }[] = [];
    for (let i = 0; i < thread.messages.length; i++) {
      const m = thread.messages[i];
      if (m.role !== 'assistant') continue;
      const parsed = parseMentorContent(m.content);
      if (parsed.standardAnswers.length === 0) continue;
      let prompt = thread.title;
      for (let j = i - 1; j >= 0; j--) {
        if (thread.messages[j].role === 'user') {
          prompt = thread.messages[j].content.trim();
          break;
        }
      }
      for (const ans of parsed.standardAnswers) {
        threadAnswers.push({ prompt, answer: ans });
      }
    }

    if (threadAnswers.length > 0) {
      hasAnswers = true;
      sections.push(`### Thread: ${thread.title}`, ``);
      threadAnswers.forEach((item, idx) => {
        sections.push(`#### Q${idx + 1}: ${item.prompt.split('\n')[0]}`, ``, item.answer, ``);
      });
    }
  }
  if (!hasAnswers) {
    sections.push(`_No standard answers derived in threads yet._`, ``);
  }

  if (flashcards.length > 0) {
    sections.push(`---`, ``, `## 4. Active Recall Flashcards`, ``);
    flashcards.forEach((fc, idx) => {
      sections.push(`**${idx + 1}. [${fc.topicTitle}] ${fc.front}**`, ``, `> ${fc.back.replace(/\n/g, '\n> ')}`, ``);
    });
  }

  return sections.join('\n');
}

/**
 * Compiles an ordered list of StudyNoteItem entries into a single complete
 * Markdown document without compressing, truncating, or summarizing any note.
 */
export function compileNotesToMarkdown(
  orderedNotes: StudyNoteItem[],
  projectName: string,
): string {
  const safeProject = projectName.trim() || 'Study Notebook';
  const lines: string[] = [
    `# ${safeProject} — Compiled Study Notes`,
    ``,
    `- **Compiled Notes:** ${orderedNotes.length}`,
    `- **Exported:** ${new Date().toLocaleString()}`,
    ``,
    `## Sequence Index`,
    ``,
  ];

  orderedNotes.forEach((note, idx) => {
    const title = note.title.trim() || `Note ${idx + 1}`;
    const topicSuffix = note.topicTitle?.trim() ? ` _(${note.topicTitle.trim()})_` : '';
    lines.push(`${idx + 1}. **${title}**${topicSuffix}`);
  });

  orderedNotes.forEach((note, idx) => {
    const title = note.title.trim() || `Note ${idx + 1}`;
    lines.push(``, `---`, ``, `# ${idx + 1}. ${title}`, ``);
    if (note.topicTitle?.trim()) {
      lines.push(`_Topic: ${note.topicTitle.trim()}_`, ``);
    }
    lines.push(note.content ? note.content : `_Empty note._`);
  });

  lines.push(``);
  return lines.join('\n');
}
