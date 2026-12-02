export interface DomWordEntry {
  index: number;
  node: Text;
  startOffset: number;
  endOffset: number;
  word: string;
  sentenceIndex: number;
  speechStart: number;
  speechEnd: number;
}

export interface DomSentenceSlice {
  sentenceIndex: number;
  startWordIndex: number;
  endWordIndex: number;
  text: string;
}

export interface DomWordMap {
  words: DomWordEntry[];
  sentences: DomSentenceSlice[];
}

const SKIP_ANCESTOR_SELECTOR = 'button, svg, pre, script, style, .katex-mathml, [aria-hidden="true"], [data-no-read="true"]';
const BLOCK_TAG_NAMES = new Set([
  'P',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'TR',
  'TD',
  'TH',
  'DIV',
  'HR',
]);

function getNearestBlockAncestor(node: Node, root: HTMLElement): HTMLElement {
  let cur: Node | null = node.parentNode;
  while (cur && cur !== root) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement;
      if (BLOCK_TAG_NAMES.has(el.tagName)) return el;
    }
    cur = cur.parentNode;
  }
  return root;
}

/**
 * Walks rendered Markdown/KaTeX DOM inside a Standard Answer card and builds a flat
 * word index grouped into sentences, skipping UI buttons, SVGs, and hidden MathML.
 */
export function buildDomWordMap(root: HTMLElement): DomWordMap {
  const words: DomWordEntry[] = [];
  const doc = root.ownerDocument || document;
  const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT
  const FILTER_ACCEPT = 1;
  const FILTER_REJECT = 2;

  const walker = doc.createTreeWalker(root, SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return FILTER_REJECT;
      if (parent.closest(SKIP_ANCESTOR_SELECTOR)) return FILTER_REJECT;
      if (!node.textContent || !/\S/.test(node.textContent)) return FILTER_REJECT;
      return FILTER_ACCEPT;
    },
  });

  let sentenceIndex = 0;
  let wordsInCurrentSentence = 0;
  let prevBlock: HTMLElement | null = null;
  let prevWordEndedSentence = false;

  let curNode = walker.nextNode();
  while (curNode) {
    const textNode = curNode as Text;
    const raw = textNode.textContent ?? '';
    const block = getNearestBlockAncestor(textNode, root);

    if (prevBlock && block !== prevBlock && wordsInCurrentSentence > 0) {
      sentenceIndex += 1;
      wordsInCurrentSentence = 0;
      prevWordEndedSentence = false;
    }
    prevBlock = block;

    const regex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(raw)) !== null) {
      const token = match[0];
      // Skip standalone decorative bullet symbols / horizontal rules
      if (/^[•·▪▸–—\-=|]+$/.test(token)) continue;

      if (prevWordEndedSentence && wordsInCurrentSentence >= 2) {
        sentenceIndex += 1;
        wordsInCurrentSentence = 0;
      }

      const idx = words.length;
      words.push({
        index: idx,
        node: textNode,
        startOffset: match.index,
        endOffset: match.index + token.length,
        word: token,
        sentenceIndex,
        speechStart: 0,
        speechEnd: 0,
      });

      wordsInCurrentSentence += 1;
      prevWordEndedSentence = /[.!?]["'”’)\]]*$/.test(token);
    }

    curNode = walker.nextNode();
  }

  // Group into sentence slices with exact character offsets matching utterance text
  const sentences: DomSentenceSlice[] = [];
  let i = 0;
  while (i < words.length) {
    const sIdx = words[i].sentenceIndex;
    const startWordIndex = i;
    const parts: string[] = [];
    let cursor = 0;

    while (i < words.length && words[i].sentenceIndex === sIdx) {
      const w = words[i];
      if (parts.length > 0) cursor += 1; // single separating space
      w.speechStart = cursor;
      cursor += w.word.length;
      w.speechEnd = cursor;
      parts.push(w.word);
      i += 1;
    }

    const mappedSentenceIdx = sentences.length;
    for (let k = startWordIndex; k < i; k += 1) {
      words[k].sentenceIndex = mappedSentenceIdx;
    }

    sentences.push({
      sentenceIndex: mappedSentenceIdx,
      startWordIndex,
      endWordIndex: i - 1,
      text: parts.join(' '),
    });
  }

  return { words, sentences };
}

