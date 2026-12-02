import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  PenTool,
  Table2,
  Eraser,
  Trash2,
  Send,
  Plus,
} from 'lucide-react';
import { getStudyAPI } from '@/lib/studyApiClient';

interface ScratchpadDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSendToMentor: (prompt: string) => void;
}

const PEN_COLORS = ['#38bdf8', '#10b981', '#f07850', '#f5f5f4'];

const TABLE_PRESETS: Record<string, { headers: string[]; rows: string[][] }> = {
  'CPU Scheduling': {
    headers: ['Process', 'AT', 'BT', 'CT', 'TAT', 'WT'],
    rows: [
      ['P1', '', '', '', '', ''],
      ['P2', '', '', '', '', ''],
      ['P3', '', '', '', '', ''],
    ],
  },
  'Page Replacement': {
    headers: ['Ref Page', 'Frame 1', 'Frame 2', 'Frame 3', 'Hit/Fault'],
    rows: [
      ['', '', '', '', 'Fault'],
      ['', '', '', '', 'Fault'],
      ['', '', '', '', ''],
    ],
  },
  'DFA Transition': {
    headers: ['State', 'Input 0', 'Input 1', 'Accept?'],
    rows: [
      ['-> q0', '', '', 'No'],
      ['q1', '', '', 'Yes'],
    ],
  },
};

