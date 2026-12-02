import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  Sparkles,
  GitBranch,
  Play,
  ListTree,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
  ChevronsDownUp,
  Plus,
  Pencil,
  Trash2,
  Lightbulb,
  X,
  Globe,
  RefreshCw,
  BookOpenCheck,
} from 'lucide-react';
import type { SourceIndex, StudyTopicNode, TopicStatus } from '@/types/study';
import {
  addChildTopic,
  addRootTopic,
  collectExpandableTopicIds,
  computeRoadmapStats,
  findUnrecognizedTopicSuggestions,
  removeTopicFromTree,
  renameTopicInTree,
  type TopicSuggestion,
} from '@/utils/roadmapUtils';

interface TopicRoadmapPanelProps {
  width?: number;
  roadmap: StudyTopicNode[];
  activeTopicId: string | null;
  isGlobalThread: boolean;
  roadmapScope: 'thread' | 'global';
  hasGlobalRoadmap: boolean;
  sourceIndex: SourceIndex | null;
  selectedPaths: string[];
  excludedPaths: string[];
  expandedTopicIds: string[];
  dismissedTitles: string[];
  onChangeExpandedTopicIds: (ids: string[]) => void;
  onChangeDismissedTitles: (titles: string[]) => void;
  onChangeRoadmapScope: (scope: 'thread' | 'global') => void;
  onSyncFromGlobal: () => void;
  onSelectTopic: (node: StudyTopicNode) => void;
  onRequestStandardAnswer: (node: StudyTopicNode) => void;
  onCycleStatus: (topicId: string) => void;
  onUpdateRoadmap: (nextRoadmap: StudyTopicNode[]) => Promise<void>;
  onRequestBreakdown: () => void;
}

const LEVEL_BADGE: Record<StudyTopicNode['level'], string> = {
  unit: 'border-[#4f7cff]/35 bg-[#4f7cff]/12 text-[#7aa8ff]',
  topic: 'border-white/[0.1] bg-white/[0.04] text-[#9ca3af]',
  subtopic: 'border-white/[0.08] bg-white/[0.03] text-[#71717a]',
  subsubtopic: 'border-white/[0.06] bg-white/[0.02] text-[#6b7280]',
};

