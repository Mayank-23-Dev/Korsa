import React, { useEffect, useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import { Select } from '@/components/ui/select';
import type {
  AgyModelInfo,
  ChatMessage,
  ChatThread,
  ExamMarkTier,
  MentorMode,
  StudyActivityMode,
  StudyTopicNode,
} from '@/types/study';
import {
  decodeDiagramStudyUrl,
  parseMentorContent,
  type ParsedDiagramToken,
} from '@/utils/citationParser';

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
  onOpenDiagramToken: (token: ParsedDiagramToken) => void;
  onOpenSourceLink: (href: string, label?: string) => void;
  onSaveToNotes: (title: string, content: string) => void;
  onDropSourceRef: (ref: DroppedChatSourceRef) => void;
  onRemoveFocusedRef: (relPath: string) => void;
}

function cleanTextForNote(raw: string): string {
  return raw
    .replace(/(?:```[a-z]*\s*\n?)?\[\[ROADMAP\]\][\s\S]*?\[\[\/ROADMAP\]\](?:\s*```)?/gi, '')
    .replace(/(?:```[a-z]*\s*\n?)?\[\[FLASHCARDS\]\][\s\S]*?\[\[\/FLASHCARDS\]\](?:\s*```)?/gi, '')
    .replace(/\[\[STANDARD_ANSWER\]\]\s*/gi, '\n### Standard Answer\n\n')
    .replace(/\[\[\/STANDARD_ANSWER\]\]/gi, '\n')
    .replace(
      /\[\[DIAGRAM\|([^|\]]+)\|([^|\]]*)\|([^|\]]*)\|([^\]]*)\]\]/gi,
      (_f, file: string, loc: string, _fig: string, caption: string) =>
        `> **Diagram Reference:** ${caption.trim() || file.trim()} (\`${file.trim()}\`${loc.trim() ? `, ${loc.trim()}` : ''})`,
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function flattenChildrenText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenChildrenText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenChildrenText(node.props.children);
  }
  return '';
}

function buildMarkdownComponents(
  onOpenDiagramToken: (token: ParsedDiagramToken) => void,
  onOpenSourceLink: (href: string, label?: string) => void,
) {
  return {
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
      const diagToken = href ? decodeDiagramStudyUrl(href) : null;
      if (diagToken) {
        return (
          <button
            type="button"
            onClick={() => onOpenDiagramToken(diagToken)}
            className="my-1 mr-1.5 inline-flex items-center gap-2 rounded-lg border border-[#38bdf8]/45 bg-[#38bdf8]/10 px-2.5 py-1 text-left font-sans text-xs font-medium text-[#7dd3fc] transition hover:border-[#38bdf8] hover:bg-[#38bdf8]/20"
          >
            <Eye className="h-3.5 w-3.5 shrink-0 text-[#38bdf8]" />
            <span>{children}</span>
          </button>
        );
      }

      const isExternalWeb = Boolean(href && /^https?:\/\//i.test(href));
      if (href && !isExternalWeb) {
        const label = flattenChildrenText(children);
        return (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenSourceLink(href, label);
            }}
            className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-[#38bdf8]/35 bg-[#38bdf8]/10 px-1.5 py-0.5 font-sans text-[12px] font-medium text-[#7dd3fc] transition hover:border-[#38bdf8] hover:bg-[#38bdf8]/20"
            title={`Open inside Socratic Viewer (${href})`}
          >
            <FileText className="h-3 w-3 shrink-0 text-[#38bdf8]" />
            <span>{children}</span>
          </button>
        );
      }

      return (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="text-[#38bdf8] underline decoration-[#38bdf8]/40 underline-offset-2 hover:text-[#7dd3fc]"
        >
          {children}
        </a>
      );
    },
  };
}