/**
 * Maps a `speechSynthesis.onboundary` `charIndex` (within a spoken substring)
 * to the corresponding global word index.
 */
export function findWordIndexForCharOffset(
  wordsInSlice: DomWordEntry[],
  sliceBaseCharOffset: number,
  charIndex: number,
): number {
  if (wordsInSlice.length === 0) return -1;
  const targetChar = sliceBaseCharOffset + Math.max(0, charIndex);

  for (const w of wordsInSlice) {
    if (targetChar >= w.speechStart && targetChar <= w.speechEnd) {
      return w.index;
    }
    if (targetChar < w.speechStart) {
      return w.index;
    }
  }
  return wordsInSlice[wordsInSlice.length - 1].index;
}

/**
 * Resolves the clicked DOM word index at viewport coordinates `(clientX, clientY)`
 * for Ctrl+Click / Tap-to-Jump seeking.
 */
export function findWordIndexAtPoint(
  root: HTMLElement,
  words: DomWordEntry[],
  clientX: number,
  clientY: number,
): number {
  if (words.length === 0) return -1;
  const doc = root.ownerDocument || document;

  let caretNode: Node | null = null;
  let caretOffset = 0;

  const docWithCaret = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };

  if (typeof docWithCaret.caretRangeFromPoint === 'function') {
    const r = docWithCaret.caretRangeFromPoint(clientX, clientY);
    if (r) {
      caretNode = r.startContainer;
      caretOffset = r.startOffset;
    }
  } else if (typeof docWithCaret.caretPositionFromPoint === 'function') {
    const pos = docWithCaret.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      caretNode = pos.offsetNode;
      caretOffset = pos.offset;
    }
  }

  if (caretNode) {
    let bestOnNode = -1;
    let bestDist = Infinity;
    for (const w of words) {
      if (w.node !== caretNode) continue;
      if (caretOffset >= w.startOffset && caretOffset <= w.endOffset) {
        return w.index;
      }
      const dist = caretOffset < w.startOffset
        ? w.startOffset - caretOffset
        : caretOffset - w.endOffset;
      if (dist < bestDist) {
        bestDist = dist;
        bestOnNode = w.index;
      }
    }
    if (bestOnNode !== -1 && bestDist <= 6) {
      return bestOnNode;
    }
  }

  // Geometric nearest word fallback via Range.getBoundingClientRect()
  let nearestIdx = -1;
  let nearestScore = Infinity;
  const range = doc.createRange();

  for (const w of words) {
    try {
      range.setStart(w.node, w.startOffset);
      range.setEnd(w.node, w.endOffset);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const dx =
        clientX < rect.left
          ? rect.left - clientX
          : clientX > rect.right
            ? clientX - rect.right
            : 0;
      const dy =
        clientY < rect.top
          ? rect.top - clientY
          : clientY > rect.bottom
            ? clientY - rect.bottom
            : 0;
      const score = dy * 4 + dx; // prioritize matching line vertically
      if (score < nearestScore) {
        nearestScore = score;
        nearestIdx = w.index;
      }
    } catch {
      // ignore stale node range
    }
  }

  return nearestIdx;
}

export function pickPreferredReadAloudVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const englishVoices = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  // Prefer expressive/natural Windows & Chromium voices (Zira/Aria/Jenny/Natural/Google) over robotic legacy David
  return (
    pool.find((v) => v.localService && /zira|aria|jenny|natural|google|mark/i.test(v.name)) ||
    pool.find((v) => /aria|jenny|natural|google|zira/i.test(v.name)) ||
    pool.find((v) => v.localService) ||
    pool.find((v) => v.default) ||
    pool[0] ||
    null
  );
}

export function isHeadingWord(entry: DomWordEntry | undefined): boolean {
  let el: HTMLElement | null = entry?.node?.parentElement || null;
  for (let depth = 0; el && depth < 5; depth++) {
    if (/^H[1-6]$/.test(el.tagName)) return true;
    el = el.parentElement;
  }
  return false;
}

