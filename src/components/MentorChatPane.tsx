import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  Send,
  Square,
  Lightbulb,
  CheckCheck,
  BookOpenCheck,
  Eye,
  Cpu,
  ChevronDown,
  ChevronUp,
  Terminal,
  AlertTriangle,
  Sparkles,
  FileText,
  Folder,
  X,
  Plus,
  Download,
  PenTool,
  Timer,
  Award,
  Mic,
  MicOff,
  Globe,
  ListTree,
  Layers,
  Zap,
  ImagePlus,
  NotebookPen,
  Check,
  SlidersHorizontal,
  Radio,
  Volume2,
  VolumeX,
  Loader2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
} from 'lucide-react';
import { Select } from '@/components/ui/select';
import { transcribeVoiceAudio } from '@/lib/aiStreamClient';
import { getStudyAPI, isElectronDesktop } from '@/lib/studyApiClient';
import {
  alignCuesToDomWords,
  buildDomSpeechSegments,
  buildDomWordMap,
  findWordIndexAtPoint,
  type DomSpeechSegment,
  type DomWordMap,
} from '@/utils/interactiveReadAloud';
import type {
  AgyModelInfo,
  AiProviderConfig,
  ChatMessage,
  ChatThread,
  ExamMarkTier,
  MentorMode,
  StudyActivityMode,
  StudyTopicNode,
  TtsVoiceInfo,
} from '@/types/study';
import {
  convertDiagramTokens,
  parseMentorContent,
  rehypeLiteralBr,
  type ParsedDiagramToken,
} from '@/utils/citationParser';
import { buildStudyMarkdownComponents } from '@/components/studyMarkdownComponents';

export interface DroppedChatSourceRef {
  relPath: string;
  name: string;
  isDir: boolean;
}

interface AttachedPhoto {
  id: string;
  name: string;
  absPath: string;
  previewUrl: string;
  ocrText?: string;
  ocrPending?: boolean;
}

interface MentorChatPaneProps {
  projectName: string;
  threads: ChatThread[];
  activeThreadId: string;
  messages: ChatMessage[];
  isStreaming: boolean;
  mentorMode: MentorMode;
  studyMode: StudyActivityMode;
  pyqMarks: ExamMarkTier;
  models: AgyModelInfo[];
  selectedModel: string;
  activeTopic: StudyTopicNode | null;
  selectedSourceCount: number;
  tokenSaver: boolean;
  focusedRefs: DroppedChatSourceRef[];
  onSelectThread: (threadId: string) => void;
  onCreateThread: (title?: string) => void;
  onDeleteThread: (threadId: string) => void;
  onChangeMentorMode: (mode: MentorMode) => void;
  onChangeStudyMode: (mode: StudyActivityMode) => void;
  onChangePyqMarks: (marks: ExamMarkTier) => void;
  onChangeModel: (slug: string) => void;
  onChangeTokenSaver: (enabled: boolean) => void;
  onSendMessage: (text: string) => void;
  onStopStreaming: () => void;
  onExportRevision: () => void;
  onOpenScratchpad: () => void;
  onOpenAiSettings?: () => void;
  onOpenDiagramToken: (token: ParsedDiagramToken) => void;
  onOpenSourceLink: (href: string, label?: string) => void;
  onSaveToNotes: (title: string, content: string) => void;
  onDropSourceRef: (ref: DroppedChatSourceRef) => void;
  onRemoveFocusedRef: (relPath: string) => void;
}

function cleanTextForNote(raw: string): string {
  const stripped = raw
    .replace(/(?:```[a-z]*\s*\n?)?\[\[ROADMAP\]\][\s\S]*?\[\[\/ROADMAP\]\](?:\s*```)?/gi, '')
    .replace(/(?:```[a-z]*\s*\n?)?\[\[FLASHCARDS\]\][\s\S]*?\[\[\/FLASHCARDS\]\](?:\s*```)?/gi, '')
    .replace(/\[\[ROADMAP_(?:ACTIVE|DERIVED)\|[^\]]+\]\]\s*/gi, '')
    .replace(/\[\[STANDARD_ANSWER\]\]\s*/gi, '\n### Standard Answer\n\n')
    .replace(/\[\[\/STANDARD_ANSWER\]\]/gi, '\n');

  return convertDiagramTokens(stripped).replace(/\n{3,}/g, '\n\n').trim();
}

interface ReadAloudController {
  id: number;
  togglePlayPause: () => void;
  stop: () => void;
  jumpSentence: (delta: -1 | 1) => void;
  getReadState: () => 'idle' | 'playing' | 'paused';
  isOpen: () => boolean;
  isEnabled: () => boolean;
}

interface CachedSentenceAudio {
  audioUrl: string;
  wordCuesMs: number[];
}

const READ_SPEED_OPTIONS = [0.85, 1, 1.2, 1.4, 1.75] as const;
const TTS_VOICE_STORAGE_KEY = 'korsa_tts_voice';
const PREFERRED_AI_VOICE_IDS = [
  'groq:troy',
  'groq:hannah',
  'groq:daniel',
  'groq:diana',
  'groq:autumn',
  'groq:austin',
];

let nextStandardCardId = 1;
const standardCardRegistry: ReadAloudController[] = [];
let activeReadAloudController: ReadAloudController | null = null;
let globalReadShortcutsAttached = false;

function fetchAvailableTtsVoices(): Promise<TtsVoiceInfo[]> {
  return getStudyAPI()
    .tts.listVoices()
    .then((list) => (Array.isArray(list) ? list : []))
    .catch(() => []);
}

function chooseDefaultTtsVoice(voices: TtsVoiceInfo[]): string {
  if (voices.length === 0) return '';
  try {
    const saved = window.localStorage.getItem(TTS_VOICE_STORAGE_KEY);
    if (saved && voices.some((v) => v.id === saved)) return saved;
  } catch {
    // ignore storage errors
  }
  for (const preferred of PREFERRED_AI_VOICE_IDS) {
    const found = voices.find((v) => v.id.toLowerCase() === preferred.toLowerCase());
    if (found) return found.id;
  }
  return voices[0].id || voices[0].name;
}

function base64ToAudioObjectUrl(base64: string, mimeType = 'audio/wav'): string {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

function ensureGlobalReadShortcuts(): void {
  if (globalReadShortcutsAttached || typeof window === 'undefined') return;
  globalReadShortcutsAttached = true;

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    const targetEl = e.target as HTMLElement | null;
    const inTextField =
      targetEl?.closest('input, textarea, select, [contenteditable="true"]') !== null;

    const getTargetController = (): ReadAloudController | null => {
      if (
        activeReadAloudController &&
        activeReadAloudController.isOpen() &&
        activeReadAloudController.isEnabled()
      ) {
        return activeReadAloudController;
      }
      for (let i = standardCardRegistry.length - 1; i >= 0; i--) {
        if (standardCardRegistry[i].isOpen() && standardCardRegistry[i].isEnabled()) {
          return standardCardRegistry[i];
        }
      }
      return standardCardRegistry.find((c) => c.isEnabled()) || null;
    };

    // Alt+P -> Global Play / Pause for Read Aloud
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'p') {
      const ctrl = getTargetController();
      if (!ctrl) return;
      e.preventDefault();
      ctrl.togglePlayPause();
      return;
    }

    // Alt+S -> Global Stop for Read Aloud
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 's') {
      const ctrl = activeReadAloudController ?? getTargetController();
      if (!ctrl || ctrl.getReadState() === 'idle') return;
      e.preventDefault();
      ctrl.stop();
      return;
    }

    if (inTextField) return;

    // Space -> Play / Pause when Read Aloud is active/paused (doesn't hijack normal page scroll when idle)
    if (
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      (e.code === 'Space' || e.key === ' ')
    ) {
      const ctrl = activeReadAloudController;
      if (!ctrl || ctrl.getReadState() === 'idle') return;
      if (targetEl?.closest('button, a, [role="button"], select')) return;
      e.preventDefault();
      ctrl.togglePlayPause();
      return;
    }

    // Escape -> Stop active Read Aloud unless Doubt modal or listbox dropdown is open
    if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (document.querySelector('[data-doubt-overlay], [role="listbox"]')) return;
      const ctrl = activeReadAloudController;
      if (ctrl && ctrl.getReadState() !== 'idle') {
        ctrl.stop();
      }
      return;
    }

    // Ctrl+ArrowLeft / Ctrl+ArrowRight -> Previous / Next sentence while reading
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const ctrl = activeReadAloudController;
      if (!ctrl || ctrl.getReadState() === 'idle') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        ctrl.jumpSentence(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        ctrl.jumpSentence(1);
      }
    }
  });
}

