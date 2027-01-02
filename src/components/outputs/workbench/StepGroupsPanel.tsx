import React, { useMemo, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  GripVertical,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ConfigTemplate,
  OutputSubscription,
  ProxyGroupEntry,
} from '../../../types';

export interface PoolGroupItem {
  key: string;
  tpl: ConfigTemplate | null;
  group: ProxyGroupEntry;
  ruleCount: number;
  isCustom?: boolean;
}

function SortableSelectedGroupItem({
  group,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onEdit,
  onRemove,
}: {
  group: ProxyGroupEntry;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: group.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-surface border border-line hover:border-lineStrong group"
    >
      <span
        {...attributes}
        {...listeners}
        className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-subtle hover:text-ink shrink-0 touch-none"
      >
        <GripVertical className="w-4 h-4" />
      </span>
      <button
        type="button"
        onClick={onEdit}
        className="flex-1 min-w-0 text-left text-[14px] font-medium text-ink hover:text-accent truncate"
      >
        {group.name}
      </button>
      <span className="px-2 py-0.5 rounded-md bg-soft text-[11.5px] font-mono text-muted shrink-0">
        {group.type}
      </span>
      <div className="flex md:hidden items-center gap-0.5 shrink-0">
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={onMoveUp}
          title="上移"
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle active:bg-soft disabled:opacity-30"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canMoveDown}
          onClick={onMoveDown}
          title="下移"
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle active:bg-soft disabled:opacity-30"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>
      <button
        type="button"
        onClick={onEdit}
        title="编辑"
        className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-accent hover:bg-accentSoft shrink-0"
      >
        <Edit3 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onRemove}
        title="移除"
        className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export interface StepGroupsPanelProps {
  templates: ConfigTemplate[];
  outputs: OutputSubscription[];
  poolGroups: PoolGroupItem[];
  customGroupCount: number;
  selectedGroups: ProxyGroupEntry[];
  selectedGroupNames: Set<string>;
  groupSourceByName: Record<string, string>;
  groupSourceFilter: string;
  groupSearch: string;
  customRuleCount: number;
  mobilePane: 'pool' | 'selected';
  onChangeMobilePane: (pane: 'pool' | 'selected') => void;
  onChangeSourceFilter: (id: string) => void;
  onChangeSearch: (q: string) => void;
  onSelectAllFromFilter: () => void;
  onOpenCustomRules: () => void;
  onAddGroup: () => void;
  onEditGroup: (g: ProxyGroupEntry) => void;
  onTogglePoolGroup: (tpl: ConfigTemplate | null, group: ProxyGroupEntry) => void;
  onRemoveGroup: (g: ProxyGroupEntry) => void;
  onDeleteTemplate?: (templateId: string) => Promise<void>;
  onClearSelected: () => void;
  onReorderSelected: (next: ProxyGroupEntry[]) => void;
}

export const StepGroupsPanel: React.FC<StepGroupsPanelProps> = ({
  templates,
  outputs,
  poolGroups,
  customGroupCount,
  selectedGroups,
  selectedGroupNames,
  groupSourceByName,
  groupSourceFilter,
  groupSearch,
  customRuleCount,
  mobilePane,
  onChangeMobilePane,
  onChangeSourceFilter,
  onChangeSearch,
  onSelectAllFromFilter,
  onOpenCustomRules,
  onAddGroup,
  onEditGroup,
  onTogglePoolGroup,
  onRemoveGroup,
  onDeleteTemplate,
  onClearSelected,
  onReorderSelected,
}) => {
  const [confirmDeleteTplId, setConfirmDeleteTplId] = useState<string | null>(
    null,
  );
  const [confirmClearSelected, setConfirmClearSelected] = useState(false);
  const [deletingTplId, setDeletingTplId] = useState<string | null>(null);
  const selectedByName = useMemo(() => {
    const map = new Map<string, ProxyGroupEntry>();
    for (const g of selectedGroups) map.set(g.name, g);
    return map;
  }, [selectedGroups]);

  const templateLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of templates) {
      const owners = outputs.filter((o) => o.templateId === t.id);
      const tName = t.name.trim() || '模板';
      if (owners.length === 0) {
        map.set(t.id, `${tName} · 未绑定`);
      } else if (owners.length === 1) {
        const ownerName = owners[0].name.trim();
        map.set(
          t.id,
          ownerName === tName ? ownerName : `${tName}（${ownerName}）`,
        );
      } else {
        const joined = owners.map((o) => o.name.trim()).join(' / ');
        map.set(t.id, `${tName}（${joined}）`);
      }
    }
    return map;
  }, [templates, outputs]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = selectedGroups.findIndex((g) => g.id === active.id);
    const newIdx = selectedGroups.findIndex((g) => g.id === over.id);
    if (oldIdx >= 0 && newIdx >= 0) {
      onReorderSelected(arrayMove(selectedGroups, oldIdx, newIdx));
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden bg-transparent">
      {/* Mobile Pool / Selected Switch */}
      <div className="md:hidden shrink-0 px-3 pt-3">
        <div className="grid grid-cols-2 p-1 rounded-xl bg-soft border border-line gap-1">
          <button
            type="button"
            onClick={() => onChangeMobilePane('pool')}
            className={`h-9 rounded-lg text-[13.5px] font-medium transition-colors ${
              mobilePane === 'pool'
                ? 'bg-surface shadow-sm border border-line text-accentInk font-semibold'
                : 'text-muted'
            }`}
          >
            策略组池 ({poolGroups.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeMobilePane('selected')}
            className={`h-9 rounded-lg text-[13.5px] font-medium transition-colors ${
              mobilePane === 'selected'
                ? 'bg-surface shadow-sm border border-line text-accentInk font-semibold'
                : 'text-muted'
            }`}
          >
            已选策略组 ({selectedGroups.length})
          </button>
        </div>
      </div>

      {/* Left: Strategy Group Pool */}
      <div
        className={`flex-1 min-w-0 min-h-0 flex-col overflow-hidden p-3.5 md:p-5 gap-3.5 ${
          mobilePane === 'pool' ? 'flex' : 'hidden md:flex'
        }`}
      >
        <div className="cb-card px-4 py-3.5 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-[320px]">
              <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={groupSearch}
                onChange={(e) => onChangeSearch(e.target.value)}
                placeholder="搜索策略组"
                className="cb-input w-full h-10 pl-9 pr-8 text-[14px]"
              />
              {groupSearch && (
                <button
                  type="button"
                  onClick={() => onChangeSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle hover:text-ink"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={onSelectAllFromFilter}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-4 h-4 text-accent" />
                <span>全选当前</span>
              </button>
              <button
                type="button"
                onClick={onOpenCustomRules}
                className={`h-9 px-3.5 text-[13.5px] font-medium inline-flex items-center gap-1.5 rounded-xl border transition-colors ${
                  customRuleCount > 0
                    ? 'cb-badge-jade hover:bg-accentSoft'
                    : 'cb-btn-secondary'
                }`}
              >
                <Plus className="w-4 h-4 text-accent" />
                <span>
                  自定义规则{customRuleCount > 0 ? ` (${customRuleCount})` : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={onAddGroup}
                className="h-9 px-3.5 cb-btn-primary text-[13.5px] font-medium inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>新建组</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 md:flex-wrap md:overflow-visible md:pb-0">
            <button
              type="button"
              onClick={() => onChangeSourceFilter('ALL')}
              className={`h-8 px-3 rounded-lg border text-[13px] font-medium transition-colors shrink-0 ${
                groupSourceFilter === 'ALL'
                  ? 'cb-badge-jade font-semibold'
                  : 'bg-panel border-line text-muted hover:text-ink'
              }`}
            >
              全部来源
            </button>
            {customGroupCount > 0 && (
              <button
                type="button"
                onClick={() => onChangeSourceFilter('__CUSTOM__')}
                className={`h-8 px-3 rounded-lg border text-[13px] font-medium transition-colors shrink-0 inline-flex items-center gap-1 ${
                  groupSourceFilter === '__CUSTOM__'
                    ? 'cb-badge-jade font-semibold'
                    : 'bg-panel border-line text-muted hover:text-ink'
                }`}
              >
                <span>自定义</span>
                <span className="font-mono text-[12px] opacity-75">
                  ({customGroupCount})
                </span>
              </button>
            )}
            {templates.map((t) => {
              const label = templateLabelById.get(t.id) ?? t.name;
              const isSelected = groupSourceFilter === t.id;
              const isConfirming = confirmDeleteTplId === t.id;
              const isDeleting = deletingTplId === t.id;
              return (
                <div
                  key={t.id}
                  className={`h-8 rounded-lg border text-[13px] font-medium transition-colors shrink-0 inline-flex items-center overflow-hidden ${
                    isSelected
                      ? 'cb-badge-jade font-semibold'
                      : 'bg-panel border-line text-muted hover:text-ink'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteTplId(null);
                      onChangeSourceFilter(t.id);
                    }}
                    className="h-full pl-3 pr-2 inline-flex items-center gap-1"
                  >
                    <span className="max-w-[200px] truncate">{label}</span>
                    <span className="font-mono text-[12px] opacity-75">
                      ({t.proxyGroups.length})
                    </span>
                  </button>
                  {onDeleteTemplate &&
                    (isConfirming ? (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setDeletingTplId(t.id);
                          try {
                            await onDeleteTemplate(t.id);
                          } finally {
                            setDeletingTplId(null);
                            setConfirmDeleteTplId(null);
                          }
                        }}
                        className="h-full px-2 bg-rose-600 text-white text-[12px] font-semibold hover:bg-rose-700"
                      >
                        {isDeleting ? '...' : '删'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        title="删除来源模板"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteTplId(t.id);
                        }}
                        className="h-full px-1.5 text-subtle hover:text-danger transition-colors inline-flex items-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2.5 content-start pr-0.5">
          {poolGroups.length === 0 ? (
            <div className="md:col-span-2 py-12 text-center text-[13.5px] text-subtle">
              暂无策略组
            </div>
          ) : (
            poolGroups.map(({ key, tpl, group, ruleCount, isCustom }) => {
              const activeSelected = selectedByName.get(group.name);
              const nameSelected = selectedGroupNames.has(group.name);
              const activeSourceId = groupSourceByName[group.name];
              const picked = isCustom
                ? nameSelected
                : nameSelected && activeSourceId === tpl?.id;
              const otherSourceSelected =
                !isCustom && nameSelected && activeSourceId !== tpl?.id;
              const sourceLabel = isCustom
                ? '自定义'
                : (tpl ? templateLabelById.get(tpl.id) ?? tpl.name : '模板');
              const displayType =
                picked && activeSelected ? activeSelected.type : group.type;
              return (
                <div
                  key={key}
                  onClick={() => onTogglePoolGroup(tpl, group)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onTogglePoolGroup(tpl, group);
                    }
                  }}
                  className={`px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                    picked
                      ? 'bg-accentSoft border-accent'
                      : otherSourceSelected
                        ? 'bg-surface/70 border-line text-muted hover:border-lineStrong'
                        : 'bg-surface border-line hover:border-lineStrong'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[14.5px] font-semibold text-ink truncate">
                        {group.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-soft text-[11.5px] font-mono text-muted shrink-0">
                        {displayType}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-[12.5px] text-subtle">
                      <span className="truncate">{sourceLabel}</span>
                      {ruleCount > 0 && (
                        <span className="shrink-0">· {ruleCount} 条规则</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {picked && activeSelected && (
                      <button
                        type="button"
                        title="编辑策略组"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditGroup(activeSelected);
                        }}
                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-muted hover:text-accent hover:bg-surface/80 transition-colors"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    )}
                    <span
                      className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${
                        picked
                          ? 'bg-accent border-accent text-onAccent'
                          : 'bg-surface border-lineStrong'
                      }`}
                    >
                      {picked && <Check className="w-4 h-4 stroke-[2.5]" />}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Selected Groups */}
      <aside
        className={`w-full md:w-[360px] flex-1 md:flex-initial min-h-0 shrink-0 bg-surface md:border-l border-line flex-col overflow-hidden mt-3 md:mt-0 ${
          mobilePane === 'selected' ? 'flex' : 'hidden md:flex'
        }`}
      >
        <div className="px-4 py-3.5 border-y md:border-t-0 border-line flex items-center justify-between">
          <span className="text-[14.5px] font-semibold text-ink">
            已选策略组 ({selectedGroups.length})
          </span>
          {selectedGroups.length > 0 && (
            confirmClearSelected ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClearSelected(false);
                    onClearSelected();
                  }}
                  className="h-7 px-2.5 rounded-lg bg-rose-600 text-white text-[12px] font-semibold"
                >
                  确认清空
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearSelected(false)}
                  className="h-7 px-2 rounded-lg text-[12px] text-muted hover:bg-soft"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearSelected(true)}
                className="text-[13px] font-medium text-subtle hover:text-danger"
              >
                清空
              </button>
            )
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2 bg-panel">
          {selectedGroups.length === 0 ? (
            <div className="py-12 text-center text-[14px] text-subtle">
              尚未选择策略组
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={selectedGroups.map((g) => g.id)}
                strategy={verticalListSortingStrategy}
              >
                {selectedGroups.map((g, idx) => (
                  <SortableSelectedGroupItem
                    key={g.id}
                    group={g}
                    canMoveUp={idx > 0}
                    canMoveDown={idx < selectedGroups.length - 1}
                    onMoveUp={() => {
                      if (idx > 0) {
                        onReorderSelected(arrayMove(selectedGroups, idx, idx - 1));
                      }
                    }}
                    onMoveDown={() => {
                      if (idx < selectedGroups.length - 1) {
                        onReorderSelected(arrayMove(selectedGroups, idx, idx + 1));
                      }
                    }}
                    onEdit={() => onEditGroup(g)}
                    onRemove={() => onRemoveGroup(g)}
                  />
                ))}
              </SortableContext>
            </DndContext>
          )}
        </div>
      </aside>
    </div>
  );
};