function normalizeSpokenWord(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === '&') return 'and';
  if (trimmed === '/') return 'or';
  if (trimmed === '→' || trimmed === '->' || trimmed === '⇒') return 'leads to';

  let out = trimmed;
  out = out.replace(/(\b)e\.g\.,?/gi, '$1for example');
  out = out.replace(/(\b)i\.e\.,?/gi, '$1that is');
  out = out.replace(/(\b)vs\.?/gi, '$1versus');
  out = out.replace(/(\b)etc\.?/gi, '$1and so on');
  out = out.replace(/([A-Za-z])\/([A-Za-z])/g, '$1 or $2');
  out = out.replace(/([A-Za-z])&([A-Za-z])/g, '$1 and $2');
  return out;
}

function extractMatchTokens(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9]+/g);
  return matches ? matches : [];
}

export function prepareSpeakableSentence(words: DomWordEntry[]): {
  spokenText: string;
  expectedCuesPerWord: number[];
} {
  const parts: string[] = [];
  const expectedCuesPerWord: number[] = [];

  for (const w of words) {
    const spoken = normalizeSpokenWord(w.word);
    if (spoken) {
      parts.push(spoken);
    }
    const tokens = extractMatchTokens(spoken);
    expectedCuesPerWord.push(tokens.length);
  }

  return {
    spokenText: parts.join(' ').replace(/\s+/g, ' ').trim(),
    expectedCuesPerWord,
  };
}

