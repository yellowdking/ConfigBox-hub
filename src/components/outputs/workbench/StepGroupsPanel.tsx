import React from 'react';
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
import type { ConfigTemplate, ProxyGroupEntry } from '../../../types';

export interface PoolGroupItem {
  key: string;
  tpl: ConfigTemplate;
  group: ProxyGroupEntry;
  ruleCount: number;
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
      className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#F3F6F6] border border-[#C4D2D0] hover:border-[#A6B9B6] group"
    >
      <span
        {...attributes}
        {...listeners}
        className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-[#6F8588] hover:text-[#1B2C2E] shrink-0 touch-none"
      >
        <GripVertical className="w-4 h-4" />
      </span>
      <button
        type="button"
        onClick={onEdit}
        className="flex-1 min-w-0 text-left text-[14px] font-medium text-[#1B2C2E] hover:text-[#0F766E] truncate"
      >
        {group.name}
      </button>
      <span className="px-2 py-0.5 rounded-md bg-[#DCE5E4] text-[11.5px] font-mono text-[#4C6366] shrink-0">
        {group.type}
      </span>
      <div className="flex md:hidden items-center gap-0.5 shrink-0">
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={onMoveUp}
          title="上移"
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#6F8588] active:bg-[#DCE5E4] disabled:opacity-30"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canMoveDown}
          onClick={onMoveDown}
          title="下移"
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#6F8588] active:bg-[#DCE5E4] disabled:opacity-30"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>
      <button
        type="button"
        onClick={onEdit}
        title="编辑"
        className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#0F766E] hover:bg-[#D4E8E5] shrink-0"
      >
        <Edit3 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onRemove}
        title="移除"
        className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0] shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export interface StepGroupsPanelProps {
  templates: ConfigTemplate[];
  poolGroups: PoolGroupItem[];
  selectedGroups: ProxyGroupEntry[];
  selectedGroupNames: Set<string>;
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
  onTogglePoolGroup: (tpl: ConfigTemplate, group: ProxyGroupEntry) => void;
  onRemoveGroup: (g: ProxyGroupEntry) => void;
  onClearSelected: () => void;
  onReorderSelected: (next: ProxyGroupEntry[]) => void;
}

export const StepGroupsPanel: React.FC<StepGroupsPanelProps> = ({
  templates,
  poolGroups,
  selectedGroups,
  selectedGroupNames,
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
  onClearSelected,
  onReorderSelected,
}) => {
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
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden bg-[#E3EAE9]">
      {/* Mobile Pool / Selected Switch */}
      <div className="md:hidden shrink-0 px-3 pt-3">
        <div className="grid grid-cols-2 p-1 rounded-xl bg-[#DCE5E4] border border-[#C4D2D0] gap-1">
          <button
            type="button"
            onClick={() => onChangeMobilePane('pool')}
            className={`h-9 rounded-lg text-[13.5px] font-medium transition-colors ${
              mobilePane === 'pool'
                ? 'bg-[#F3F6F6] shadow-sm border border-[#C4D2D0] text-[#0B5A54] font-semibold'
                : 'text-[#4C6366]'
            }`}
          >
            策略组池 ({poolGroups.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeMobilePane('selected')}
            className={`h-9 rounded-lg text-[13.5px] font-medium transition-colors ${
              mobilePane === 'selected'
                ? 'bg-[#F3F6F6] shadow-sm border border-[#C4D2D0] text-[#0B5A54] font-semibold'
                : 'text-[#4C6366]'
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
              <Search className="w-4 h-4 text-[#6F8588] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={groupSearch}
                onChange={(e) => onChangeSearch(e.target.value)}
                placeholder="搜索策略组"
                className="cb-input w-full h-10 pl-9 pr-3 text-[14px]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={onSelectAllFromFilter}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-4 h-4 text-[#0F766E]" />
                <span>全选当前</span>
              </button>
              <button
                type="button"
                onClick={onOpenCustomRules}
                className={`h-9 px-3.5 text-[13.5px] font-medium inline-flex items-center gap-1.5 rounded-xl border transition-colors ${
                  customRuleCount > 0
                    ? 'cb-badge-jade hover:bg-[#C6E0DC]'
                    : 'cb-btn-secondary'
                }`}
              >
                <Plus className="w-4 h-4 text-[#0F766E]" />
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
                  : 'bg-[#E8EEED] border-[#C4D2D0] text-[#4C6366] hover:text-[#1B2C2E]'
              }`}
            >
              全部来源
            </button>
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeSourceFilter(t.id)}
                className={`h-8 px-3 rounded-lg border text-[13px] font-medium transition-colors shrink-0 ${
                  groupSourceFilter === t.id
                    ? 'cb-badge-jade font-semibold'
                    : 'bg-[#E8EEED] border-[#C4D2D0] text-[#4C6366] hover:text-[#1B2C2E]'
                }`}
              >
                {t.name} ({t.proxyGroups.length})
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain grid grid-cols-1 md:grid-cols-2 gap-2.5 content-start pr-0.5">
          {poolGroups.map(({ key, tpl, group, ruleCount }) => {
            const picked = selectedGroupNames.has(group.name);
            return (
              <button
                key={key}
                type="button"
                onClick={() => onTogglePoolGroup(tpl, group)}
                className={`px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                  picked
                    ? 'bg-[#D4E8E5]/75 border-[#0F766E]'
                    : 'bg-[#F3F6F6] border-[#C4D2D0] hover:border-[#A6B9B6]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[14.5px] font-semibold text-[#1B2C2E] truncate">
                      {group.name}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-[#DCE5E4] text-[11.5px] font-mono text-[#4C6366] shrink-0">
                      {group.type}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-[12.5px] text-[#6F8588]">
                    <span className="truncate">{tpl.name}</span>
                    {ruleCount > 0 && (
                      <span className="shrink-0">· {ruleCount} 条规则</span>
                    )}
                  </div>
                </div>
                <span
                  className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${
                    picked
                      ? 'bg-[#0F766E] border-[#0F766E] text-white'
                      : 'bg-[#F3F6F6] border-[#A6B9B6]'
                  }`}
                >
                  {picked && <Check className="w-4 h-4 stroke-[2.5]" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Selected Groups */}
      <aside
        className={`w-full md:w-[360px] flex-1 md:flex-initial min-h-0 shrink-0 bg-[#F3F6F6] md:border-l border-[#C4D2D0] flex-col overflow-hidden mt-3 md:mt-0 ${
          mobilePane === 'selected' ? 'flex' : 'hidden md:flex'
        }`}
      >
        <div className="px-4 py-3.5 border-y md:border-t-0 border-[#C4D2D0] flex items-center justify-between">
          <span className="text-[14.5px] font-semibold text-[#1B2C2E]">
            已选策略组 ({selectedGroups.length})
          </span>
          {selectedGroups.length > 0 && (
            <button
              type="button"
              onClick={onClearSelected}
              className="text-[13px] font-medium text-[#6F8588] hover:text-[#AA303B]"
            >
              清空
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-3.5 space-y-2 bg-[#E8EEED]">
          {selectedGroups.length === 0 ? (
            <div className="py-12 text-center text-[14px] text-[#6F8588]">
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