export const TopicRoadmapPanel: React.FC<TopicRoadmapPanelProps> = ({
  width,
  roadmap,
  activeTopicId,
  isGlobalThread,
  roadmapScope,
  hasGlobalRoadmap,
  sourceIndex,
  selectedPaths,
  excludedPaths,
  expandedTopicIds,
  dismissedTitles,
  onChangeExpandedTopicIds,
  onChangeDismissedTitles,
  onChangeRoadmapScope,
  onSyncFromGlobal,
  onSelectTopic,
  onRequestStandardAnswer,
  onCycleStatus,
  onUpdateRoadmap,
  onRequestBreakdown,
}) => {
  const expandedIds = useMemo(() => new Set(expandedTopicIds), [expandedTopicIds]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [addingParentId, setAddingParentId] = useState<string | 'ROOT' | null>(null);
  const [addDraft, setAddDraft] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(true);

  const editInputRef = useRef<HTMLInputElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const seenRoadmapIdsRef = useRef<Set<string>>(new Set());

  // Auto-expand newly appearing expandable nodes without overriding user collapses
  useEffect(() => {
    const allExpandable = collectExpandableTopicIds(roadmap);
    const newlyAdded = allExpandable.filter((id) => !seenRoadmapIdsRef.current.has(id));
    if (newlyAdded.length > 0) {
      for (const id of newlyAdded) seenRoadmapIdsRef.current.add(id);
      if (expandedTopicIds.length === 0) {
        onChangeExpandedTopicIds(Array.from(new Set([...expandedTopicIds, ...newlyAdded])));
      }
    }
  }, [roadmap, expandedTopicIds, onChangeExpandedTopicIds]);

  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    if (addingParentId && addInputRef.current) {
      addInputRef.current.focus();
    }
  }, [addingParentId]);

  const stats = useMemo(() => computeRoadmapStats(roadmap), [roadmap]);
  const pctDone = stats.total > 0 ? Math.round(((stats.mastered + stats.derived * 0.5) / stats.total) * 100) : 0;

  const suggestions = useMemo(
    () =>
      findUnrecognizedTopicSuggestions(
        sourceIndex,
        selectedPaths,
        excludedPaths,
        roadmap,
        dismissedTitles,
      ),
    [sourceIndex, selectedPaths, excludedPaths, roadmap, dismissedTitles],
  );

  const toggleExpand = (id: string) => {
    const next = new Set(expandedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChangeExpandedTopicIds(Array.from(next));
  };

  const expandAll = () => {
    onChangeExpandedTopicIds(collectExpandableTopicIds(roadmap));
  };

  const collapseAll = () => {
    onChangeExpandedTopicIds([]);
  };

  const commitEdit = async () => {
    if (!editingId) return;
    const trimmed = editDraft.trim();
    const targetId = editingId;
    setEditingId(null);
    setEditDraft('');
    if (!trimmed) return;
    await onUpdateRoadmap(renameTopicInTree(roadmap, targetId, trimmed));
  };

  const commitAdd = async () => {
    const trimmed = addDraft.trim();
    const targetParent = addingParentId;
    setAddingParentId(null);
    setAddDraft('');
    if (!trimmed || !targetParent) return;

    if (targetParent === 'ROOT') {
      await onUpdateRoadmap(addRootTopic(roadmap, trimmed, 'unit'));
    } else {
      onChangeExpandedTopicIds(Array.from(new Set([...expandedTopicIds, targetParent])));
      await onUpdateRoadmap(addChildTopic(roadmap, targetParent, trimmed));
    }
  };

  const handleAddSuggestion = async (sug: TopicSuggestion, intoActive = false) => {
    const hint = sug.page ? `${sug.file}#p${sug.page}` : sug.file;
    if (intoActive && activeTopicId) {
      onChangeExpandedTopicIds(Array.from(new Set([...expandedTopicIds, activeTopicId])));
      await onUpdateRoadmap(addChildTopic(roadmap, activeTopicId, sug.title, hint));
    } else {
      await onUpdateRoadmap(addRootTopic(roadmap, sug.title, sug.suggestedLevel, hint));
    }
  };

  const renderStatusIcon = (status: TopicStatus) => {
    switch (status) {
      case 'mastered':
        return <CheckCircle2 className="h-3.5 w-3.5 text-[#10b981]" />;
      case 'derived':
        return <Sparkles className="h-3.5 w-3.5 text-[#38bdf8]" />;
      case 'in_progress':
        return <Clock className="h-3.5 w-3.5 text-[#f59e0b]" />;
      default:
        return <Circle className="h-3.5 w-3.5 text-[#52525b]" />;
    }
  };

  const renderTopic = (node: StudyTopicNode, depth = 0) => {
    const isActive = node.id === activeTopicId;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const isEditing = editingId === node.id;
    const isAddingChild = addingParentId === node.id;

    return (
      <div key={node.id} className="space-y-1">
        <div
          className={`group flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-[12.5px] leading-snug transition ${
            isActive
              ? 'border border-white/[0.14] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_10px_rgba(0,0,0,0.28)]'
              : node.level === 'unit'
                ? 'border border-white/[0.08] bg-white/[0.025] text-[#f5f5f4] hover:border-white/[0.14] hover:bg-white/[0.05]'
                : 'border border-transparent text-[#d4d4d8] hover:bg-white/[0.04]'
          }`}
          style={{ marginLeft: `${depth * 12}px` }}
        >
          {/* Unit / Parent Collapse Toggle */}
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleExpand(node.id)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[#71717a] hover:bg-[#27272a] hover:text-white"
              title={isExpanded ? 'Collapse subtasks' : 'Expand subtasks'}
            >
              {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          {/* Mastery Cycle Button */}
          <button
            type="button"
            onClick={() => onCycleStatus(node.id)}
            className="shrink-0 rounded p-0.5 hover:bg-[#27272a]"
            title={`Status: ${node.status} (click to cycle • Active marks parent hierarchy • Derived marks full subtree)`}
          >
            {renderStatusIcon(node.status)}
          </button>

          {/* Title or Inline Rename Input */}
          {isEditing ? (
            <input
              ref={editInputRef}
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingId(null);
                  setEditDraft('');
                }
              }}
              onBlur={commitEdit}
              className="min-w-0 flex-1 rounded border border-[#38bdf8] bg-[#08080a] px-1.5 py-0.5 text-xs text-white focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => onSelectTopic(node)}
              className="min-w-0 flex-1 text-left leading-snug"
              title={node.title}
            >
              <span className="block truncate font-medium text-[#f5f5f4]">{node.title}</span>
              <div className="mt-1 flex items-center gap-2">
                <span
                  className={`inline-block rounded border px-1.5 py-0 font-sans text-[9.5px] font-semibold uppercase tracking-wider ${LEVEL_BADGE[node.level]}`}
                >
                  {node.level}
                </span>
                {hasChildren && !isExpanded && (
                  <span className="font-sans text-[10.5px] font-medium tabular-nums text-[#71717a]">
                    {node.children.length} subtopics
                  </span>
                )}
              </div>
            </button>
          )}

          {/* Always-accessible Standard Answer button + Hover CRUD actions */}
          {!isEditing && (
            <div className="flex shrink-0 items-center gap-0.5">
              <div className="hidden items-center gap-0.5 group-hover:inline-flex">
                {node.level !== 'subsubtopic' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChangeExpandedTopicIds(Array.from(new Set([...expandedTopicIds, node.id])));
                      setAddingParentId(node.id);
                      setAddDraft('');
                    }}
                    className="rounded p-1 text-[#71717a] hover:bg-[#27272a] hover:text-[#38bdf8]"
                    title="Add sub-topic"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingId(node.id);
                    setEditDraft(node.title);
                  }}
                  className="rounded p-1 text-[#71717a] hover:bg-[#27272a] hover:text-[#38bdf8]"
                  title="Edit topic title"
                >
                  <Pencil className="h-2.5 w-2.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateRoadmap(removeTopicFromTree(roadmap, node.id));
                  }}
                  className="rounded p-1 text-[#71717a] hover:bg-red-500/15 hover:text-red-400"
                  title="Remove from roadmap"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTopic(node);
                  }}
                  className="rounded bg-[#27272a] p-1 text-[#38bdf8] hover:bg-[#38bdf8] hover:text-[#08080a]"
                  title="Revise this section following the Roadmap"
                >
                  <Play className="h-2.5 w-2.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestStandardAnswer(node);
                }}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-lg border border-[#10b981]/30 bg-[#10b981]/10 px-1.5 text-[10px] font-semibold text-[#34d399] transition hover:border-[#10b981]/60 hover:bg-[#10b981]/20 active:scale-[0.96]"
                title={`Get Standard Textbook & Exam Answer for ${node.level}: "${node.title}"`}
              >
                <BookOpenCheck className="h-3 w-3" />
                <span className="hidden sm:inline">Std</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline Add Child Input */}
        {isAddingChild && (
          <div
            className="flex items-center gap-1 rounded-lg border border-[#38bdf8]/40 bg-[#08080a] px-2 py-1"
            style={{ marginLeft: `${(depth + 1) * 11}px` }}
          >
            <input
              ref={addInputRef}
              value={addDraft}
              onChange={(e) => setAddDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitAdd();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setAddingParentId(null);
                  setAddDraft('');
                }
              }}
              placeholder="New sub-topic name..."
              className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-[#52525b] focus:outline-none"
            />
            <button
              type="button"
              onClick={commitAdd}
              className="rounded bg-[#38bdf8] px-1.5 py-0.5 text-[10px] font-semibold text-[#08080a]"
            >
              Add
            </button>
          </div>
        )}

        {hasChildren && isExpanded && node.children.map((child) => renderTopic(child, depth + 1))}
      </div>
    );
  };

  return (
    <aside
      style={width ? ({ '--panel-w': `${width}px` } as React.CSSProperties) : undefined}
      className="animate-slide-right relative z-10 flex h-full min-h-0 w-full shrink-0 flex-col overflow-hidden border-l border-white/[0.08] bg-[#121317]/92 backdrop-blur-xl md:w-[var(--panel-w,328px)]"
    >
      {/* Header */}
      <div className="border-b border-white/[0.07] px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
              <ListTree className="h-3.5 w-3.5 text-[#6094ff]" />
            </div>
            <h3 className="font-display text-[14px] font-semibold tracking-tight text-white">
              Roadmap
            </h3>
          </div>

          <div className="flex items-center gap-1.5">
            {roadmap.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={expandAll}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                  title="Expand all units & subtasks"
                >
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={collapseAll}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                  title="Collapse all to Unit view"
                >
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setAddingParentId('ROOT');
                setAddDraft('');
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#9ca3af] transition hover:border-[#4f7cff]/50 hover:bg-white/[0.08] hover:text-white"
              title="Add custom Unit or Topic"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onRequestBreakdown}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-gradient-to-b from-white/[0.09] to-white/[0.03] px-2.5 text-[11.5px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition hover:border-[#4f7cff]/50 hover:text-[#93b7ff]"
              title="Ask mentor to break selected sources into sub-sub-topics"
            >
              <GitBranch className="h-3 w-3 text-[#6094ff]" />
              <span>AI</span>
            </button>
          </div>
        </div>

        {/* Scope Switcher: This Chat vs Global Master Roadmap */}
        <div className="mt-3 flex items-center justify-between gap-2">
          {isGlobalThread ? (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 font-sans text-[11.5px] font-medium text-[#7aa8ff]">
              <Globe className="h-3.5 w-3.5 text-[#6094ff]" />
              <span>Master Global Roadmap</span>
            </span>
          ) : (
            <>
              <div className="flex flex-1 rounded-xl border border-white/[0.07] bg-[#0c0d11] p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => onChangeRoadmapScope('thread')}
                  className={`flex-1 rounded-lg px-2.5 py-1 font-medium transition ${
                    roadmapScope === 'thread'
                      ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'border border-transparent text-[#9ca3af] hover:text-white'
                  }`}
                >
                  This Chat
                </button>
                <button
                  type="button"
                  onClick={() => onChangeRoadmapScope('global')}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                    roadmapScope === 'global'
                      ? 'border border-white/[0.1] bg-gradient-to-b from-white/[0.09] to-white/[0.03] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'border border-transparent text-[#9ca3af] hover:text-white'
                  }`}
                >
                  <Globe className="h-3 w-3" />
                  <span>Global</span>
                </button>
              </div>
              {roadmapScope === 'thread' && hasGlobalRoadmap && (
                <button
                  type="button"
                  onClick={onSyncFromGlobal}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 text-[11px] font-medium text-[#9ca3af] transition hover:border-white/20 hover:text-white"
                  title="Copy/derive topics from Global Roadmap into this chat"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Sync</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Mastery Progress Bar */}
        {stats.total > 0 && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between font-sans text-[11.5px] font-medium tabular-nums text-[#9ca3af]">
              <span>
                <strong className="font-semibold text-[#34d399]">{stats.mastered}</strong> / {stats.total} mastered
              </span>
              <span className="font-semibold text-[#7aa8ff]">{pctDone}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#4f7cff] to-[#34d399] shadow-[0_0_10px_rgba(79,124,255,0.4)] transition-[width] duration-500 ease-out"
                style={{ width: `${pctDone}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Roadmap Tree */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {addingParentId === 'ROOT' && (
          <div className="mb-2 flex items-center gap-1 rounded-lg border border-[#38bdf8]/50 bg-[#08080a] px-2 py-1.5">
            <input
              ref={addInputRef}
              value={addDraft}
              onChange={(e) => setAddDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitAdd();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setAddingParentId(null);
                  setAddDraft('');
                }
              }}
              placeholder="New Unit or Topic title..."
              className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-[#52525b] focus:outline-none"
            />
            <button
              type="button"
              onClick={commitAdd}
              className="rounded bg-[#38bdf8] px-2 py-0.5 text-[10px] font-semibold text-[#08080a]"
            >
              Add
            </button>
          </div>
        )}

        {roadmap.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#27272a] bg-[#08080a] p-4 text-center">
            <p className="text-xs leading-relaxed text-[#a1a1aa]">
              Click <strong className="text-[#38bdf8]">AI</strong> to auto-breakdown selected notes, press{' '}
              <strong className="text-[#f5f5f4]">+</strong> to add units manually, or add suggestions below.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">{roadmap.map((n) => renderTopic(n, 0))}</div>
        )}

        {/* Unrecognized Topics Suggested from Active Sources */}
        {suggestions.length > 0 && (
          <div className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02]">
            <button
              type="button"
              onClick={() => setShowSuggestions((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-[#e4e4e7] transition hover:text-white"
            >
              <span className="inline-flex items-center gap-2">
                <Lightbulb className="h-3.5 w-3.5 text-[#f59e0b]" />
                <span>Unrecognized Topics ({suggestions.length})</span>
              </span>
              {showSuggestions ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#71717a]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#71717a]" />
              )}
            </button>

            {showSuggestions && (
              <div className="max-h-60 space-y-2 overflow-y-auto border-t border-white/[0.07] p-2.5">
                {suggestions.map((sug) => (
                  <div
                    key={sug.id}
                    className="group rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5 transition hover:border-white/[0.14] hover:bg-white/[0.04]"
                  >
                    <p className="line-clamp-2 text-xs font-medium leading-snug text-[#e4e4e7]">{sug.title}</p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="truncate font-sans text-[10.5px] tabular-nums text-[#71717a]" title={sug.file}>
                        {sug.file.split('/').pop()}
                        {sug.page ? ` • p.${sug.page}` : ''}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleAddSuggestion(sug, false)}
                          className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10.5px] font-medium text-[#7aa8ff] transition hover:border-[#4f7cff]/40 hover:bg-[#4f7cff]/15 hover:text-white"
                          title="Add to roadmap"
                        >
                          <Plus className="h-2.5 w-2.5" />
                          <span>Add</span>
                        </button>
                        {activeTopicId && (
                          <button
                            type="button"
                            onClick={() => handleAddSuggestion(sug, true)}
                            className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10.5px] font-medium text-[#9ca3af] transition hover:border-white/20 hover:text-white"
                            title="Add inside currently active topic"
                          >
                            +Sub
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onChangeDismissedTitles([...dismissedTitles, sug.title])}
                          className="rounded p-0.5 text-[#52525b] hover:text-[#a1a1aa]"
                          title="Dismiss suggestion"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Legend Footer */}
      <div className="border-t border-white/[0.07] px-4 py-2.5 text-[11px] font-medium text-[#71717a]">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1"><Circle className="h-2.5 w-2.5" /> Todo</span>
          <span className="inline-flex items-center gap-1"><Clock className="h-2.5 w-2.5 text-[#f59e0b]" /> Active</span>
          <span className="inline-flex items-center gap-1"><Sparkles className="h-2.5 w-2.5 text-[#38bdf8]" /> Derived</span>
          <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-2.5 w-2.5 text-[#10b981]" /> Mastered</span>
        </div>
      </div>
    </aside>
  );
};