export function alignCuesToDomWords(
  words: DomWordEntry[],
  cues: Array<{ startMs: number; text: string }>,
  durationMs?: number
): number[] {
  if (words.length === 0) return [];
  if (!cues || cues.length === 0) {
    const total = Math.max(durationMs || words.length * 420, words.length * 120);
    const step = total / words.length;
    return words.map((_, i) => Math.round(i * step));
  }

  const result: number[] = [];
  let cueIdx = 0;
  let lastMs = 0;

  for (let i = 0; i < words.length; i++) {
    const spoken = normalizeSpokenWord(words[i].word);
    const tokens = extractMatchTokens(spoken);
    const fullJoined = tokens.join('');

    if (tokens.length === 0) {
      // Pure punctuation (e.g., dash/bullet) doesn't produce a speech cue
      const fallbackMs = cueIdx < cues.length ? Math.max(lastMs, cues[cueIdx].startMs) : lastMs;
      result.push(fallbackMs);
      lastMs = fallbackMs;
      continue;
    }

    if (cueIdx >= cues.length) {
      result.push(lastMs);
      continue;
    }

    const firstToken = tokens[0];
    let matchedIdx = -1;
    const lookaheadEnd = Math.min(cues.length - 1, cueIdx + 3);
    for (let k = cueIdx; k <= lookaheadEnd; k++) {
      const cueNorm = (cues[k].text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!cueNorm) continue;
      if (
        cueNorm === firstToken ||
        cueNorm === fullJoined ||
        cueNorm.startsWith(firstToken) ||
        firstToken.startsWith(cueNorm)
      ) {
        matchedIdx = k;
        break;
      }
    }

    if (matchedIdx !== -1) {
      const ms = Math.max(lastMs, cues[matchedIdx].startMs);
      result.push(ms);
      lastMs = ms;
      cueIdx = matchedIdx + 1;

      // Consume any extra sub-word cues generated from this single DOM word (e.g., "for example", "Barrier or Noise")
      const cueWasMergedWord =
        tokens.length > 1 &&
        (cues[matchedIdx].text || '').toLowerCase().replace(/[^a-z0-9]/g, '') === fullJoined;
      if (!cueWasMergedWord) {
        for (let t = 1; t < tokens.length && cueIdx < cues.length; t++) {
          const nextCueNorm = (cues[cueIdx].text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (
            nextCueNorm === tokens[t] ||
            nextCueNorm.startsWith(tokens[t]) ||
            tokens[t].startsWith(nextCueNorm)
          ) {
            cueIdx++;
          } else {
            break;
          }
        }
      }
    } else {
      const ms = Math.max(lastMs, cues[cueIdx].startMs);
      result.push(ms);
      lastMs = ms;
      cueIdx++;
    }
  }

  return result;
}

export function estimateWeightedWordCues(
  text: string,
  durationMs: number
): Array<{ startMs: number; text: string }> {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const weights = tokens.map((tok) => {
    const clean = tok.replace(/[^a-zA-Z0-9]/g, '');
    let w = Math.max(2, clean.length || 2) + 1.8;
    if (/[,;:]$/.test(tok)) w += 3.5;
    if (/[.!?]$/.test(tok)) w += 5.5;
    return w;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const safeDuration = Math.max(tokens.length * 160, durationMs || tokens.length * 360);

  let acc = 0;
  return tokens.map((tok, i) => {
    const startMs = Math.round((acc / totalWeight) * safeDuration);
    acc += weights[i];
    return { startMs, text: tok };
  });
}

export function wrapPcm16BytesAsWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Uint8Array {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) out[offset + i] = str.charCodeAt(i);
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  out.set(pcmBytes, 44);
  return out;
}

export function extractWavDurationMs(wavBytes: Uint8Array): number {
  if (wavBytes.byteLength < 44) return 0;
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const sampleRate = view.getUint32(24, true) || 24000;
  const byteRate = view.getUint32(28, true) || sampleRate * 2;
  // Scan subchunks after byte 12 to find "data" chunk length robustly
  let offset = 12;
  while (offset + 8 <= wavBytes.byteLength) {
    const id =
      String.fromCharCode(wavBytes[offset], wavBytes[offset + 1], wavBytes[offset + 2], wavBytes[offset + 3]);
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      return Math.round((size / Math.max(1, byteRate)) * 1000);
    }
    offset += 8 + size + (size % 2);
  }
  return Math.round(((wavBytes.byteLength - 44) / Math.max(1, byteRate)) * 1000);
}

export function concatWavSegments(wavChunks: Uint8Array[]): Uint8Array {
  if (wavChunks.length === 0) return new Uint8Array(0);
  if (wavChunks.length === 1) return wavChunks[0];

  const first = wavChunks[0];
  const view0 = new DataView(first.buffer, first.byteOffset, first.byteLength);
  const channels = first.byteLength >= 24 ? view0.getUint16(22, true) : 1;
  const sampleRate = first.byteLength >= 28 ? view0.getUint32(24, true) : 24000;
  const bitsPerSample = first.byteLength >= 36 ? view0.getUint16(34, true) : 16;

  const pcmSlices: Uint8Array[] = [];
  let totalPcmBytes = 0;
  for (const wav of wavChunks) {
    if (wav.byteLength <= 44) continue;
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    let off = 12;
    let found = false;
    while (off + 8 <= wav.byteLength) {
      const id = String.fromCharCode(wav[off], wav[off + 1], wav[off + 2], wav[off + 3]);
      const sz = view.getUint32(off + 4, true);
      if (id === 'data') {
        const end = Math.min(wav.byteLength, off + 8 + sz);
        const slice = wav.subarray(off + 8, end);
        pcmSlices.push(slice);
        totalPcmBytes += slice.byteLength;
        found = true;
        break;
      }
      off += 8 + sz + (sz % 2);
    }
    if (!found) {
      const slice = wav.subarray(44);
      pcmSlices.push(slice);
      totalPcmBytes += slice.byteLength;
    }
  }

  const combinedPcm = new Uint8Array(totalPcmBytes);
  let cursor = 0;
  for (const slice of pcmSlices) {
    combinedPcm.set(slice, cursor);
    cursor += slice.byteLength;
  }
  return wrapPcm16BytesAsWav(combinedPcm, sampleRate, channels, bitsPerSample);
}

export function stripMarkdownForSpeech(content: string): string {
  return content
    .replace(/\[\[(?:DIAGRAM|ROADMAP_ACTIVE|ROADMAP_DONE|ROADMAP_DERIVED|STANDARD_ANSWER)[^\]]*\]\]/g, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function buildFallbackEngagingScript(content: string): string {
  const clean = stripMarkdownForSpeech(content);
  const lines = clean
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3);
  if (lines.length === 0) return clean;
  const topic = lines[0].slice(0, 90);
  const rest = lines.slice(1, 8);
  const intro = `Let's make "${topic}" super easy to picture and remember for your exam!`;
  const body = rest
    .map((line, idx) => {
      if (idx === 0) return `First, think about what's really happening here: ${line}`;
      if (idx === rest.length - 1) return `And here is the key exam takeaway to lock in: ${line}`;
      return idx % 2 === 1 ? `Next, notice how this connects: ${line}` : line;
    })
    .join(' ');
  return `${intro} ${body}`.replace(/\s+/g, ' ').trim();
}

export interface DomSpeechSegment {
  segmentIndex: number;
  startWordIndex: number;
  endWordIndex: number;
  spokenText: string;
  isHeading: boolean;
}

/**
 * Merges short consecutive DOM sentences into <= maxChars chunks (and splits over-long
 * sentences at word boundaries) to stay cleanly within Groq Orpheus per-request limits
 * while preserving exact startWordIndex..endWordIndex DOM tracking.
 */
export function buildDomSpeechSegments(map: DomWordMap, maxChars = 185): DomSpeechSegment[] {
  if (!map.words || map.words.length === 0) return [];
  const segments: DomSpeechSegment[] = [];

  let curStart = -1;
  let curEnd = -1;
  let curParts: string[] = [];
  let curLen = 0;
  let curHeading = false;

  const flush = () => {
    if (curStart < 0 || curEnd < curStart || curParts.length === 0) return;
    segments.push({
      segmentIndex: segments.length,
      startWordIndex: curStart,
      endWordIndex: curEnd,
      spokenText: curParts.join(' ').replace(/\s+/g, ' ').trim(),
      isHeading: curHeading,
    });
    curStart = -1;
    curEnd = -1;
    curParts = [];
    curLen = 0;
    curHeading = false;
  };

  for (const s of map.sentences) {
    const sentWords = map.words.slice(s.startWordIndex, s.endWordIndex + 1);
    if (sentWords.length === 0) continue;
    const { spokenText } = prepareSpeakableSentence(sentWords);
    if (!spokenText) continue;

    const sentHeading = isHeadingWord(sentWords[0]);
    const sep = curStart >= 0 && curParts.length > 0 && !/[.!?]$/.test(curParts[curParts.length - 1]) ? '. ' : ' ';
    const candidateLen = curStart >= 0 ? curLen + sep.length + spokenText.length : spokenText.length;

    if (curStart >= 0 && candidateLen <= maxChars && !sentHeading) {
      if (sep === '. ') curParts[curParts.length - 1] += '.';
      curParts.push(spokenText);
      curEnd = s.endWordIndex;
      curLen = curParts.join(' ').length;
      continue;
    }

    flush();

    if (spokenText.length <= maxChars) {
      curStart = s.startWordIndex;
      curEnd = s.endWordIndex;
      curParts = [spokenText];
      curLen = spokenText.length;
      curHeading = sentHeading;
      if (sentHeading) flush();
      continue;
    }

    // Split an individual >maxChars sentence strictly along DOM word boundaries
    let wordGroupStart = s.startWordIndex;
    let groupParts: string[] = [];
    let groupLen = 0;
    for (let wi = s.startWordIndex; wi <= s.endWordIndex; wi++) {
      const w = map.words[wi];
      const wSpoken = normalizeSpokenWord(w.word);
      if (!wSpoken) continue;
      const nextLen = groupParts.length > 0 ? groupLen + 1 + wSpoken.length : wSpoken.length;
      if (groupParts.length > 0 && nextLen > maxChars) {
        segments.push({
          segmentIndex: segments.length,
          startWordIndex: wordGroupStart,
          endWordIndex: wi - 1,
          spokenText: groupParts.join(' ').trim(),
          isHeading: sentHeading && wordGroupStart === s.startWordIndex,
        });
        wordGroupStart = wi;
        groupParts = [wSpoken];
        groupLen = wSpoken.length;
      } else {
        groupParts.push(wSpoken);
        groupLen = nextLen;
      }
    }
    if (groupParts.length > 0) {
      segments.push({
        segmentIndex: segments.length,
        startWordIndex: wordGroupStart,
        endWordIndex: s.endWordIndex,
        spokenText: groupParts.join(' ').trim(),
        isHeading: sentHeading && wordGroupStart === s.startWordIndex,
      });
    }
  }

  flush();
  return segments;
}