const StandardAnswerCard: React.FC<{
  content: string;
  defaultOpen?: boolean;
  markdownComponents: ReturnType<typeof buildMarkdownComponents>;
  onSaveNote?: () => void;
}> = ({ content, defaultOpen = true, markdownComponents, onSaveNote }) => {
  const [open, setOpen] = useState(defaultOpen);
  const [justSaved, setJustSaved] = useState(false);
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[#10b981]/40 bg-[#10b981]/5">
      <div className="flex w-full items-center justify-between border-b border-[#10b981]/20 bg-[#10b981]/10 px-3.5 py-2 text-xs font-semibold text-[#34d399]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex flex-1 items-center gap-2 text-left font-display"
        >
          <BookOpenCheck className="h-4 w-4" />
          <span>STANDARD TEXTBOOK &amp; EXAM ANSWER</span>
        </button>
        <div className="flex items-center gap-2">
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
      {open && (
        <div className="study-prose px-4 py-3 text-sm">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            urlTransform={(url) => url}
            components={markdownComponents}
          >
            {content}
          </ReactMarkdown>
        </div>
      )}
    </div>
  );
};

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
  onOpenDiagramToken,
  onOpenSourceLink,
  onSaveToNotes,
  onDropSourceRef,
  onRemoveFocusedRef,
}) => {
  const [draft, setDraft] = useState('');
  const [savedNoteMsgId, setSavedNoteMsgId] = useState<string | null>(null);
  const [isChatDragOver, setIsChatDragOver] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(5 * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [dictationReady, setDictationReady] = useState(false);
  const [dictationStatus, setDictationStatus] = useState<string>('Starting Whisper mic…');
  const [interimSpeech, setInterimSpeech] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [attachedPhotos, setAttachedPhotos] = useState<AttachedPhoto[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const isDictatingRef = useRef(false);
  isDictatingRef.current = isDictating;
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);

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
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  const stopMicCapture = () => {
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

  // Subscribe to offline Whisper Talk-to-Type speech events
  useEffect(() => {
    const speechApi = window.studyAPI?.speech;
    if (!speechApi) return;
    const unsub = speechApi.onEvent((ev) => {
      if (ev.type === 'status') {
        setDictationStatus(ev.text || 'Preparing Whisper…');
      } else if (ev.type === 'ready') {
        setDictationReady(true);
        setDictationStatus(`Whisper (${ev.recognizer || 'base.en'}) • Live typing…`);
        setSpeechError(null);
      } else if (ev.type === 'interim') {
        setInterimSpeech(ev.text || '');
      } else if (ev.type === 'final') {
        setInterimSpeech('');
        const text = ev.text?.trim();
        if (text) {
          setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
        }
      } else if (ev.type === 'error') {
        stopMicCapture();
        setSpeechError(ev.error || 'Voice dictation failed.');
        setIsDictating(false);
        setDictationReady(false);
        setInterimSpeech('');
      } else if (ev.type === 'stopped') {
        stopMicCapture();
        setIsDictating(false);
        setDictationReady(false);
        setInterimSpeech((cur) => {
          if (cur.trim()) {
            setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${cur.trim()}` : cur.trim()));
          }
          return '';
        });
      }
    });
    return () => {
      unsub();
      stopMicCapture();
      if (isDictatingRef.current) {
        speechApi.stop().catch(() => {});
      }
    };
  }, []);

  const toggleDictation = async () => {
    const speechApi = window.studyAPI?.speech;
    if (isDictating) {
      stopMicCapture();
      if (interimSpeech.trim()) {
        const trailing = interimSpeech.trim();
        setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${trailing}` : trailing));
      }
      setIsDictating(false);
      setDictationReady(false);
      setInterimSpeech('');
      if (speechApi) await speechApi.stop();
      return;
    }

    setSpeechError(null);
    if (!speechApi) {
      setSpeechError('Voice dictation requires the Electron desktop app.');
      return;
    }

    try {
      setIsDictating(true);
      setDictationReady(false);
      setDictationStatus('Opening microphone & loading Whisper…');

      const startRes = await speechApi.start();
      if (!startRes.ok) {
        setIsDictating(false);
        setSpeechError(startRes.error || 'Could not start Whisper dictation.');
        return;
      }
      if (startRes.alreadyReady) {
        setDictationReady(true);
        setDictationStatus('Whisper (base.en) • Live typing…');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      let lastMeterTick = 0;
      processor.onaudioprocess = (event) => {
        if (!isDictatingRef.current) return;
        const floatSamples = event.inputBuffer.getChannelData(0);
        const pcm16 = new Int16Array(floatSamples.length);
        let sumSq = 0;
        for (let i = 0; i < floatSamples.length; i++) {
          const s = Math.max(-1, Math.min(1, floatSamples[i]));
          sumSq += s * s;
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }

        const now = performance.now();
        if (now - lastMeterTick > 100) {
          lastMeterTick = now;
          const rms = Math.sqrt(sumSq / Math.max(1, floatSamples.length));
          setMicLevel(Math.min(100, Math.round(rms * 400)));
        }

        const bytes = new Uint8Array(pcm16.buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        speechApi.pushPcm(btoa(binary), audioCtx.sampleRate);
      };

      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);
    } catch (err) {
      stopMicCapture();
      setIsDictating(false);
      setDictationReady(false);
      setSpeechError(
        err instanceof Error ? err.message : 'Microphone permission or audio capture failed.',
      );
    }
  };

  const composerText = interimSpeech
    ? draft.trimEnd()
      ? `${draft.trimEnd()} ${interimSpeech}`
      : interimSpeech
    : draft;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleDictation();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const attachSavedPhoto = async (
    payload: { name?: string; sourcePath?: string; base64DataUrl?: string },
    previewHint?: string,
  ) => {
    const fsApi = window.studyAPI?.fs;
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
    if (isStreaming || !window.studyAPI?.dialog?.pickImages) return;
    const paths = await window.studyAPI.dialog.pickImages();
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
    if ((!trimmed && attachedPhotos.length === 0) || isStreaming) return;
    if (isDictating) {
      stopMicCapture();
      window.studyAPI?.speech?.stop().catch(() => {});
      setIsDictating(false);
      setDictationReady(false);
      setInterimSpeech('');
    }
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

  const markdownComponents = useMemo(
    () => buildMarkdownComponents(onOpenDiagramToken, onOpenSourceLink),
    [onOpenDiagramToken, onOpenSourceLink],
  );

  const renderAssistantBody = (raw: string) => {
    const { cleanMarkdown, standardAnswers } = parseMentorContent(raw);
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
                defaultOpen={mentorMode === 'guided-auto-standard' || idx === standardAnswers.length - 1}
                markdownComponents={markdownComponents}
                onSaveNote={() =>
                  onSaveToNotes(
                    activeTopic?.title ? `${activeTopic.title} — Standard Answer` : 'Standard Answer Note',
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
                <span className="font-medium">Building Topic → Sub-topic → Sub-sub-topic Roadmap…</span>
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
                  Synced <strong>{rmReady[1]}</strong> unit{rmReady[1] === '1' ? '' : 's'} to Topic Roadmap →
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
                rehypePlugins={[rehypeKatex]}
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
  };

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
            const droppedPath = window.studyAPI?.getDroppedFilePath?.(img);
            if (droppedPath) {
              await attachSavedPhoto({ name: img.name, sourcePath: droppedPath });
            }
          }
        }
      }}
      className="relative z-10 flex min-w-0 flex-1 flex-col bg-transparent"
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
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.07] bg-[#121317]/88 px-4 py-2 backdrop-blur-xl">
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

      {/* Chat Toolbar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.07] bg-[#121317]/82 px-4 py-2.5 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 font-sans text-xs font-medium text-[#7aa8ff]">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="max-w-[180px] truncate">{activeTopic ? activeTopic.title : projectName}</span>
          </div>
          <span className="hidden font-sans text-xs font-medium tabular-nums text-[#71717a] xl:inline">
            {selectedSourceCount} sources
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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

          {/* Shadcn agy Model Selector */}
          <Select
            value={selectedModel}
            onValueChange={onChangeModel}
            align="right"
            icon={<Cpu className="h-3.5 w-3.5" />}
            title="Background agy CLI model"
            options={[
              { value: '', label: 'agy default', description: 'Workspace default reasoning model' },
              ...models.map((m) => ({
                value: m.slug,
                label: m.name,
              })),
            ]}
          />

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
      <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 md:px-7">
        {messages.length === 0 ? (
          <div className="animate-scale-in mx-auto mt-6 max-w-xl rounded-3xl border border-white/15 bg-[#0b0d14]/82 p-6 shadow-xl backdrop-blur-xl sm:mt-10 sm:p-7">
            <div className="flex items-center gap-2 font-sans text-xs font-semibold tracking-wide text-[#38bdf8]">
              <Terminal className="h-4 w-4" />
              <span>Socratic Mentor Ready</span>
            </div>
            <h2 className="mt-3 font-display text-lg font-semibold text-[#f5f5f4] sm:text-xl">
              What unit or concept do you want to master today?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
              Check the PDFs, notes, or folders you want in the left <strong className="text-[#e4e4e7]">Sources</strong>{' '}
              sidebar, then ask below. I will break it into sub-sub-topics, quiz your intuition one hint at a time,
              and link diagrams directly from your PDFs.
            </p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {[
                'Break my selected sources into a Unit -> Sub-sub-topic study roadmap and start with the first concept.',
                'I want to revise Unit 2 step-by-step using Socratic questions and diagram links.',
                'Quiz me on high-yield exam pitfalls and 5-mark/10-mark derivations from these files.',
                'Help me derive the core algorithms/theorems here one hint at a time.',
              ].map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => onSendMessage(starter)}
                  className="rounded-xl border border-[#27272a] bg-[#08080a] p-3 text-left text-xs text-[#d4d4d8] transition-all duration-150 hover:-translate-y-0.5 hover:border-[#38bdf8]/60 hover:bg-[#121217] active:scale-[0.98]"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4 sm:space-y-5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`animate-slide-up rounded-2xl border p-4 shadow-sm transition-colors duration-200 sm:p-5 ${
                  msg.role === 'user'
                    ? 'ml-auto max-w-[92%] border-[#38bdf8]/35 bg-gradient-to-br from-[#1e3fd8]/25 via-[#2552f5]/15 to-[#38bdf8]/10 text-[#f5f5f4] backdrop-blur-md sm:max-w-[85%]'
                    : 'border-white/10 bg-[#0b0d14]/82 text-[#e4e4e7] backdrop-blur-md hover:border-[#38bdf8]/35'
                }`}
              >
                <div className="mb-2 flex items-center justify-between font-sans text-xs text-[#71717a]">
                  <span className={`font-semibold ${msg.role === 'user' ? 'text-[#38bdf8]' : 'text-[#a1a1aa]'}`}>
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
                          onSaveToNotes(
                            activeTopic?.title || firstLine.slice(0, 48),
                            cleaned,
                          );
                          setSavedNoteMsgId(msg.id);
                          window.setTimeout(() => setSavedNoteMsgId(null), 1500);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0d1018] px-2 py-0.5 font-sans text-[11px] font-medium text-[#a1a1aa] transition hover:border-[#f59e0b]/50 hover:text-[#fbbf24]"
                        title="Save this reply into Study Notes"
                      >
                        {savedNoteMsgId === msg.id ? (
                          <Check className="h-3 w-3 text-[#10b981]" />
                        ) : (
                          <NotebookPen className="h-3 w-3 text-[#f59e0b]" />
                        )}
                        <span>{savedNoteMsgId === msg.id ? 'Saved' : 'Save Note'}</span>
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
                  renderAssistantBody(msg.content)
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
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Input Composer */}
      <div className="border-t border-white/10 bg-[#0b0d14]/80 px-3 py-2.5 backdrop-blur-xl sm:px-5 md:px-7 md:py-3">
        <div className="mx-auto max-w-3xl space-y-2">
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
            <div className="flex flex-wrap gap-1.5">
              {quickActions.map((qa) => {
                const Icon = qa.icon;
                return (
                  <button
                    key={qa.label}
                    type="button"
                    disabled={isStreaming}
                    onClick={() => onSendMessage(qa.prompt)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#27272a] bg-[#08080a] px-2.5 py-1 text-[11px] text-[#d4d4d8] transition hover:border-[#38bdf8]/60 hover:text-[#38bdf8] disabled:opacity-40"
                  >
                    <Icon className="h-3 w-3 text-[#38bdf8]" />
                    <span>{qa.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {(isDictating || speechError) && (
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                speechError
                  ? 'border-red-500/35 bg-red-500/10 text-red-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                {speechError ? (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                    <span className="truncate">{speechError}</span>
                  </>
                ) : (
                  <>
                    <span className="h-2 w-2 shrink-0 animate-ping rounded-full bg-rose-400" />
                    <span className="font-mono text-[11px] text-rose-300">
                      {dictationReady ? dictationStatus : dictationStatus}
                    </span>
                    {dictationReady && (
                      <div className="flex items-center gap-1">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[#27272a]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-rose-400 to-[#38bdf8] transition-all duration-150"
                            style={{ width: `${Math.min(100, Math.max(8, micLevel * 2))}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-[#a1a1aa]">
                          {micLevel > 1 ? 'Voice' : 'Speak clearly'}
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
              <button
                type="button"
                onClick={() => {
                  if (speechError) setSpeechError(null);
                  else toggleDictation();
                }}
                className="shrink-0 text-[10.5px] font-medium text-[#a1a1aa] hover:text-white"
              >
                {speechError ? 'Dismiss' : 'Stop (Ctrl+M)'}
              </button>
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
            <button
              type="button"
              onClick={handlePickPhotos}
              disabled={isStreaming}
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[#27272a] bg-[#08080a] px-2.5 text-xs text-[#d4d4d8] transition-all hover:border-[#38bdf8]/60 hover:text-[#38bdf8] active:scale-[0.97] disabled:opacity-40 sm:px-3"
              title="Upload Photo / Handwritten Notes (or Ctrl+V paste image)"
            >
              <ImagePlus className="h-3.5 w-3.5 text-[#10b981]" />
              <span className="hidden md:inline">Photo</span>
            </button>

            <button
              type="button"
              onClick={onOpenScratchpad}
              disabled={isStreaming}
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[#27272a] bg-[#08080a] px-2.5 text-xs text-[#d4d4d8] transition-all hover:border-[#38bdf8]/60 hover:text-[#38bdf8] active:scale-[0.97] disabled:opacity-40 sm:px-3"
              title="Open Diagram Sketch & Trace Table Scratchpad"
            >
              <PenTool className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Scratchpad</span>
            </button>

            <button
              type="button"
              onClick={toggleDictation}
              disabled={isStreaming}
              className={`flex h-11 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-40 sm:px-3 ${
                isDictating
                  ? 'border-rose-500/60 bg-rose-500/20 text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.22)]'
                  : 'border-[#27272a] bg-[#08080a] text-[#d4d4d8] hover:border-[#38bdf8]/60 hover:text-[#38bdf8]'
              }`}
              title={
                isDictating
                  ? 'Stop Talk-to-Type dictation (Ctrl+M)'
                  : 'Talk to Type — Whisper voice dictation (Ctrl+M)'
              }
            >
              {isDictating ? (
                <MicOff className="h-3.5 w-3.5 text-rose-400 animate-pulse" />
              ) : (
                <Mic className="h-3.5 w-3.5 text-[#38bdf8]" />
              )}
              <span className="hidden lg:inline">{isDictating ? 'Stop' : 'Speak'}</span>
            </button>

            <textarea
              rows={2}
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
              placeholder="Write your approach, upload/paste a photo, or press Speak... (Enter to send)"
              className="max-h-40 min-h-[46px] min-w-0 flex-1 resize-y rounded-xl border border-[#27272a] bg-[#08080a] px-3 py-2.5 text-sm text-[#f5f5f4] placeholder-[#52525b] transition focus:border-[#38bdf8] focus:ring-2 focus:ring-[#38bdf8]/20 focus:outline-none sm:px-3.5"
            />

            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 px-3 text-xs font-semibold text-red-300 transition-all hover:bg-red-500/25 active:scale-[0.97] sm:px-4"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!composerText.trim() && attachedPhotos.length === 0}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1e3fd8] via-[#2552f5] to-[#38bdf8] px-3 text-xs font-semibold text-white shadow-[0_2px_14px_rgba(30,63,216,0.45),inset_0_1px_0_rgba(255,255,255,0.3)] transition-all hover:brightness-110 active:scale-[0.97] disabled:opacity-40 disabled:shadow-none sm:px-4"
              >
                <Send className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </form>
        </div>
      </div>
    </main>
  );
};