export const ScratchpadDrawer: React.FC<ScratchpadDrawerProps> = ({
  isOpen,
  onClose,
  onSendToMentor,
}) => {
  const [tab, setTab] = useState<'sketch' | 'table'>('sketch');
  const [color, setColor] = useState('#38bdf8');
  const [erasing, setErasing] = useState(false);
  const [note, setNote] = useState('');

  const [headers, setHeaders] = useState<string[]>(TABLE_PRESETS['CPU Scheduling'].headers);
  const [rows, setRows] = useState<string[][]>(TABLE_PRESETS['CPU Scheduling'].rows);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);

  useEffect(() => {
    if (!isOpen || tab !== 'sketch' || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Initialize background once if blank
    if (canvas.dataset.init !== '1') {
      ctx.fillStyle = '#08080a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      canvas.dataset.init = '1';
    }
  }, [isOpen, tab]);

  if (!isOpen) return null;

  const getPos = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#08080a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  const handleSendSketch = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const savedPath = await getStudyAPI().fs.saveScratchpadPng(dataUrl);
    const extra = note.trim() ? `\nMy explanation: ${note.trim()}` : '';
    onSendToMentor(
      `I sketched my derivation/diagram attempt here: "${savedPath}". Please inspect that image file and check my work using Socratic hints (do not spoil the whole solution unless I got it right!).${extra}`,
    );
    onClose();
  };

  const handleSendTable = () => {
    const headerLine = `| ${headers.join(' | ')} |`;
    const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
    const bodyLines = rows.map((r) => `| ${r.map((c) => c || ' ').join(' | ')} |`);
    const mdTable = [headerLine, sepLine, ...bodyLines].join('\n');
    const extra = note.trim() ? `\n\nNotes: ${note.trim()}` : '';
    onSendToMentor(
      `Here is my trace table attempt. Please validate each step and ask me targeted questions if anything is off:\n\n${mdTable}${extra}`,
    );
    onClose();
  };

  return (
    <div
      className="titlebar-no-drag animate-fade-in fixed inset-x-0 bottom-0 top-[52px] z-50 flex items-center justify-center bg-black/72 p-3 backdrop-blur-md sm:p-5"
      onClick={onClose}
    >
      <div
        className="animate-scale-in flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121317]/98 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#14161b] px-5">
          <div className="flex items-center gap-3">
            <div className="flex rounded-xl border border-white/[0.08] bg-[#0c0d11] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('sketch')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition ${
                  tab === 'sketch'
                    ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'border border-transparent text-[#9ca3af] hover:text-white'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" />
                <span>Diagram Sketch</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('table')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition ${
                  tab === 'table'
                    ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'border border-transparent text-[#9ca3af] hover:text-white'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>Trace Table</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/[0.18] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5">
          {tab === 'sketch' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {PEN_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setColor(c);
                        setErasing(false);
                      }}
                      className={`h-6 w-6 rounded-full border-2 transition ${
                        !erasing && color === c ? 'scale-110 border-white shadow-sm' : 'border-white/20'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => setErasing((v) => !v)}
                    className={`ml-2 inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition ${
                      erasing
                        ? 'border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'border-white/[0.09] bg-white/[0.04] text-[#9ca3af] hover:text-white'
                    }`}
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    <span>Eraser</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={clearCanvas}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 text-xs font-medium text-[#9ca3af] transition hover:border-red-500/35 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              </div>

              <canvas
                ref={canvasRef}
                width={820}
                height={380}
                onMouseDown={(e) => {
                  isDrawingRef.current = true;
                  const ctx = canvasRef.current?.getContext('2d');
                  if (!ctx) return;
                  const { x, y } = getPos(e);
                  ctx.beginPath();
                  ctx.moveTo(x, y);
                }}
                onMouseMove={(e) => {
                  if (!isDrawingRef.current) return;
                  const ctx = canvasRef.current?.getContext('2d');
                  if (!ctx) return;
                  const { x, y } = getPos(e);
                  ctx.strokeStyle = erasing ? '#08080a' : color;
                  ctx.lineWidth = erasing ? 18 : 3;
                  ctx.lineCap = 'round';
                  ctx.lineJoin = 'round';
                  ctx.lineTo(x, y);
                  ctx.stroke();
                }}
                onMouseUp={() => {
                  isDrawingRef.current = false;
                }}
                onMouseLeave={() => {
                  isDrawingRef.current = false;
                }}
                className="w-full cursor-crosshair rounded-xl border border-white/[0.08] bg-[#08080a]"
              />
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-sans text-xs font-medium text-[#71717a]">Presets:</span>
                {Object.keys(TABLE_PRESETS).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setHeaders([...TABLE_PRESETS[preset].headers]);
                      setRows(TABLE_PRESETS[preset].rows.map((r) => [...r]));
                    }}
                    className="h-7 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 text-xs font-medium text-stone-200 transition hover:border-white/[0.18] hover:text-white"
                  >
                    {preset}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setRows((prev) => [...prev, Array(headers.length).fill('')])}
                  className="ml-auto inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 text-xs font-medium text-[#7aa8ff] hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                  <span>Row</span>
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-white/[0.03]">
                      {headers.map((h, ci) => (
                        <th key={ci} className="border border-white/[0.07] p-2">
                          <input
                            value={h}
                            onChange={(e) =>
                              setHeaders((prev) => prev.map((x, idx) => (idx === ci ? e.target.value : x)))
                            }
                            className="w-full bg-transparent text-center font-display font-semibold text-[#7aa8ff] focus:outline-none"
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-white/[0.07] p-1">
                            <input
                              value={cell}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((r, rIdx) =>
                                    rIdx === ri ? r.map((c, cIdx) => (cIdx === ci ? e.target.value : c)) : r,
                                  ),
                                )
                              }
                              className="w-full bg-transparent px-1.5 py-1.5 text-center font-sans text-xs text-stone-100 focus:outline-none"
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note or question about your attempt..."
            className="h-10 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 text-xs text-white placeholder-[#71717a] focus:border-[#4f7cff]/60 focus:outline-none"
          />
        </div>

        <footer className="flex justify-end gap-2 border-t border-white/[0.07] bg-[#14161b] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3.5 text-xs font-medium text-[#9ca3af] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={tab === 'sketch' ? handleSendSketch : handleSendTable}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.18] bg-gradient-to-b from-[#4f7cff] to-[#3258d8] px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:brightness-110"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Send Attempt to Mentor</span>
          </button>
        </footer>
      </div>
    </div>
  );
};