const StandardAnswerCard: React.FC<{
  content: string;
  defaultOpen?: boolean;
  markdownComponents: ReturnType<typeof buildStudyMarkdownComponents>;
  onSaveNote?: () => void;
}> = ({ content, defaultOpen = true, markdownComponents, onSaveNote }) => {
  const [open, setOpen] = useState(defaultOpen);
  const [justSaved, setJustSaved] = useState(false);
  const [readState, setReadState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [isBuffering, setIsBuffering] = useState(false);
  const [activeWordIndex, setActiveWordIndex] = useState<number>(-1);
  const [totalWords, setTotalWords] = useState<number>(0);
  const [rateIdx, setRateIdx] = useState<number>(1);
  const [tapJumpMode, setTapJumpMode] = useState(false);
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const [nativeVoices, setNativeVoices] = useState<TtsVoiceInfo[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<string>('');
  const [storyMode, setStoryMode] = useState(false);
  const [engagingScript, setEngagingScript] = useState<string | null>(null);
  const [engagingEngine, setEngagingEngine] = useState<string>('');
  const [isGeneratingStory, setIsGeneratingStory] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [wordHighlightRect, setWordHighlightRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const cardIdRef = useRef<number>(nextStandardCardId++);
  const proseBodyRef = useRef<HTMLDivElement | null>(null);
  const storyBodyRef = useRef<HTMLDivElement | null>(null);
  const wordMapRef = useRef<DomWordMap | null>(null);
  const segmentsRef = useRef<DomSpeechSegment[]>([]);
  const playTokenRef = useRef(0);
  const startTimerRef = useRef<number | null>(null);
  const syncRafRef = useRef<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sentenceCacheRef = useRef<Map<string, Promise<CachedSentenceAudio | { error: string }>>>(new Map());
  const wavUrlsRef = useRef<Set<string>>(new Set());
  const currentSentenceIdxRef = useRef<number>(-1);
  const currentWordCuesRef = useRef<number[]>([]);
  const pausedByJumpRef = useRef(false);

  const openRef = useRef(open);
  openRef.current = open;
  const storyModeRef = useRef(storyMode);
  storyModeRef.current = storyMode;
  const readStateRef = useRef<'idle' | 'playing' | 'paused'>('idle');
  readStateRef.current = readState;
  const activeWordRef = useRef<number>(-1);
  activeWordRef.current = activeWordIndex;
  const rate = READ_SPEED_OPTIONS[rateIdx];
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const selectedVoiceRef = useRef(selectedVoice);
  selectedVoiceRef.current = selectedVoice;

  // Read Aloud & Interesting Story are strictly active only when a Groq key is configured
  const hasGroqTts = nativeVoices.length > 0;
  const hasModelTtsRef = useRef(hasGroqTts);
  hasModelTtsRef.current = hasGroqTts;

  // Load Groq Orpheus voices on mount and refresh whenever AI Keys are saved
  useEffect(() => {
    let alive = true;
    const loadVoices = () => {
      void fetchAvailableTtsVoices().then((voices) => {
        if (!alive) return;
        setNativeVoices(voices);
        if (voices.length === 0) {
          setSelectedVoice('');
          if (readStateRef.current !== 'idle') {
            stopReadingRef.current();
          }
          return;
        }
        setSelectedVoice((prev) =>
          prev && voices.some((v) => v.id === prev) ? prev : chooseDefaultTtsVoice(voices),
        );
      });
    };
    loadVoices();
    window.addEventListener('korsa-ai-config-changed', loadVoices);
    return () => {
      alive = false;
      window.removeEventListener('korsa-ai-config-changed', loadVoices);
    };
  }, []);

  const getActiveBodyEl = (forStory?: boolean): HTMLDivElement | null => {
    const useStory = forStory !== undefined ? forStory : storyModeRef.current;
    return useStory && storyBodyRef.current ? storyBodyRef.current : proseBodyRef.current;
  };

  const stopRafSync = () => {
    if (syncRafRef.current !== null) {
      window.cancelAnimationFrame(syncRafRef.current);
      syncRafRef.current = null;
    }
  };

  const stopNativeAudioElement = () => {
    stopRafSync();
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
    currentSentenceIdxRef.current = -1;
    currentWordCuesRef.current = [];
  };

  const clearVisualHighlights = () => {
    setWordHighlightRect(null);
    try {
      const cssAny = CSS as unknown as { highlights?: Map<string, unknown> };
      cssAny.highlights?.delete('korsa-read-word');
      cssAny.highlights?.delete('korsa-read-sentence');
    } catch {
      // ignore browsers without CSS Custom Highlight API
    }
  };

  const applyVisualWordHighlight = (idx: number) => {
    const bodyEl = getActiveBodyEl();
    const map = wordMapRef.current;
    if (!bodyEl || !map || idx < 0 || idx >= map.words.length) {
      clearVisualHighlights();
      return;
    }

    const entry = map.words[idx];
    const sentence = map.sentences[entry.sentenceIndex];
    try {
      const wordRange = document.createRange();
      wordRange.setStart(entry.node, entry.startOffset);
      wordRange.setEnd(entry.node, entry.endOffset);

      const wordRect = wordRange.getBoundingClientRect();
      const bodyRect = bodyEl.getBoundingClientRect();
      if (wordRect.width > 0 && wordRect.height > 0) {
        setWordHighlightRect({
          left: wordRect.left - bodyRect.left - 3,
          top: wordRect.top - bodyRect.top - 1,
          width: wordRect.width + 6,
          height: wordRect.height + 2,
        });

        // Keep read-aloud cursor comfortably visible inside the scroll container
        if (wordRect.top < 88 || wordRect.bottom > window.innerHeight - 108) {
          const anchor = entry.node.parentElement;
          anchor?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }

      const cssAny = CSS as unknown as {
        highlights?: Map<string, unknown>;
      };
      const HighlightCtor = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown })
        .Highlight;
      if (cssAny.highlights && HighlightCtor) {
        cssAny.highlights.set('korsa-read-word', new HighlightCtor(wordRange));

        if (sentence) {
          const firstW = map.words[sentence.startWordIndex];
          const lastW = map.words[sentence.endWordIndex];
          if (firstW && lastW) {
            const sentRange = document.createRange();
            sentRange.setStart(firstW.node, firstW.startOffset);
            sentRange.setEnd(lastW.node, lastW.endOffset);
            cssAny.highlights.set('korsa-read-sentence', new HighlightCtor(sentRange));
          }
        }
      }
    } catch {
      clearVisualHighlights();
    }
  };

  const getOrSynthesizeSegment = (
    segIdx: number,
    voiceName: string,
  ): Promise<CachedSentenceAudio | { error: string }> => {
    const map = wordMapRef.current;
    const seg = segmentsRef.current[segIdx];
    if (!map || !seg || !seg.spokenText) {
      return Promise.resolve({ error: 'Nothing to read' });
    }
    const segWords = map.words.slice(seg.startWordIndex, seg.endWordIndex + 1);
    const cacheKey = `${voiceName || 'groq:troy'}::${storyModeRef.current ? 'story' : 'exact'}::${segIdx}::${seg.spokenText}`;
    const existing = sentenceCacheRef.current.get(cacheKey);
    if (existing) return existing;

    const promise = getStudyAPI()
      .tts.speak({
        text: seg.spokenText,
        voice: voiceName || 'groq:troy',
        isHeading: seg.isHeading,
        styleMode: storyModeRef.current ? 'engaging' : 'exact',
      })
      .then((res): CachedSentenceAudio | { error: string } => {
        const payload = res.audioBase64 || res.wavBase64;
        if (!res.ok || !payload) {
          sentenceCacheRef.current.delete(cacheKey);
          return { error: res.error || 'Groq Orpheus TTS error' };
        }
        const audioUrl = base64ToAudioObjectUrl(payload, res.mimeType || 'audio/wav');
        wavUrlsRef.current.add(audioUrl);
        const wordCuesMs = alignCuesToDomWords(segWords, res.cues || []);
        return { audioUrl, wordCuesMs };
      })
      .catch((err) => {
        sentenceCacheRef.current.delete(cacheKey);
        return { error: err instanceof Error ? err.message : 'Groq TTS request failed' };
      });

    sentenceCacheRef.current.set(cacheKey, promise);
    return promise;
  };

  const stopReading = () => {
    playTokenRef.current += 1;
    pausedByJumpRef.current = false;
    setIsBuffering(false);
    setTtsError(null);
    if (startTimerRef.current !== null) {
      window.clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    stopNativeAudioElement();
    if (activeReadAloudController?.id === cardIdRef.current) {
      activeReadAloudController = null;
    }
    setReadState('idle');
    setActiveWordIndex(-1);
    clearVisualHighlights();
  };

  const stopReadingRef = useRef(stopReading);
  stopReadingRef.current = stopReading;

  const speakFromWordIndex = (
    startIdx: number,
    rateOverride?: number,
    voiceOverride?: string,
    forStoryOverride?: boolean,
  ) => {
    if (!hasModelTtsRef.current) return;
    const bodyEl = getActiveBodyEl(forStoryOverride);
    if (!bodyEl) return;

    const map = buildDomWordMap(bodyEl);
    wordMapRef.current = map;
    const segments = buildDomSpeechSegments(map, 185);
    segmentsRef.current = segments;
    setTotalWords(map.words.length);
    if (map.words.length === 0 || segments.length === 0) return;

    const clampedIdx = Math.max(0, Math.min(startIdx, map.words.length - 1));
    const effectiveRate = rateOverride ?? rateRef.current;
    const effectiveVoice = voiceOverride ?? selectedVoiceRef.current;
    const targetSeg =
      segments.find((s) => clampedIdx >= s.startWordIndex && clampedIdx <= s.endWordIndex) ||
      segments[0];
    if (!targetSeg) return;

    // Register this card as the active global Read Aloud controller
    if (activeReadAloudController && activeReadAloudController.id !== cardIdRef.current) {
      activeReadAloudController.stop();
    }
    activeReadAloudController = controllerRef.current;
    setTtsError(null);

    // Fast 0ms seek inside already-loaded Groq Orpheus WAV on the same batched segment!
    if (
      !voiceOverride &&
      forStoryOverride === undefined &&
      audioRef.current &&
      currentSentenceIdxRef.current === targetSeg.segmentIndex &&
      currentWordCuesRef.current.length > 0 &&
      readStateRef.current !== 'idle'
    ) {
      pausedByJumpRef.current = false;
      const localIdx = Math.max(0, clampedIdx - targetSeg.startWordIndex);
      const targetSec = Math.max(0, (currentWordCuesRef.current[localIdx] ?? 0) / 1000);
      try {
        audioRef.current.currentTime = targetSec;
        audioRef.current.playbackRate = effectiveRate;
        setReadState('playing');
        setActiveWordIndex(clampedIdx);
        applyVisualWordHighlight(clampedIdx);
        void audioRef.current.play();
        return;
      } catch {
        // fall through to clean reload if seek failed
      }
    }

    const token = (playTokenRef.current += 1);
    pausedByJumpRef.current = false;
    if (startTimerRef.current !== null) {
      window.clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    stopNativeAudioElement();

    setReadState('playing');
    setActiveWordIndex(clampedIdx);
    applyVisualWordHighlight(clampedIdx);

    const playGroqSegment = async (segIdx: number, entryWordIdx: number) => {
      if (token !== playTokenRef.current) return;
      const curMap = wordMapRef.current;
      const curSeg = segmentsRef.current[segIdx];
      if (!curMap || !curSeg) {
        stopReadingRef.current();
        return;
      }

      setIsBuffering(true);
      const cached = await getOrSynthesizeSegment(segIdx, effectiveVoice);
      if (token !== playTokenRef.current) return;
      setIsBuffering(false);

      if ('error' in cached) {
        setTtsError(cached.error);
        setReadState('paused');
        return;
      }

      // Conservatively prefetch only the immediate next <=185-char segment while playing
      if (segIdx + 1 < segmentsRef.current.length) {
        void getOrSynthesizeSegment(segIdx + 1, effectiveVoice);
      }

      const audio = new Audio(cached.audioUrl);
      audioRef.current = audio;
      currentSentenceIdxRef.current = segIdx;
      currentWordCuesRef.current = cached.wordCuesMs;
      audio.playbackRate = rateRef.current;

      const localStartIdx = Math.max(0, entryWordIdx - curSeg.startWordIndex);
      const initialSeekSec = Math.max(0, (cached.wordCuesMs[localStartIdx] ?? 0) / 1000);

      let lastPaintedIdx = -1;
      const syncHighlightFrame = () => {
        if (token !== playTokenRef.current || audioRef.current !== audio) return;
        if (readStateRef.current === 'playing' && !audio.paused) {
          const nowMs = audio.currentTime * 1000;
          const cues = cached.wordCuesMs;
          let matchedLocal = localStartIdx;
          for (let i = 0; i < cues.length; i++) {
            if (cues[i] <= nowMs + 28) {
              matchedLocal = i;
            } else {
              break;
            }
          }
          const globalIdx = curSeg.startWordIndex + matchedLocal;
          if (globalIdx !== lastPaintedIdx && globalIdx < curMap.words.length) {
            lastPaintedIdx = globalIdx;
            setActiveWordIndex(globalIdx);
            applyVisualWordHighlight(globalIdx);
          }
        }
        syncRafRef.current = window.requestAnimationFrame(syncHighlightFrame);
      };

      audio.onended = () => {
        if (token !== playTokenRef.current || audioRef.current !== audio) return;
        stopRafSync();
        const nextSegIdx = segIdx + 1;
        if (nextSegIdx < segmentsRef.current.length) {
          void playGroqSegment(nextSegIdx, segmentsRef.current[nextSegIdx].startWordIndex);
        } else {
          stopReadingRef.current();
        }
      };

      audio.onerror = () => {
        if (token !== playTokenRef.current) return;
        stopRafSync();
        setTtsError('Audio playback failed cleanly.');
        setReadState('paused');
      };

      const startPlayback = async () => {
        if (token !== playTokenRef.current || audioRef.current !== audio) return;
        if (initialSeekSec > 0.02) {
          try {
            audio.currentTime = initialSeekSec;
          } catch {
            // ignore seek clamp
          }
        }
        try {
          audio.playbackRate = rateRef.current;
          await audio.play();
          if (token !== playTokenRef.current) return;
          syncRafRef.current = window.requestAnimationFrame(syncHighlightFrame);
        } catch {
          if (token === playTokenRef.current) {
            setReadState('paused');
          }
        }
      };

      if (audio.readyState >= 1) {
        void startPlayback();
      } else {
        audio.addEventListener('loadedmetadata', () => void startPlayback(), { once: true });
      }
    };

    void playGroqSegment(targetSeg.segmentIndex, clampedIdx);
  };

  const togglePlayPause = () => {
    if (!hasModelTtsRef.current) return;
    if (!openRef.current) setOpen(true);

    if (readStateRef.current === 'playing') {
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {
          // ignore
        }
        stopRafSync();
        setIsBuffering(false);
        setReadState('paused');
        return;
      }
      playTokenRef.current += 1;
      setIsBuffering(false);
      setReadState('paused');
      return;
    }

    if (readStateRef.current === 'paused') {
      if (
        audioRef.current &&
        !pausedByJumpRef.current &&
        currentSentenceIdxRef.current >= 0
      ) {
        try {
          setTtsError(null);
          audioRef.current.playbackRate = rateRef.current;
          setReadState('playing');
          void audioRef.current.play();
          const curAudio = audioRef.current;
          const segIdx = currentSentenceIdxRef.current;
          const cues = currentWordCuesRef.current;
          const token = playTokenRef.current;
          const curMap = wordMapRef.current;
          const seg = segmentsRef.current[segIdx];
          if (curMap && seg) {
            let lastPaintedIdx = activeWordRef.current;
            const resumeTick = () => {
              if (token !== playTokenRef.current || audioRef.current !== curAudio) return;
              if (readStateRef.current === 'playing' && !curAudio.paused) {
                const nowMs = curAudio.currentTime * 1000;
                let matchedLocal = 0;
                for (let i = 0; i < cues.length; i++) {
                  if (cues[i] <= nowMs + 28) matchedLocal = i;
                  else break;
                }
                const globalIdx = seg.startWordIndex + matchedLocal;
                if (globalIdx !== lastPaintedIdx && globalIdx < curMap.words.length) {
                  lastPaintedIdx = globalIdx;
                  setActiveWordIndex(globalIdx);
                  applyVisualWordHighlight(globalIdx);
                }
              }
              syncRafRef.current = window.requestAnimationFrame(resumeTick);
            };
            syncRafRef.current = window.requestAnimationFrame(resumeTick);
          }
          return;
        } catch {
          // fall through to clean restart from activeWordRef
        }
      }

      if (activeWordRef.current >= 0) {
        speakFromWordIndex(activeWordRef.current);
        return;
      }
    }

    window.setTimeout(() => {
      speakFromWordIndex(0);
    }, openRef.current ? 0 : 40);
  };

  const jumpSentence = (delta: -1 | 1) => {
    const bodyEl = getActiveBodyEl();
    const map = wordMapRef.current ?? (bodyEl ? buildDomWordMap(bodyEl) : null);
    if (!map || map.sentences.length === 0) return;
    wordMapRef.current = map;
    const curWord = map.words[Math.max(0, activeWordRef.current)];
    const curSentIdx = curWord ? curWord.sentenceIndex : 0;
    const targetSentIdx = Math.max(0, Math.min(map.sentences.length - 1, curSentIdx + delta));
    const targetWordIdx = map.sentences[targetSentIdx].startWordIndex;
    if (readStateRef.current === 'playing') {
      speakFromWordIndex(targetWordIdx);
    } else {
      pausedByJumpRef.current = true;
      setTotalWords(map.words.length);
      setActiveWordIndex(targetWordIdx);
      setReadState('paused');
      applyVisualWordHighlight(targetWordIdx);
    }
  };

  const handleCycleSpeed = () => {
    const nextIdx = (rateIdx + 1) % READ_SPEED_OPTIONS.length;
    setRateIdx(nextIdx);
    const nextRate = READ_SPEED_OPTIONS[nextIdx];
    rateRef.current = nextRate;
    if (hasModelTtsRef.current && audioRef.current) {
      audioRef.current.playbackRate = nextRate;
      return;
    }
    if (readState === 'playing' && activeWordRef.current >= 0) {
      speakFromWordIndex(activeWordRef.current, nextRate);
    }
  };

  const toggleInterestingMode = async () => {
    if (!hasModelTtsRef.current) return;
    if (!openRef.current) setOpen(true);
    if (storyModeRef.current) {
      if (readStateRef.current !== 'idle') stopReadingRef.current();
      storyModeRef.current = false;
      setStoryMode(false);
      return;
    }

    if (readStateRef.current !== 'idle') stopReadingRef.current();
    storyModeRef.current = true;
    setStoryMode(true);
    setTtsError(null);

    if (engagingScript) {
      window.setTimeout(() => {
        speakFromWordIndex(0, rateRef.current, selectedVoiceRef.current, true);
      }, 45);
      return;
    }

    setIsGeneratingStory(true);
    try {
      const res = await getStudyAPI().tts.makeEngagingScript({ content });
      if (res.ok && res.script) {
        setEngagingScript(res.script);
        setEngagingEngine(res.engine || '');
        window.setTimeout(() => {
          if (storyModeRef.current) {
            speakFromWordIndex(0, rateRef.current, selectedVoiceRef.current, true);
          }
        }, 60);
      } else if (res.error) {
        setTtsError(res.error);
      }
    } finally {
      setIsGeneratingStory(false);
    }
  };

  const handleVoiceChange = (nextVoice: string) => {
    setSelectedVoice(nextVoice);
    selectedVoiceRef.current = nextVoice;
    try {
      window.localStorage.setItem(TTS_VOICE_STORAGE_KEY, nextVoice);
    } catch {
      // ignore
    }
    pausedByJumpRef.current = true;
    if (readStateRef.current === 'playing' && activeWordRef.current >= 0) {
      speakFromWordIndex(activeWordRef.current, rateRef.current, nextVoice);
    }
  };

  const handleBodyClick = (forStory: boolean, e: React.MouseEvent<HTMLDivElement>) => {
    if (!hasModelTtsRef.current) return;
    const isCtrlSeek = e.ctrlKey || e.metaKey;
    if (!isCtrlSeek && !tapJumpMode) return;
    if (!isCtrlSeek) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;
    }

    const bodyEl = forStory ? storyBodyRef.current : proseBodyRef.current;
    if (!bodyEl) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, textarea, select')) return;

    if (forStory !== storyModeRef.current) {
      stopReadingRef.current();
      storyModeRef.current = forStory;
      setStoryMode(forStory);
    }

    const map = buildDomWordMap(bodyEl);
    wordMapRef.current = map;
    setTotalWords(map.words.length);
    if (map.words.length === 0) return;

    const hitIdx = findWordIndexAtPoint(bodyEl, map.words, e.clientX, e.clientY);
    if (hitIdx < 0) return;

    e.preventDefault();
    e.stopPropagation();
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
    speakFromWordIndex(hitIdx, rateRef.current, selectedVoiceRef.current, forStory);
  };

  const controllerRef = useRef<ReadAloudController>({
    id: cardIdRef.current,
    togglePlayPause: () => togglePlayPause(),
    stop: () => stopReadingRef.current(),
    jumpSentence: (d) => jumpSentence(d),
    getReadState: () => readStateRef.current,
    isOpen: () => openRef.current,
    isEnabled: () => hasModelTtsRef.current,
  });
  controllerRef.current.togglePlayPause = togglePlayPause;
  controllerRef.current.stop = () => stopReadingRef.current();
  controllerRef.current.jumpSentence = jumpSentence;
  controllerRef.current.getReadState = () => readStateRef.current;
  controllerRef.current.isOpen = () => openRef.current;
  controllerRef.current.isEnabled = () => hasModelTtsRef.current;

  // Register this card for global Play/Pause (Alt+P / Space) & Stop (Alt+S / Esc) shortcuts
  useEffect(() => {
    ensureGlobalReadShortcuts();
    const ctrl = controllerRef.current;
    standardCardRegistry.push(ctrl);
    return () => {
      const idx = standardCardRegistry.indexOf(ctrl);
      if (idx !== -1) standardCardRegistry.splice(idx, 1);
      if (activeReadAloudController === ctrl) {
        activeReadAloudController = null;
      }
      if (readStateRef.current !== 'idle') {
        stopReadingRef.current();
      }
      for (const u of wavUrlsRef.current) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
      wavUrlsRef.current.clear();
      sentenceCacheRef.current.clear();
    };
  }, []);

  // Track Ctrl/Meta hold while card is open so cursor shows seek intent cleanly
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(false);
    };
    const onBlur = () => setCtrlHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);

  // Stop speech cleanly on collapse
  useEffect(() => {
    if (!open && readStateRef.current !== 'idle') {
      stopReadingRef.current();
    }
  }, [open]);

  const canReadAloud = hasGroqTts;
  const pctRead =
    totalWords > 0 && activeWordIndex >= 0
      ? Math.min(100, Math.round(((activeWordIndex + 1) / totalWords) * 100))
      : 0;
  const wordHighlightOverlay = wordHighlightRect ? (
    <div
      aria-hidden="true"
      data-no-read="true"
      className="pointer-events-none absolute z-0 rounded-md border border-[#34d399]/75 bg-[#10b981]/20 shadow-[0_0_12px_rgba(16,185,129,0.28)] transition-all duration-75 ease-out"
      style={{
        left: `${wordHighlightRect.left}px`,
        top: `${wordHighlightRect.top}px`,
        width: `${wordHighlightRect.width}px`,
        height: `${wordHighlightRect.height}px`,
      }}
    />
  ) : null;

  return (
    <div className="my-3 rounded-xl border border-[#10b981]/40 bg-[#10b981]/5">
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-[#10b981]/20 bg-[#10b981]/10 px-3.5 py-2 text-xs font-semibold text-[#34d399]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex min-w-0 flex-1 items-center gap-2 text-left font-display"
        >
          <BookOpenCheck className="h-4 w-4 shrink-0" />
          <span className="truncate">STANDARD TEXTBOOK &amp; EXAM ANSWER</span>
        </button>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
          {canReadAloud && (
            <>
              <button
                type="button"
                onClick={() => void toggleInterestingMode()}
                disabled={isGeneratingStory}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition ${
                  storyMode
                    ? 'border-[#38bdf8] bg-[#38bdf8]/20 text-[#e0f2fe] shadow-[0_0_12px_rgba(56,189,248,0.25)]'
                    : 'border-[#38bdf8]/40 bg-[#08080a]/70 text-[#7dd3fc] hover:bg-[#38bdf8]/15'
                }`}
                title="Turn this textbook answer into a lively, interesting mentor walkthrough with real-world analogy & memory hack"
              >
                {isGeneratingStory ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                <span>{isGeneratingStory ? 'Crafting...' : storyMode ? 'Story ON' : 'Interesting Story'}</span>
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition ${
                  readState === 'playing'
                    ? 'border-[#34d399] bg-[#10b981]/25 text-white shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                    : readState === 'paused'
                      ? 'border-[#38bdf8]/60 bg-[#38bdf8]/15 text-[#7dd3fc]'
                      : 'border-[#10b981]/40 bg-[#08080a]/70 text-[#34d399] hover:bg-[#10b981]/20'
                }`}
                title="Interactive Read Aloud — Alt+P (or Space while reading) to Play/Pause · Alt+S (or Esc) to Stop · Ctrl+Click any word to jump"
              >
                {isBuffering ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : readState === 'playing' ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Volume2 className="h-3 w-3" />
                )}
                <span>
                  {readState === 'playing'
                    ? 'Pause'
                    : readState === 'paused'
                      ? 'Resume'
                      : 'Read Aloud'}
                </span>
                <span className="hidden rounded bg-black/25 px-1 py-0 text-[9px] font-mono opacity-80 sm:inline">
                  Alt+P
                </span>
              </button>
              {readState !== 'idle' && (
                <button
                  type="button"
                  onClick={stopReading}
                  className="inline-flex items-center gap-1 rounded-md border border-red-500/35 bg-red-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-red-300 transition hover:bg-red-500/20"
                  title="Stop Read Aloud (Alt+S or Esc)"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span className="hidden sm:inline">Stop</span>
                </button>
              )}
            </>
          )}
          {onSaveNote && (
            <button
              type="button"
              onClick={() => {
                onSaveNote();
                setJustSaved(true);
                window.setTimeout(() => setJustSaved(false), 1500);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/40 bg-[#08080a]/70 px-2 py-0.5 text-[10.5px] font-medium text-[#34d399] transition hover:bg-[#10b981]/20"
              title="Copy this Standard Answer directly into Study Notes"
            >
              {justSaved ? <Check className="h-3 w-3" /> : <NotebookPen className="h-3 w-3" />}
              <span>{justSaved ? 'Saved' : 'Save Note'}</span>
            </button>
          )}
          <button type="button" onClick={() => setOpen((v) => !v)} className="p-0.5">
            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {open && (readState !== 'idle' || ttsError) && canReadAloud && (
        <div
          data-no-read="true"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[#10b981]/20 bg-[#0b1312]/95 px-3.5 py-1.5 text-[11px] text-[#d4d4d8]"
        >
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => jumpSentence(-1)}
              className="rounded-md border border-white/[0.1] bg-white/[0.04] p-1 text-[#a1a1aa] hover:text-white"
              title="Previous sentence (Ctrl+Left)"
            >
              <SkipBack className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={togglePlayPause}
              className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/45 bg-[#10b981]/20 px-2 py-0.5 font-medium text-[#34d399] hover:bg-[#10b981]/30"
              title="Play / Pause (Alt+P or Space)"
            >
              {isBuffering ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : readState === 'playing' ? (
                <Pause className="h-3 w-3" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              <span>{readState === 'playing' ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => jumpSentence(1)}
              className="rounded-md border border-white/[0.1] bg-white/[0.04] p-1 text-[#a1a1aa] hover:text-white"
              title="Next sentence (Ctrl+Right)"
            >
              <SkipForward className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => speakFromWordIndex(0)}
              className="rounded-md border border-white/[0.1] bg-white/[0.04] p-1 text-[#a1a1aa] hover:text-white"
              title="Restart from beginning"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={stopReading}
              className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-300 hover:bg-red-500/20"
              title="Stop reading (Alt+S or Esc)"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              <span className="hidden font-mono text-[9px] opacity-80 sm:inline">Alt+S</span>
            </button>
            <button
              type="button"
              onClick={handleCycleSpeed}
              className="ml-1 rounded-md border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#7dd3fc] hover:border-[#38bdf8]/50"
              title="Click to change reading speed"
            >
              {rate}x
            </button>
            {nativeVoices.length > 0 && (
              <Select
                value={selectedVoice}
                onValueChange={handleVoiceChange}
                title="Choose AI TTS Voice Model"
                triggerClassName="!h-6 max-w-[165px] !rounded-md !px-1.5 !py-0 !text-[10px] !gap-1"
                options={nativeVoices.map((v) => ({
                  value: v.id,
                  label: v.badge ? `${v.name.replace(/\s*\([^)]*\)$/, '')} · ${v.badge}` : v.name,
                  description: `${v.name} · ${v.lang}${v.gender ? ` · ${v.gender}` : ''}`,
                }))}
              />
            )}
            <button
              type="button"
              onClick={() => setTapJumpMode((v) => !v)}
              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition ${
                tapJumpMode
                  ? 'border-[#38bdf8]/55 bg-[#38bdf8]/20 text-[#7dd3fc]'
                  : 'border-white/[0.1] bg-white/[0.04] text-[#9ca3af] hover:text-white'
              }`}
              title="Tap any word directly to jump cursor (or Ctrl+Click anytime)"
            >
              {tapJumpMode ? 'Tap Jump ON' : 'Tap Jump'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {ttsError && (
              <span className="max-w-[260px] truncate rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300" title={ttsError}>
                {ttsError}
              </span>
            )}
            <span className="hidden text-[10px] text-[#9ca3af] md:inline">
              Ctrl+Click word · Space/Alt+P Pause · Esc/Alt+S Stop
            </span>
            {totalWords > 0 && (
              <div className="flex items-center gap-1.5">
                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#10b981] to-[#38bdf8] transition-all duration-150"
                    style={{ width: `${pctRead}%` }}
                  />
                </div>
                <span className="font-mono text-[10px] tabular-nums text-[#34d399]">
                  {Math.max(1, activeWordIndex + 1)}/{totalWords}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {open && storyMode && (
        <div className="border-b border-[#38bdf8]/25 bg-gradient-to-br from-[#0f172a]/90 via-[#0c1a24]/85 to-[#0b1312]/90 px-4 py-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-wide text-[#7dd3fc]">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3 w-3" />
              Engaging Mentor Walkthrough
              {engagingEngine && (
                <span className="rounded border border-[#38bdf8]/30 bg-[#38bdf8]/10 px-1.5 py-0 text-[9px] font-normal normal-case text-[#bae6fd]">
                  {engagingEngine}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => void toggleInterestingMode()}
              className="text-[10px] font-normal normal-case text-[#9ca3af] hover:text-white"
            >
              Switch to Textbook
            </button>
          </div>
          {isGeneratingStory ? (
            <div className="flex items-center gap-2 py-2 text-xs text-[#bae6fd]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Turning this answer into a lively story &amp; exam hook...</span>
            </div>
          ) : engagingScript ? (
            <div
              ref={storyBodyRef}
              onClick={(e) => handleBodyClick(true, e)}
              title={ctrlHeld ? 'Click word to move Read Aloud cursor here' : undefined}
              className={`study-prose relative text-[13.5px] leading-relaxed text-[#e0f2fe] ${
                ctrlHeld || tapJumpMode ? 'cursor-pointer' : ''
              }`}
            >
              {storyMode && wordHighlightOverlay}
              <p className="relative z-10 m-0">{engagingScript}</p>
            </div>
          ) : null}
        </div>
      )}

      {open && (
        <div
          ref={proseBodyRef}
          onClick={(e) => handleBodyClick(false, e)}
          title={ctrlHeld ? 'Click word to move Read Aloud cursor here' : undefined}
          className={`study-prose relative px-4 py-3 text-sm ${
            ctrlHeld || tapJumpMode ? 'cursor-pointer' : ''
          }`}
        >
          {!storyMode && wordHighlightOverlay}
          <div className="relative z-10">
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[rehypeLiteralBr, [rehypeKatex, { strict: false }]]}
              urlTransform={(url) => url}
              components={markdownComponents}
            >
              {content}
            </ReactMarkdown>
          </div>
        </div>
      )}
    </div>
  );
};

interface ChatMessageItemProps {
  msg: ChatMessage;
  mentorMode: MentorMode;
  activeTopicTitle?: string;
  markdownComponents: ReturnType<typeof buildStudyMarkdownComponents>;
  onSaveToNotes: (title: string, content: string) => void;
}

const ChatMessageItem = React.memo<ChatMessageItemProps>(
  ({ msg, mentorMode, activeTopicTitle, markdownComponents, onSaveToNotes }) => {
    const [justSaved, setJustSaved] = useState(false);

    const renderedBody = useMemo(() => {
      if (msg.role === 'user' || !msg.content) return null;
      const { cleanMarkdown, standardAnswers } = parseMentorContent(msg.content);
      const segments = cleanMarkdown.split(
        /(> \[\[(?:STD_CARD_\d+|ROADMAP_STREAMING|ROADMAP_READY_\d+|FLASHCARDS_STREAMING|FLASHCARDS_READY)\]\])/g,
      );

      return (
        <div className="space-y-2">
          {segments.map((seg, i) => {
            const cardMatch = seg.match(/^> \[\[STD_CARD_(\d+)\]\]$/);
            if (cardMatch) {
              const idx = Number(cardMatch[1]);
              const ans = standardAnswers[idx];
              return ans ? (
                <StandardAnswerCard
                  key={`std-${i}`}
                  content={ans}
                  defaultOpen={
                    mentorMode === 'guided-auto-standard' || idx === standardAnswers.length - 1
                  }
                  markdownComponents={markdownComponents}
                  onSaveNote={() =>
                    onSaveToNotes(
                      activeTopicTitle ? `${activeTopicTitle} — Standard Answer` : 'Standard Answer Note',
                      cleanTextForNote(ans),
                    )
                  }
                />
              ) : null;
            }

            if (seg === '> [[ROADMAP_STREAMING]]') {
              return (
                <div
                  key={`rm-stream-${i}`}
                  className="my-2 inline-flex items-center gap-2.5 rounded-xl border border-[#38bdf8]/40 bg-[#38bdf8]/10 px-3.5 py-2 text-xs text-[#7dd3fc]"
                >
                  <span className="h-2 w-2 animate-ping rounded-full bg-[#38bdf8]" />
                  <ListTree className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span className="font-medium">
                    Building Topic → Sub-topic → Sub-sub-topic Roadmap…
                  </span>
                </div>
              );
            }

            const rmReady = seg.match(/^> \[\[ROADMAP_READY_(\d+)\]\]$/);
            if (rmReady) {
              return (
                <div
                  key={`rm-ready-${i}`}
                  className="my-1.5 inline-flex items-center gap-2 rounded-lg border border-[#10b981]/35 bg-[#10b981]/10 px-3 py-1.5 text-xs text-[#34d399]"
                >
                  <ListTree className="h-3.5 w-3.5" />
                  <span>
                    Synced <strong>{rmReady[1]}</strong> unit{rmReady[1] === '1' ? '' : 's'} to Topic
                    Roadmap →
                  </span>
                </div>
              );
            }

            if (seg === '> [[FLASHCARDS_STREAMING]]') {
              return (
                <div
                  key={`fc-stream-${i}`}
                  className="my-2 inline-flex items-center gap-2.5 rounded-xl border border-[#38bdf8]/40 bg-[#38bdf8]/10 px-3.5 py-2 text-xs text-[#7dd3fc]"
                >
                  <span className="h-2 w-2 animate-ping rounded-full bg-[#38bdf8]" />
                  <Layers className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span className="font-medium">Generating Active-Recall Flashcards…</span>
                </div>
              );
            }

            if (seg === '> [[FLASHCARDS_READY]]') {
              return (
                <div
                  key={`fc-ready-${i}`}
                  className="my-1.5 inline-flex items-center gap-2 rounded-lg border border-[#10b981]/35 bg-[#10b981]/10 px-3 py-1.5 text-xs text-[#34d399]"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Added generated flashcards to your Cards deck</span>
                </div>
              );
            }

            if (!seg.trim()) return null;

            return (
              <div key={`md-${i}`} className="study-prose">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[rehypeLiteralBr, [rehypeKatex, { strict: false }]]}
                  urlTransform={(url) => url}
                  components={markdownComponents}
                >
                  {seg}
                </ReactMarkdown>
              </div>
            );
          })}
        </div>
      );
    }, [msg.role, msg.content, mentorMode, activeTopicTitle, markdownComponents, onSaveToNotes]);

    return (
      <div
        data-doubt-source={
          msg.role === 'user'
            ? 'Your Question'
            : activeTopicTitle
              ? `Mentor Chat • ${activeTopicTitle}`
              : 'Mentor Chat'
        }
        className={`korsa-msg-item rounded-2xl border p-4 shadow-sm transition-colors duration-150 sm:p-5 md:animate-slide-up ${
          msg.role === 'user'
            ? 'ml-auto max-w-[92%] border-[#38bdf8]/35 bg-[#101c3a] text-[#f5f5f4] sm:max-w-[85%]'
            : 'border-white/10 bg-[#0d1018] text-[#e4e4e7] hover:border-[#38bdf8]/35'
        }`}
      >
        <div className="mb-2 flex items-center justify-between font-sans text-xs text-[#71717a]">
          <span
            className={`font-semibold ${msg.role === 'user' ? 'text-[#38bdf8]' : 'text-[#a1a1aa]'}`}
          >
            {msg.role === 'user' ? 'You' : 'Socratic Mentor'}
          </span>
          <div className="flex items-center gap-2.5">
            {msg.role === 'assistant' && msg.content && !msg.streaming && (
              <button
                type="button"
                onClick={() => {
                  const cleaned = cleanTextForNote(msg.content);
                  if (!cleaned) return;
                  const firstLine =
                    cleaned
                      .split('\n')
                      .map((l) => l.replace(/^#+\s*|[*_`]/g, '').trim())
                      .find((l) => l.length > 3) || 'Mentor Note';
                  onSaveToNotes(activeTopicTitle || firstLine.slice(0, 48), cleaned);
                  setJustSaved(true);
                  window.setTimeout(() => setJustSaved(false), 1500);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0d1018] px-2 py-0.5 font-sans text-[11px] font-medium text-[#a1a1aa] transition hover:border-[#f59e0b]/50 hover:text-[#fbbf24]"
                title="Save this reply into Study Notes"
              >
                {justSaved ? (
                  <Check className="h-3 w-3 text-[#10b981]" />
                ) : (
                  <NotebookPen className="h-3 w-3 text-[#f59e0b]" />
                )}
                <span>{justSaved ? 'Saved' : 'Save Note'}</span>
              </button>
            )}
            {msg.usage?.total_tokens ? (
              <span className="font-sans text-[11px] font-medium tabular-nums text-[#71717a]">
                {msg.usage.total_tokens.toLocaleString()} tok
              </span>
            ) : null}
          </div>
        </div>

        {/* Live tool activity chips */}
        {msg.tools && msg.tools.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {msg.tools.slice(-4).map((t, idx) => (
              <span
                key={`${t.stepIndex}-${idx}`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                  t.state === 'ACTIVE'
                    ? 'border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#38bdf8]'
                    : 'border-[#27272a] bg-[#121217] text-[#a1a1aa]'
                }`}
              >
                <Terminal className="h-2.5 w-2.5" />
                <span>
                  {t.toolName}: {t.summary || t.state}
                </span>
              </span>
            ))}
          </div>
        )}

        {msg.error && (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{msg.error}</span>
          </div>
        )}

        {msg.role === 'user' ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{msg.content}</p>
        ) : msg.content ? (
          renderedBody
        ) : msg.streaming ? (
          <span className="inline-flex items-center gap-2.5 font-mono text-xs text-[#38bdf8]">
            <span className="inline-flex items-center gap-1">
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
              <span className="typing-dot typing-dot-2 h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
              <span className="typing-dot typing-dot-3 h-1.5 w-1.5 rounded-full bg-[#38bdf8]" />
            </span>
            <span>Thinking &amp; inspecting your selected sources…</span>
          </span>
        ) : null}
      </div>
    );
  },
);
ChatMessageItem.displayName = 'ChatMessageItem';

interface MessageListPaneProps {
  messages: ChatMessage[];
  mentorMode: MentorMode;
  activeTopicTitle?: string;
  markdownComponents: ReturnType<typeof buildStudyMarkdownComponents>;
  onSaveToNotes: (title: string, content: string) => void;
  onSendStarter: (starter: string) => void;
  bottomRef: React.RefObject<HTMLDivElement | null>;
}

const STARTER_PROMPTS = [
  'Break my selected sources into a Unit -> Sub-sub-topic study roadmap and start with the first concept.',
  'I want to revise Unit 2 step-by-step using Socratic questions and diagram links.',
  'Quiz me on high-yield exam pitfalls and 5-mark/10-mark derivations from these files.',
  'Help me derive the core algorithms/theorems here one hint at a time.',
];

const MessageListPane = React.memo<MessageListPaneProps>(
  ({
    messages,
    mentorMode,
    activeTopicTitle,
    markdownComponents,
    onSaveToNotes,
    onSendStarter,
    bottomRef,
  }) => {
    if (messages.length === 0) {
      return (
        <div className="animate-scale-in mx-auto mt-6 max-w-xl rounded-3xl border border-white/15 bg-[#0d1018] p-6 shadow-xl sm:mt-10 sm:p-7">
          <div className="flex items-center gap-2 font-sans text-xs font-semibold tracking-wide text-[#38bdf8]">
            <Terminal className="h-4 w-4" />
            <span>Socratic Mentor Ready</span>
          </div>
          <h2 className="mt-3 font-display text-lg font-semibold text-[#f5f5f4] sm:text-xl">
            What unit or concept do you want to master today?
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
            Check the PDFs, notes, or folders you want in the left{' '}
            <strong className="text-[#e4e4e7]">Sources</strong> sidebar, then ask below. I will
            break it into sub-sub-topics, quiz your intuition one hint at a time, and link diagrams
            directly from your PDFs.
          </p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {STARTER_PROMPTS.map((starter) => (
              <button
                key={starter}
                type="button"
                onClick={() => onSendStarter(starter)}
                className="rounded-xl border border-[#27272a] bg-[#08080a] p-3 text-left text-xs text-[#d4d4d8] transition-all duration-150 hover:-translate-y-0.5 hover:border-[#38bdf8]/60 hover:bg-[#121217] active:scale-[0.98]"
              >
                {starter}
              </button>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="mx-auto max-w-3xl space-y-4 sm:space-y-5">
        {messages.map((msg) => (
          <ChatMessageItem
            key={msg.id}
            msg={msg}
            mentorMode={mentorMode}
            activeTopicTitle={activeTopicTitle}
            markdownComponents={markdownComponents}
            onSaveToNotes={onSaveToNotes}
          />
        ))}
        <div ref={bottomRef} />
      </div>
    );
  },
);
MessageListPane.displayName = 'MessageListPane';

export const MentorChatPane: React.FC<MentorChatPaneProps> = ({
  projectName,
  threads,
  activeThreadId,
  messages,
  isStreaming,
  mentorMode,
  studyMode,
  pyqMarks,
  models,
  selectedModel,
  activeTopic,
  selectedSourceCount,
  tokenSaver,
  focusedRefs,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  onChangeMentorMode,
  onChangeStudyMode,
  onChangePyqMarks,
  onChangeModel,
  onChangeTokenSaver,
  onSendMessage,
  onStopStreaming,
  onExportRevision,
  onOpenScratchpad,
  onOpenAiSettings,
  onOpenDiagramToken,
  onOpenSourceLink,
  onSaveToNotes,
  onDropSourceRef,
  onRemoveFocusedRef,
}) => {
  const [draft, setDraft] = useState('');
  const [isChatDragOver, setIsChatDragOver] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(5 * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [dictationReady, setDictationReady] = useState(false);
  const [dictationStatus, setDictationStatus] = useState<string>('Starting /voice…');
  const [interimSpeech, setInterimSpeech] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<'dictate' | 'live'>('dictate');
  const [voiceEngineLabel, setVoiceEngineLabel] = useState<string>('Voice');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0);
  const [voiceAutoRead, setVoiceAutoRead] = useState(false);
  const [attachedPhotos, setAttachedPhotos] = useState<AttachedPhoto[]>([]);
  const [showMobileActions, setShowMobileActions] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const mobilePhotoInputRef = useRef<HTMLInputElement>(null);
  const isDictatingRef = useRef(false);
  isDictatingRef.current = isDictating;
  const voiceModeRef = useRef<'dictate' | 'live'>('dictate');
  voiceModeRef.current = voiceMode;
  const voiceBackendRef = useRef<'cloud' | 'windows' | 'web'>('windows');
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const analyserRafRef = useRef<number | null>(null);
  const cloudCancelRef = useRef(false);
  const cloudConfigRef = useRef<AiProviderConfig | null>(null);
  const draftBeforeVoiceRef = useRef('');
  const pendingLiveWindowsSendRef = useRef(false);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevMsgCountRef = useRef(messages.length);
  const wasStreamingRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const onSaveToNotesRef = useRef(onSaveToNotes);
  onSaveToNotesRef.current = onSaveToNotes;
  const stableSaveToNotes = useCallback((title: string, content: string) => {
    onSaveToNotesRef.current(title, content);
  }, []);
  const onSendMessageRef = useRef(onSendMessage);
  onSendMessageRef.current = onSendMessage;
  const stableSendMessage = useCallback((text: string) => {
    onSendMessageRef.current(text);
  }, []);

  // Sync default countdown duration when mark tier changes
  useEffect(() => {
    setTimerRunning(false);
    setTimerSeconds(pyqMarks === '2' ? 3 * 60 : pyqMarks === '5' ? 8 * 60 : 15 * 60);
  }, [pyqMarks]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerSeconds((s) => {
        if (s <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const msgAdded = messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (msgAdded || stickToBottomRef.current) {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (messagesScrollRef.current) {
          messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
        }
      });
    }
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [messages, isStreaming]);

  const stopMicCapture = () => {
    if (analyserRafRef.current !== null) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (mediaRecorderRef.current) {
      const rec = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    setMicLevel(0);
  };

  // Voice recording elapsed timer
  useEffect(() => {
    if (!isDictating || !dictationReady) {
      setVoiceElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setVoiceElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isDictating, dictationReady]);

  // Optional TTS auto-read when reply finishes in /voice live
  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming && voiceAutoRead) {
      const last = messages[messages.length - 1];
      if (last?.role === 'assistant' && last.content.trim() && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const spoken = last.content
            .replace(/```[\s\S]*?```/g, ' Code block. ')
            .replace(/\[\[DIAGRAM:[^\]]+\]\]/g, '')
            .replace(/\$+/g, '')
            .replace(/[#*_`>|~]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 900);
          if (spoken) {
            const u = new SpeechSynthesisUtterance(spoken);
            u.rate = 1.04;
            window.speechSynthesis.speak(u);
          }
        } catch {
          // ignore TTS failure
        }
      }
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, messages, voiceAutoRead]);

  // Subscribe to Windows Native Speech / Web Speech events
  useEffect(() => {
    const speechApi = getStudyAPI().speech;
    if (!speechApi) return;
    const unsub = speechApi.onEvent((ev) => {
      if (voiceBackendRef.current === 'cloud') return;
      if (ev.type === 'status') {
        setDictationStatus(ev.text || 'Starting Voice…');
      } else if (ev.type === 'ready') {
        setDictationReady(true);
        const label =
          ev.recognizer === 'windows-speech'
            ? 'Windows Voice'
            : ev.recognizer === 'android-web-speech'
              ? 'Device Voice'
              : ev.recognizer || 'Voice';
        setVoiceEngineLabel(label);
        setDictationStatus(
          voiceModeRef.current === 'live'
            ? '/voice live • Speak now…'
            : '/voice dictate • Speak now…',
        );
        setSpeechError(null);
      } else if (ev.type === 'level') {
        setMicLevel(Math.min(100, Math.max(0, Number(ev.level ?? 0))));
      } else if (ev.type === 'interim') {
        setInterimSpeech(ev.text || '');
      } else if (ev.type === 'final') {
        setInterimSpeech('');
        const text = ev.text?.trim();
        if (text) {
          setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
        }
      } else if (ev.type === 'error') {
        pendingLiveWindowsSendRef.current = false;
        stopMicCapture();
        setSpeechError(ev.error || 'Voice dictation failed.');
        setIsDictating(false);
        setDictationReady(false);
        setInterimSpeech('');
      } else if (ev.type === 'stopped') {
        stopMicCapture();
        setIsDictating(false);
        setDictationReady(false);
        let latestFinal = '';
        setInterimSpeech((cur) => {
          latestFinal = cur.trim();
          return '';
        });
        setDraft((prev) => {
          const next = latestFinal
            ? prev.trim()
              ? `${prev.trimEnd()} ${latestFinal}`
              : latestFinal
            : prev;
          if (pendingLiveWindowsSendRef.current && next.trim()) {
            pendingLiveWindowsSendRef.current = false;
            window.setTimeout(() => {
              onSendMessage(next.trim());
              setDraft('');
            }, 0);
          } else {
            pendingLiveWindowsSendRef.current = false;
          }
          return next;
        });
      }
    });
    return () => {
      unsub();
      stopMicCapture();
      if (isDictatingRef.current && voiceBackendRef.current !== 'cloud') {
        speechApi.stop().catch(() => {});
      }
    };
  }, [onSendMessage]);

  const finishVoiceSession = async (opts?: { cancel?: boolean }) => {
    const cancel = Boolean(opts?.cancel);
    if (!isDictatingRef.current) return;

    if (voiceBackendRef.current === 'cloud') {
      cloudCancelRef.current = cancel;
      setIsDictating(false);
      setDictationReady(false);
      setInterimSpeech('');
      if (cancel) {
        stopMicCapture();
        setDraft(draftBeforeVoiceRef.current);
        return;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        setIsTranscribing(true);
        setDictationStatus(`Transcribing via ${voiceEngineLabel}…`);
        try {
          mediaRecorderRef.current.stop();
        } catch {
          stopMicCapture();
          setIsTranscribing(false);
        }
      } else {
        stopMicCapture();
      }
      return;
    }

    // Windows Speech / Web Speech
    if (cancel) {
      pendingLiveWindowsSendRef.current = false;
      setDraft(draftBeforeVoiceRef.current);
      setInterimSpeech('');
    } else if (voiceModeRef.current === 'live') {
      pendingLiveWindowsSendRef.current = true;
    }

    if (!cancel && interimSpeech.trim()) {
      const trailing = interimSpeech.trim();
      setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${trailing}` : trailing));
    }
    setIsDictating(false);
    setDictationReady(false);
    setInterimSpeech('');
    stopMicCapture();
    await getStudyAPI().speech?.stop().catch(() => {});
  };

  const startVoiceSession = async (requestedMode?: 'dictate' | 'live') => {
    const mode = requestedMode ?? voiceMode;
    setVoiceMode(mode);
    voiceModeRef.current = mode;

    if (isDictatingRef.current) {
      await finishVoiceSession({ cancel: false });
      return;
    }
    if (isTranscribing || isStreaming) return;

    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }

    setSpeechError(null);
    draftBeforeVoiceRef.current = draft;

    let cfg: AiProviderConfig | null = null;
    try {
      cfg = (await getStudyAPI().aiSettings?.get?.()) ?? null;
    } catch {
      cfg = null;
    }

    const hasGemini = Boolean(cfg?.geminiApiKey?.trim());
    const hasOpenAiSpeech = Boolean(
      cfg?.openaiApiKey?.trim() && /groq\.com|openai\.com/i.test(cfg.openaiBaseUrl || ''),
    );
    // Respect activeEngine on Windows Desktop: when agy CLI is active, use Windows Native Voice instead of cloud Gemini/Groq APIs.
    const preferCloudVoice =
      Boolean(cfg && (hasGemini || hasOpenAiSpeech) && navigator.mediaDevices?.getUserMedia) &&
      (!isElectronDesktop() || cfg?.activeEngine !== 'agy');

    // Path 1: Cloud AI Voice (Gemini Flash Audio or Groq/OpenAI Whisper)
    if (preferCloudVoice && cfg) {
      try {
        voiceBackendRef.current = 'cloud';
        cloudConfigRef.current = cfg;
        cloudCancelRef.current = false;
        recordedChunksRef.current = [];

        const label =
          cfg.activeEngine === 'openai-compat' && hasOpenAiSpeech
            ? /groq\.com/i.test(cfg.openaiBaseUrl)
              ? 'Groq Whisper'
              : 'OpenAI Whisper'
            : hasGemini
              ? 'Gemini Voice'
              : 'Groq Whisper';
        setVoiceEngineLabel(label);
        setIsDictating(true);
        setDictationReady(false);
        setDictationStatus(`Opening mic (${label})…`);

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        micStreamRef.current = stream;

        // Live waveform level meter
        try {
          const audioCtx = new AudioContext();
          audioCtxRef.current = audioCtx;
          const src = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!isDictatingRef.current || voiceBackendRef.current !== 'cloud') return;
            analyser.getByteTimeDomainData(bins);
            let sumSq = 0;
            for (let i = 0; i < bins.length; i++) {
              const v = (bins[i] - 128) / 128;
              sumSq += v * v;
            }
            const rms = Math.sqrt(sumSq / bins.length);
            setMicLevel(Math.min(100, Math.round(rms * 420)));
            analyserRafRef.current = requestAnimationFrame(tick);
          };
          analyserRafRef.current = requestAnimationFrame(tick);
        } catch {
          // Waveform optional
        }

        const preferredMimes = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg;codecs=opus',
        ];
        const mimeType =
          typeof MediaRecorder !== 'undefined'
            ? preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
            : '';

        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const wasCancelled = cloudCancelRef.current;
          const chunks = recordedChunksRef.current;
          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          stopMicCapture();

          if (wasCancelled || chunks.length === 0) {
            setIsTranscribing(false);
            return;
          }

          setIsTranscribing(true);
          setDictationStatus(`Transcribing via ${label}…`);

          try {
            const blob = new Blob(chunks, { type: finalMime });
            const arrayBuf = await blob.arrayBuffer();
            const bytes = new Uint8Array(arrayBuf);
            let binary = '';
            const step = 0x8000;
            for (let i = 0; i < bytes.length; i += step) {
              binary += String.fromCharCode(...bytes.subarray(i, i + step));
            }
            const audioBase64 = btoa(binary);
            const activeCfg = cloudConfigRef.current ?? cfg!;
            const res = await transcribeVoiceAudio({
              audioBase64,
              mimeType: finalMime,
              config: activeCfg,
            });
            const text = res.text.trim();
            if (!text) {
              setSpeechError('No clear speech detected — try speaking closer to the mic.');
            } else if (voiceModeRef.current === 'live') {
              const base = draftBeforeVoiceRef.current.trim();
              const combined = base ? `${base} ${text}` : text;
              setDraft('');
              onSendMessage(combined);
            } else {
              setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
            }
          } catch (err) {
            setSpeechError(
              err instanceof Error ? err.message : 'Cloud voice transcription failed.',
            );
          } finally {
            setIsTranscribing(false);
          }
        };

        recorder.start(250);
        setDictationReady(true);
        setDictationStatus(
          mode === 'live' ? '/voice live • Recording…' : '/voice dictate • Recording…',
        );
        return;
      } catch (err) {
        stopMicCapture();
        setIsDictating(false);
        setDictationReady(false);
        setSpeechError(
          err instanceof Error
            ? err.message
            : 'Microphone permission denied. Allow microphone access in system/app settings.',
        );
        return;
      }
    }

    // Path 2: Desktop Windows Native Speech / Browser Web Speech fallback (zero API keys)
    const speechApi = getStudyAPI().speech;
    if (!speechApi) {
      setSpeechError('Add a Gemini or Groq API key in AI Keys for /voice here.');
      return;
    }

    try {
      voiceBackendRef.current = isElectronDesktop() ? 'windows' : 'web';
      setVoiceEngineLabel(isElectronDesktop() ? 'Windows Voice' : 'Device Voice');
      setIsDictating(true);
      setDictationReady(false);
      setDictationStatus(
        isElectronDesktop() ? 'Starting Windows Voice…' : 'Starting Device Voice…',
      );

      const startRes = await speechApi.start();
      if (!startRes.ok) {
        setIsDictating(false);
        setSpeechError(startRes.error || 'Could not start voice dictation.');
        return;
      }
      if (startRes.alreadyReady) {
        setDictationReady(true);
        setDictationStatus(
          mode === 'live' ? '/voice live • Speak now…' : '/voice dictate • Speak now…',
        );
      }
    } catch (err) {
      setIsDictating(false);
      setDictationReady(false);
      setSpeechError(
        err instanceof Error ? err.message : 'Could not initialize /voice session.',
      );
    }
  };

  const toggleDictation = () => {
    void startVoiceSession(voiceMode);
  };

  const composerText = interimSpeech
    ? draft.trimEnd()
      ? `${draft.trimEnd()} ${interimSpeech}`
      : interimSpeech
    : draft;

  const startVoiceSessionRef = useRef(startVoiceSession);
  startVoiceSessionRef.current = startVoiceSession;
  const finishVoiceSessionRef = useRef(finishVoiceSession);
  finishVoiceSessionRef.current = finishVoiceSession;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        void startVoiceSessionRef.current();
      } else if (e.key === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void startVoiceSessionRef.current('dictate');
      } else if (e.key === 'F6' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void startVoiceSessionRef.current('live');
      } else if (e.key === 'Escape' && isDictatingRef.current) {
        e.preventDefault();
        void finishVoiceSessionRef.current({ cancel: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const attachSavedPhoto = async (
    payload: { name?: string; sourcePath?: string; base64DataUrl?: string },
    previewHint?: string,
  ) => {
    const fsApi = getStudyAPI().fs;
    if (!fsApi?.saveUploadedPhoto) return;
    try {
      const saved = await fsApi.saveUploadedPhoto(payload);
      let previewUrl = previewHint || '';
      if (!previewUrl) {
        const bytes = await fsApi.readBinaryFile(saved.absPath);
        const blob = new Blob([new Uint8Array(bytes)]);
        previewUrl = URL.createObjectURL(blob);
      }
      const photoId = crypto.randomUUID();
      setAttachedPhotos((prev) => [
        ...prev,
        {
          id: photoId,
          name: saved.name,
          absPath: saved.absPath,
          previewUrl,
          ocrPending: true,
        },
      ]);

      fsApi
        .ocrImage(saved.absPath)
        .then((ocr) => {
          setAttachedPhotos((prev) =>
            prev.map((p) => (p.id === photoId ? { ...p, ocrText: ocr, ocrPending: false } : p)),
          );
        })
        .catch(() => {
          setAttachedPhotos((prev) =>
            prev.map((p) => (p.id === photoId ? { ...p, ocrPending: false } : p)),
          );
        });
    } catch (err) {
      setSpeechError(err instanceof Error ? err.message : 'Could not attach photo.');
    }
  };

  const handlePickPhotos = async () => {
    if (isStreaming) return;
    if (!isElectronDesktop()) {
      mobilePhotoInputRef.current?.click();
      return;
    }
    const paths = await getStudyAPI().dialog.pickImages();
    for (const p of paths) {
      const name = p.split(/[\\/]/).pop() || 'photo.png';
      await attachSavedPhoto({ name, sourcePath: p });
    }
  };

  const handlePastePhoto = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        await attachSavedPhoto(
          { name: file.name || `pasted-${Date.now()}.png`, base64DataUrl: reader.result },
          reader.result,
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = composerText.trim();
    if (isDictating) {
      void finishVoiceSession({ cancel: false });
      return;
    }
    const voiceCmd = trimmed.match(/^\/voice(?:\s+(dictate|live))?$/i);
    if (voiceCmd && !isStreaming) {
      setDraft('');
      setInterimSpeech('');
      void startVoiceSession(voiceCmd[1]?.toLowerCase() === 'live' ? 'live' : 'dictate');
      return;
    }
    if ((!trimmed && attachedPhotos.length === 0) || isStreaming) return;
    const photoLines = attachedPhotos.map((p) => {
      const ocrNote = p.ocrText?.trim()
        ? ` | OCR Text: "${p.ocrText.replace(/\s+/g, ' ').slice(0, 500)}"`
        : '';
      return `[Attached Photo: ${p.absPath} (view [${p.name}](${p.absPath.replace(/\\/g, '/')})${ocrNote})]`;
    });
    const finalMessage = [...photoLines, trimmed || 'Please inspect my attached photo(s) and guide me Socratic-style.'].join('\n');
    setDraft('');
    setAttachedPhotos([]);
    onSendMessage(finalMessage);
  };

  const selectOptions = useMemo(
    () => [
      { value: '', label: 'Engine default', description: 'Active engine default model' },
      ...models.map((m) => ({
        value: m.slug,
        label: m.name,
      })),
    ],
    [models],
  );

  const quickActions = useMemo(
    () => [
      {
        label: 'Give me a hint',
        icon: Lightbulb,
        prompt: 'Give me just the next small hint without giving away the answer.',
      },
      {
        label: 'Check my derivation',
        icon: CheckCheck,
        prompt: 'Validate my reasoning so far and point out any gaps or edge cases as questions.',
      },
      {
        label: 'Find diagram',
        icon: Eye,
        prompt: 'Is there a diagram or figure in my selected PDFs/notes for this concept? Link it directly.',
      },
      {
        label: 'Standard answer',
        icon: BookOpenCheck,
        prompt: 'Give me the real standard textbook & exam answer now.',
      },
    ],
    [],
  );

  const onOpenDiagramTokenRef = useRef(onOpenDiagramToken);
  onOpenDiagramTokenRef.current = onOpenDiagramToken;
  const onOpenSourceLinkRef = useRef(onOpenSourceLink);
  onOpenSourceLinkRef.current = onOpenSourceLink;
  const markdownComponents = useMemo(
    () =>
      buildStudyMarkdownComponents(
        (token) => onOpenDiagramTokenRef.current(token),
        (href, label) => onOpenSourceLinkRef.current(href, label),
      ),
    [],
  );

  return (
    <main
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('application/x-study-node') ||
          e.dataTransfer.types.includes('Files')
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setIsChatDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsChatDragOver(false);
        }
      }}
      onDrop={async (e) => {
        const raw = e.dataTransfer.getData('application/x-study-node');
        if (raw) {
          e.preventDefault();
          e.stopPropagation();
          setIsChatDragOver(false);
          try {
            const parsed = JSON.parse(raw) as DroppedChatSourceRef;
            if (parsed?.relPath) onDropSourceRef(parsed);
          } catch {
            // Ignore invalid payload
          }
          return;
        }
        const files = Array.from(e.dataTransfer.files ?? []);
        const imageFiles = files.filter((f) => /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name) || f.type.startsWith('image/'));
        if (imageFiles.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          setIsChatDragOver(false);
          for (const img of imageFiles) {
            const droppedPath = getStudyAPI().getDroppedFilePath?.(img);
            if (droppedPath) {
              await attachSavedPhoto({ name: img.name, sourcePath: droppedPath });
            }
          }
        }
      }}
      className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
    >
      {isChatDragOver && (
        <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#38bdf8] bg-[#08080a]/85 backdrop-blur-sm">
          <div className="rounded-xl border border-[#38bdf8]/40 bg-[#0c0c0f] px-5 py-3 text-center">
            <p className="font-display text-sm font-semibold text-[#38bdf8]">
              Drop to reference &amp; study in Mentor Chat
            </p>
            <p className="mt-1 text-xs text-[#a1a1aa]">
              Automatically adds this file/folder to active context
            </p>
          </div>
        </div>
      )}
      {/* Multi-Thread Unit Tabs */}
      <div className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/[0.07] bg-[#121317] px-3 py-2 sm:px-4">
        {threads.map((t) => {
          const isCur = t.id === activeThreadId;
          return (
            <div
              key={t.id}
              onClick={() => !isStreaming && onSelectThread(t.id)}
              className={`group flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                isCur
                  ? 'border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border-transparent bg-white/[0.03] text-[#9ca3af] hover:border-white/[0.08] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <span className="inline-flex max-w-[160px] items-center gap-1.5 truncate">
                {t.isGlobal && <Globe className="h-3.5 w-3.5 shrink-0 text-[#6094ff]" />}
                <span className="truncate">{t.title}</span>
              </span>
              {!t.isGlobal && threads.length > 1 && !isStreaming && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteThread(t.id);
                  }}
                  className="rounded p-0.5 text-[#71717a] opacity-55 transition hover:bg-red-500/15 hover:text-red-400 hover:opacity-100"
                  title="Delete chat thread"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          disabled={isStreaming}
          onClick={() => onCreateThread()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition hover:border-white/25 hover:bg-white/[0.04] hover:text-white disabled:opacity-40"
          title="Open new Unit/Topic study thread"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Thread</span>
        </button>
      </div>

      {/* Chat Toolbar (Single compact scrollable strip on phone; wrapped cleanly on desktop) */}
      <header className="no-scrollbar relative z-20 flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-white/[0.07] bg-[#101218] px-3 py-2 sm:px-4 sm:py-2.5 md:flex-wrap md:overflow-visible">
        <div className="flex shrink-0 items-center gap-2 md:min-w-0">
          <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 font-sans text-xs font-medium text-[#7aa8ff]">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="max-w-[130px] truncate sm:max-w-[180px]">{activeTopic ? activeTopic.title : projectName}</span>
          </div>
          <span className="hidden font-sans text-xs font-medium tabular-nums text-[#71717a] xl:inline">
            {selectedSourceCount} sources
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 md:flex-wrap">
          {/* Study Activity Mode (Socratic / PYQ Grader / Viva) */}
          <div className="flex rounded-xl border border-white/[0.08] bg-[#0c0d11] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeStudyMode('socratic')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                studyMode === 'socratic'
                  ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              Socratic
            </button>
            <button
              type="button"
              onClick={() => onChangeStudyMode('pyq-grader')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                studyMode === 'pyq-grader'
                  ? 'border border-amber-400/25 bg-amber-500/15 text-[#fbbf24]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              <Award className="h-3 w-3" />
              <span>PYQ</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeStudyMode('viva')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                studyMode === 'viva'
                  ? 'border border-emerald-400/25 bg-emerald-500/15 text-[#34d399]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
            >
              <Mic className="h-3 w-3" />
              <span>Viva</span>
            </button>
          </div>

          {studyMode === 'pyq-grader' && (
            <div className="flex items-center gap-1 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-2 py-0.5 text-[11px]">
              {(['2', '5', '10'] as ExamMarkTier[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangePyqMarks(m)}
                  className={`rounded-md px-2 py-0.5 font-sans text-[11px] tabular-nums ${
                    pyqMarks === m ? 'bg-[#f59e0b] font-bold text-[#08080a]' : 'font-medium text-[#fbbf24]'
                  }`}
                >
                  {m}M
                </button>
              ))}
              <button
                type="button"
                onClick={() => setTimerRunning((r) => !r)}
                className="ml-1 inline-flex items-center gap-1 font-sans text-[11px] font-medium tabular-nums text-[#f5f5f4]"
                title="Click to start/pause mock exam timer"
              >
                <Timer className={`h-3 w-3 ${timerRunning ? 'text-[#f07850] animate-pulse' : 'text-[#fbbf24]'}`} />
                <span>{formatTimer(timerSeconds)}</span>
              </button>
            </div>
          )}

          {/* Mentor Answer Reveal Toggle */}
          <div className="flex rounded-xl border border-white/[0.08] bg-[#0c0d11] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeMentorMode('strict-socratic')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                mentorMode === 'strict-socratic'
                  ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
              title="Holds back standard answer until you derive it or click Standard Answer"
            >
              Strict
            </button>
            <button
              type="button"
              onClick={() => onChangeMentorMode('guided-auto-standard')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                mentorMode === 'guided-auto-standard'
                  ? 'border border-emerald-400/25 bg-emerald-500/15 text-[#34d399]'
                  : 'border border-transparent text-[#9ca3af] hover:text-white'
              }`}
              title="Asks your intuition first, then includes the Standard Textbook Answer after your attempt"
            >
              Auto Ans
            </button>
          </div>

          {/* Token Saver Toggle (Smart File Focus + Delta Prompts without quality loss) */}
          <button
            type="button"
            onClick={() => onChangeTokenSaver(!tokenSaver)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-[11.5px] font-medium transition ${
              tokenSaver
                ? 'border-emerald-500/30 bg-emerald-500/12 text-[#34d399]'
                : 'border-white/[0.09] bg-white/[0.04] text-[#9ca3af] hover:text-white'
            }`}
            title={
              tokenSaver
                ? 'Token Saver ON: auto-focuses matching files, uses delta context on follow-ups, and avoids redundant PDF reads without reducing answer depth'
                : 'Token Saver OFF: sends all checked files and full system prompt every turn'
            }
          >
            <Zap className="h-3 w-3" />
            <span>{tokenSaver ? 'Saver On' : 'Full'}</span>
          </button>

          {/* Shadcn Model Selector + AI Engine Settings */}
          <Select
            value={selectedModel}
            onValueChange={onChangeModel}
            align="right"
            icon={<Cpu className="h-3.5 w-3.5" />}
            title="Select AI Model"
            options={selectOptions}
          />

          {onOpenAiSettings && (
            <button
              type="button"
              onClick={onOpenAiSettings}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-[11.5px] font-medium text-stone-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white"
              title="AI Engine & API Keys (agy CLI / Gemini API / Groq / Ollama)"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#6094ff]" />
              <span className="hidden xl:inline">Engine</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExportRevision}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 text-[11.5px] font-medium text-stone-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-white"
            title="Export derived answers, roadmap & flashcards to Markdown"
          >
            <Download className="h-3.5 w-3.5 text-[#8b94a5]" />
            <span className="hidden sm:inline">Export</span>
          </button>
        </div>
      </header>

      {/* Messages */}
      <div
        ref={messagesScrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5 md:px-7"
      >
        <MessageListPane
          messages={messages}
          mentorMode={mentorMode}
          activeTopicTitle={activeTopic?.title}
          markdownComponents={markdownComponents}
          onSaveToNotes={stableSaveToNotes}
          onSendStarter={stableSendMessage}
          bottomRef={bottomRef}
        />
      </div>

      {/* Input Composer */}
      <div className="shrink-0 border-t border-white/10 bg-[#0d1018] px-2.5 py-2 sm:px-5 sm:py-2.5 md:px-7 md:py-3">
        <div className="mx-auto max-w-3xl space-y-1.5 sm:space-y-2">
          {focusedRefs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717a]">
                Focus:
              </span>
              {focusedRefs.map((ref) => (
                <span
                  key={ref.relPath}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#38bdf8]/40 bg-[#38bdf8]/10 px-2 py-0.5 text-xs text-[#7dd3fc]"
                >
                  {ref.isDir ? (
                    <Folder className="h-3 w-3 text-[#38bdf8]" />
                  ) : (
                    <FileText className="h-3 w-3 text-[#38bdf8]" />
                  )}
                  <span className="max-w-[200px] truncate" title={ref.relPath}>
                    {ref.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveFocusedRef(ref.relPath)}
                    className="text-[#7dd3fc] hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {messages.length > 0 && (
            <div className="no-scrollbar hidden flex-nowrap gap-1.5 overflow-x-auto pb-0.5 sm:flex sm:flex-wrap">
              {quickActions.map((qa) => {
                const Icon = qa.icon;
                return (
                  <button
                    key={qa.label}
                    type="button"
                    disabled={isStreaming}
                    onClick={() => onSendMessage(qa.prompt)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.09] bg-[#121317] px-2.5 py-1 text-[11px] font-medium text-[#d4d4d8] transition hover:border-[#4f7cff]/60 hover:text-white disabled:opacity-40"
                  >
                    <Icon className="h-3 w-3 text-[#6094ff]" />
                    <span>{qa.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Compact Mobile Action Tray (opened via + button) */}
          {showMobileActions && (
            <div className="space-y-2 rounded-xl border border-white/[0.1] bg-[#121317] p-2.5 sm:hidden">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    handlePickPhotos();
                  }}
                  disabled={isStreaming}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-[#e4e4e7] active:scale-[0.98] disabled:opacity-40"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-[#34d399]" />
                  <span>Photo / Notes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    onOpenScratchpad();
                  }}
                  disabled={isStreaming}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-[#e4e4e7] active:scale-[0.98] disabled:opacity-40"
                >
                  <PenTool className="h-3.5 w-3.5 text-[#8b94a5]" />
                  <span>Sketch Pad</span>
                </button>
              </div>
              {messages.length > 0 && (
                <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pt-0.5">
                  {quickActions.map((qa) => {
                    const Icon = qa.icon;
                    return (
                      <button
                        key={qa.label}
                        type="button"
                        disabled={isStreaming}
                        onClick={() => {
                          setShowMobileActions(false);
                          onSendMessage(qa.prompt);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.09] bg-[#0d1018] px-2.5 py-1 text-[11px] font-medium text-[#d4d4d8] active:scale-[0.97] disabled:opacity-40"
                      >
                        <Icon className="h-3 w-3 text-[#6094ff]" />
                        <span>{qa.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(isDictating || isTranscribing || speechError) && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                speechError
                  ? 'border-red-500/35 bg-red-500/10 text-red-300'
                  : isTranscribing
                    ? 'border-[#4f7cff]/40 bg-[#4f7cff]/12 text-[#93c5fd]'
                    : voiceMode === 'live'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {speechError ? (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                    <span className="truncate">{speechError}</span>
                    {onOpenAiSettings && /api key|ai keys/i.test(speechError) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSpeechError(null);
                          onOpenAiSettings();
                        }}
                        className="shrink-0 rounded-md border border-[#4f7cff]/40 bg-[#4f7cff]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#93c5fd] hover:bg-[#4f7cff]/30"
                      >
                        AI Keys
                      </button>
                    )}
                  </>
                ) : isTranscribing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#6094ff]" />
                    <span className="font-mono text-[11px]">{dictationStatus}</span>
                  </>
                ) : (
                  <>
                    <span
                      className={`h-2 w-2 shrink-0 animate-ping rounded-full ${
                        voiceMode === 'live' ? 'bg-emerald-400' : 'bg-rose-400'
                      }`}
                    />
                    <span className="shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
                      {voiceEngineLabel}
                    </span>
                    <span className="hidden truncate font-mono text-[11px] sm:inline">
                      {dictationStatus}
                    </span>
                    {dictationReady && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-[#27272a]">
                          <div
                            className={`h-full rounded-full transition-all duration-100 ${
                              voiceMode === 'live'
                                ? 'bg-gradient-to-r from-emerald-400 to-[#38bdf8]'
                                : 'bg-gradient-to-r from-rose-400 to-[#38bdf8]'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(8, micLevel * 2))}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-[#a1a1aa]">
                          {formatTimer(voiceElapsedSec)}
                        </span>
                      </div>
                    )}
                    {interimSpeech && (
                      <span className="truncate italic text-[#f5f5f4]">
                        &ldquo;{interimSpeech}&rdquo;
                      </span>
                    )}
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {!speechError && !isTranscribing && (
                  <>
                    <div className="flex items-center rounded-lg border border-white/[0.1] bg-[#0d0e12]/80 p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setVoiceMode('dictate')}
                        className={`rounded-md px-1.5 py-0.5 font-medium transition ${
                          voiceMode === 'dictate'
                            ? 'bg-rose-500/25 text-rose-200'
                            : 'text-[#9ca3af] hover:text-white'
                        }`}
                        title="Dictate into prompt box (F5)"
                      >
                        Dictate
                      </button>
                      <button
                        type="button"
                        onClick={() => setVoiceMode('live')}
                        className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium transition ${
                          voiceMode === 'live'
                            ? 'bg-emerald-500/25 text-emerald-200'
                            : 'text-[#9ca3af] hover:text-white'
                        }`}
                        title="Auto-send voice prompt when finished (F6)"
                      >
                        <Radio className="h-2.5 w-2.5" />
                        <span>Live</span>
                      </button>
                    </div>

                    {voiceMode === 'live' && (
                      <button
                        type="button"
                        onClick={() => {
                          setVoiceAutoRead((v) => {
                            if (v) {
                              try {
                                window.speechSynthesis?.cancel();
                              } catch {
                                // ignore
                              }
                            }
                            return !v;
                          });
                        }}
                        className={`rounded-lg border p-1 transition ${
                          voiceAutoRead
                            ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                            : 'border-white/[0.1] bg-white/[0.04] text-[#9ca3af] hover:text-white'
                        }`}
                        title={voiceAutoRead ? 'Auto-read tutor reply ON' : 'Auto-read tutor reply OFF'}
                      >
                        {voiceAutoRead ? (
                          <Volume2 className="h-3 w-3" />
                        ) : (
                          <VolumeX className="h-3 w-3" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void finishVoiceSession({ cancel: false })}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-2 py-1 text-[10.5px] font-semibold text-emerald-200 hover:bg-emerald-500/30"
                      title="Finish & transcribe (Enter / F5)"
                    >
                      <Check className="h-3 w-3" />
                      <span>{voiceMode === 'live' ? 'Send' : 'Done'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void finishVoiceSession({ cancel: true })}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-1 text-[#a1a1aa] hover:text-white"
                      title="Cancel (Esc)"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </>
                )}

                {speechError && (
                  <button
                    type="button"
                    onClick={() => setSpeechError(null)}
                    className="shrink-0 text-[10.5px] font-medium text-[#a1a1aa] hover:text-white"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}

          {attachedPhotos.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {attachedPhotos.map((photo) => (
                <div
                  key={photo.id}
                  className="group relative flex items-center gap-2 rounded-xl border border-[#38bdf8]/40 bg-[#08080a] p-1.5 pr-2 text-xs"
                >
                  {photo.previewUrl && (
                    <button
                      type="button"
                      onClick={() => onOpenSourceLink(photo.absPath, photo.name)}
                      className="h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-[#27272a]"
                      title="Preview uploaded photo"
                    >
                      <img
                        src={photo.previewUrl}
                        alt={photo.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  )}
                  <div className="min-w-0 max-w-[160px]">
                    <p className="truncate text-[11px] font-medium text-[#e4e4e7]">
                      {photo.name}
                    </p>
                    <p className="font-mono text-[9.5px] text-[#71717a]">
                      {photo.ocrPending
                        ? 'Scanning OCR…'
                        : photo.ocrText
                          ? 'OCR ready'
                          : 'Photo attached'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedPhotos((prev) => prev.filter((p) => p.id !== photo.id))
                    }
                    className="rounded p-0.5 text-[#71717a] hover:bg-red-500/15 hover:text-red-400"
                    title="Remove photo"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex items-end gap-1.5 sm:gap-2">
            <input
              ref={mobilePhotoInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                for (const file of files) {
                  const reader = new FileReader();
                  reader.onload = async () => {
                    if (typeof reader.result === 'string') {
                      await attachSavedPhoto({ name: file.name, base64DataUrl: reader.result }, reader.result);
                    }
                  };
                  reader.readAsDataURL(file);
                }
              }}
            />

            {/* Mobile + Button (Photo, Sketch, Quick Prompts) */}
            <button
              type="button"
              onClick={() => setShowMobileActions((v) => !v)}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition sm:hidden ${
                showMobileActions
                  ? 'border-[#4f7cff]/60 bg-[#4f7cff]/20 text-white'
                  : 'border-white/[0.1] bg-white/[0.04] text-[#9ca3af] hover:text-white'
              }`}
              title="Photo, Sketch & Quick Actions"
            >
              <Plus className={`h-4 w-4 transition-transform ${showMobileActions ? 'rotate-45' : ''}`} />
            </button>

            <textarea
              rows={1}
              value={composerText}
              onChange={(e) => {
                setInterimSpeech('');
                setDraft(e.target.value);
              }}
              onPaste={handlePastePhoto}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="Ask anything or tap mic…"
              className="max-h-28 min-h-[38px] min-w-0 flex-1 resize-none rounded-xl border border-white/[0.1] bg-[#0d0e12] px-3 py-2 text-[13.5px] text-[#f5f5f4] placeholder-[#6b7280] transition-colors focus:border-[#4f7cff] focus:outline-none sm:order-2 sm:max-h-36 sm:min-h-[44px] sm:resize-y sm:px-3.5 sm:py-2.5 sm:text-sm"
            />

            {/* Mobile inline Voice Mic button */}
            <button
              type="button"
              onClick={toggleDictation}
              disabled={isStreaming || isTranscribing}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition active:scale-[0.97] disabled:opacity-40 sm:hidden ${
                isDictating
                  ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                  : isTranscribing
                    ? 'border-[#4f7cff]/50 bg-[#4f7cff]/20 text-[#93c5fd]'
                    : 'border-white/[0.1] bg-white/[0.04] text-[#6094ff]'
              }`}
              title="Voice input"
            >
              {isTranscribing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isDictating ? (
                <MicOff className="h-4 w-4 animate-pulse text-rose-400" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </button>

            <div className="shrink-0 sm:order-3">
              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  className="flex h-9 w-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 text-xs font-semibold text-red-300 transition-all hover:bg-red-500/25 active:scale-[0.97] sm:h-11 sm:w-auto sm:px-4"
                  title="Stop generating"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="hidden sm:inline">Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!composerText.trim() && attachedPhotos.length === 0}
                  className="flex h-9 w-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_2px_12px_rgba(50,88,216,0.4)] transition-all hover:brightness-110 active:scale-[0.97] disabled:opacity-40 disabled:shadow-none sm:h-11 sm:w-auto sm:px-4"
                  title="Send"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              )}
            </div>

            {/* Desktop inline Photo / Sketch / Speak controls */}
            <div className="hidden shrink-0 items-center gap-2 sm:order-1 sm:flex">
              <button
                type="button"
                onClick={handlePickPhotos}
                disabled={isStreaming}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs text-[#d4d4d8] transition-all hover:border-[#4f7cff]/50 hover:text-white active:scale-[0.97] disabled:opacity-40"
                title="Upload Photo / Handwritten Notes"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[#34d399]" />
                <span>Photo</span>
              </button>

              <button
                type="button"
                onClick={onOpenScratchpad}
                disabled={isStreaming}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs text-[#d4d4d8] transition-all hover:border-[#4f7cff]/50 hover:text-white active:scale-[0.97] disabled:opacity-40"
                title="Open Diagram Sketch & Trace Table Scratchpad"
              >
                <PenTool className="h-3.5 w-3.5 text-[#8b94a5]" />
                <span>Sketch</span>
              </button>

              <button
                type="button"
                onClick={toggleDictation}
                disabled={isStreaming || isTranscribing}
                className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-40 ${
                  isDictating
                    ? 'border-rose-500/60 bg-rose-500/20 text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.22)]'
                    : isTranscribing
                      ? 'border-[#4f7cff]/50 bg-[#4f7cff]/20 text-[#93c5fd]'
                      : 'border-white/[0.09] bg-white/[0.04] text-[#d4d4d8] hover:border-[#4f7cff]/50 hover:text-white'
                }`}
                title="Voice input (/voice, F5 dictate, F6 live)"
              >
                {isTranscribing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6094ff]" />
                ) : isDictating ? (
                  <MicOff className="h-3.5 w-3.5 animate-pulse text-rose-400" />
                ) : (
                  <Mic className="h-3.5 w-3.5 text-[#6094ff]" />
                )}
                <span>{isTranscribing ? 'Wait…' : isDictating ? 'Done' : 'Speak'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
};
