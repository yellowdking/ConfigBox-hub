import React, { useMemo } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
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
  Trash2,
  X,
} from 'lucide-react';
import type { ProxyGroupEntry, ProxyNode } from '../../../types';

export const BUILTIN_POLICIES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
]);

export function dedupeProxies(list: string[], selfName?: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = raw.trim();
    if (!clean || (selfName && clean === selfName) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export interface DraggablePoolNodeProps {
  node: ProxyNode;
  usageCount: number;
  hasGroups: boolean;
  inTargetGroup: boolean;
  onToggleTarget: (proxyName: string) => void;
}

export const DraggablePoolNode: React.FC<DraggablePoolNodeProps> = ({
  node,
  usageCount,
  hasGroups,
  inTargetGroup,
  onToggleTarget,
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `avail::${node.id}`,
    data: { kind: 'avail', node },
  });

  return (
    <div
      ref={setNodeRef}
      className={`group relative rounded-xl border px-3 py-2.5 transition-colors flex items-center gap-2 ${
        isDragging
          ? 'opacity-45 border-[#0F766E] bg-[#F3F6F6]'
          : inTargetGroup
            ? 'border-[#0F766E] bg-[#D4E8E5]/60'
            : 'border-[#C4D2D0] bg-[#F3F6F6] hover:border-[#A6B9B6]'
      }`}
    >
      <span
        {...attributes}
        {...listeners}
        className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-[#6F8588] hover:text-[#1B2C2E] shrink-0 touch-none"
        title="拖拽到右侧策略组"
      >
        <GripVertical className="w-4 h-4" />
      </span>

      <button
        type="button"
        disabled={!hasGroups}
        onClick={() => onToggleTarget(node.name)}
        className="flex-1 min-w-0 flex items-center gap-2.5 text-left disabled:opacity-50"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-medium text-[#1B2C2E] truncate">
            {node.name}
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="px-1.5 py-[1px] rounded bg-[#DCE5E4] text-[11px] font-mono font-medium text-[#4C6366] uppercase">
              {node.type}
            </span>
            {node.tags[0] && (
              <span className="px-1.5 py-[1px] rounded bg-[#D4E8E5] text-[11px] font-medium text-[#0B5A54] truncate max-w-[115px]">
                {node.tags[0]}
              </span>
            )}
            {usageCount > 0 && (
              <span className="ml-auto text-[11.5px] font-mono font-semibold text-[#0F766E]">
                ×{usageCount}
              </span>
            )}
          </div>
        </div>

        <span
          className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center shrink-0 transition-colors ${
            inTargetGroup
              ? 'bg-[#0F766E] border-[#0F766E] text-white'
              : 'bg-[#E8EEED] border-[#C4D2D0] text-[#4C6366] group-hover:border-[#0F766E] group-hover:text-[#0F766E]'
          }`}
        >
          {inTargetGroup ? (
            <Check className="w-4 h-4 stroke-[2.5]" />
          ) : (
            <Plus className="w-4 h-4" />
          )}
        </span>
      </button>
    </div>
  );
};

export function DraggableRefChip({
  name,
  isGroup,
  activeInTarget,
  disabled,
  onToggle,
}: {
  name: string;
  isGroup: boolean;
  activeInTarget: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `avail-ref::${encodeURIComponent(name)}`,
    data: { kind: 'avail-ref', name },
  });

  return (
    <button
      ref={setNodeRef}
      type="button"
      disabled={disabled}
      onClick={onToggle}
      {...attributes}
      {...listeners}
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[12.5px] font-medium select-none transition-colors touch-none disabled:opacity-40 ${
        isDragging ? 'opacity-45' : ''
      } ${
        activeInTarget
          ? 'bg-[#0F766E] border-[#0F766E] text-white'
          : isGroup
            ? 'cb-badge-jade hover:border-[#0F766E]'
            : 'cb-badge-ice hover:border-[#8BB9D6]'
      }`}
    >
      {activeInTarget ? (
        <Check className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <Plus className="w-3.5 h-3.5 shrink-0 opacity-75" />
      )}
      <span className="truncate max-w-[140px]">{name}</span>
    </button>
  );
}

interface SortableProxyItemProps {
  groupId: string;
  proxyName: string;
  kindLabel: string;
  kindClass: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

const SortableProxyItem: React.FC<SortableProxyItemProps> = ({
  groupId,
  proxyName,
  kindLabel,
  kindClass,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onRemove,
}) => {
  const itemId = `item::${groupId}::${encodeURIComponent(proxyName)}`;
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: itemId,
    data: { kind: 'item', groupId, proxyName },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-[#E8EEED] border border-[#C4D2D0] hover:border-[#A6B9B6] group"
    >
      <span
        {...attributes}
        {...listeners}
        className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-[#6F8588] hover:text-[#1B2C2E] shrink-0 touch-none"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </span>
      <span className={`px-1.5 py-[1px] rounded text-[11px] font-mono shrink-0 ${kindClass}`}>
        {kindLabel}
      </span>
      <span className="text-[13.5px] font-medium text-[#1B2C2E] truncate flex-1 min-w-0">
        {proxyName}
      </span>
      <div className="flex md:hidden items-center shrink-0">
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={onMoveUp}
          title="上移"
          className="h-7 w-7 rounded inline-flex items-center justify-center text-[#6F8588] active:bg-[#DCE5E4] disabled:opacity-30"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canMoveDown}
          onClick={onMoveDown}
          title="下移"
          className="h-7 w-7 rounded inline-flex items-center justify-center text-[#6F8588] active:bg-[#DCE5E4] disabled:opacity-30"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>
      <button
        type="button"
        onClick={onRemove}
        title="移出策略组"
        className="h-7 w-7 rounded-md inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0] md:opacity-75 md:group-hover:opacity-100 shrink-0 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export interface SortableGroupColumnProps {
  group: ProxyGroupEntry;
  isActiveTarget: boolean;
  otherGroupNames: string[];
  nodeTypeByName: Map<string, string>;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSelectTarget: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onMobilePickNodes: (groupId: string) => void;
  onMoveProxy: (groupId: string, proxyName: string, delta: -1 | 1) => void;
  onRemoveProxy: (groupId: string, proxyName: string) => void;
  onToggleEnabled: (groupId: string) => void;
  onClearGroup: (groupId: string) => void;
  onEditGroup: (group: ProxyGroupEntry) => void;
  onDeleteGroup: (group: ProxyGroupEntry) => void;
}

export const SortableGroupColumn: React.FC<SortableGroupColumnProps> = ({
  group,
  isActiveTarget,
  otherGroupNames,
  nodeTypeByName,
  canMoveUp,
  canMoveDown,
  onSelectTarget,
  onMoveUp,
  onMoveDown,
  onMobilePickNodes,
  onMoveProxy,
  onRemoveProxy,
  onToggleEnabled,
  onClearGroup,
  onEditGroup,
  onDeleteGroup,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `col::${group.id}`,
    data: { kind: 'col', groupId: group.id },
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `group-drop::${group.id}`,
    data: { kind: 'group-drop', groupId: group.id },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : group.enabled ? 1 : 0.62,
  };

  const otherSet = useMemo(() => new Set(otherGroupNames), [otherGroupNames]);
  const itemIds = useMemo(
    () => group.proxies.map((p) => `item::${group.id}::${encodeURIComponent(p)}`),
    [group.id, group.proxies],
  );

  return (
    <div
      ref={setSortableRef}
      style={style}
      onClick={onSelectTarget}
      className={`cb-card flex flex-col overflow-hidden transition-all cursor-pointer ${
        isOver
          ? 'border-[#0F766E] ring-2 ring-[#0F766E]/30'
          : isActiveTarget
            ? 'border-[#0F766E] ring-2 ring-[#0F766E]/25'
            : ''
      }`}
    >
      <div
        className={`px-3.5 py-3 border-b border-[#C4D2D0] flex flex-wrap items-center justify-between gap-2 transition-colors ${
          isActiveTarget ? 'bg-[#D4E8E5]/70' : 'bg-[#E8EEED]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            {...attributes}
            {...listeners}
            onClick={(e) => e.stopPropagation()}
            className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-[#6F8588] hover:text-[#1B2C2E] shrink-0 touch-none"
            title="拖拽调整策略组顺序"
          >
            <GripVertical className="w-4 h-4" />
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditGroup(group);
            }}
            className="text-[15px] font-semibold text-[#1B2C2E] hover:text-[#0F766E] truncate text-left"
          >
            {group.name}
          </button>
          <span className="px-2 py-0.5 rounded-md bg-[#DCE5E4] text-[11px] font-mono text-[#4C6366] shrink-0">
            {group.type}
          </span>
          <span className="text-[12.5px] font-mono text-[#6F8588] tabular-nums shrink-0">
            {group.proxies.length}
          </span>
        </div>

        <div
          className="flex items-center gap-1 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onMobilePickNodes(group.id)}
            className="md:hidden h-8 px-2.5 rounded-lg cb-badge-jade text-[12px] font-semibold inline-flex items-center gap-0.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>配节点</span>
          </button>
          <div className="flex md:hidden items-center">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={onMoveUp}
              title="上移"
              className="h-8 w-7 rounded inline-flex items-center justify-center text-[#4C6366] active:bg-[#DCE5E4] disabled:opacity-30"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={onMoveDown}
              title="下移"
              className="h-8 w-7 rounded inline-flex items-center justify-center text-[#4C6366] active:bg-[#DCE5E4] disabled:opacity-30"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => onToggleEnabled(group.id)}
            className={`h-8 md:h-7 px-2.5 rounded-lg text-[12px] font-medium border transition-colors ${
              group.enabled
                ? 'cb-badge-emerald'
                : 'bg-[#F3F6F6] border-[#C4D2D0] text-[#6F8588]'
            }`}
          >
            {group.enabled ? '启用' : '停用'}
          </button>
          <button
            type="button"
            onClick={() => onEditGroup(group)}
            title="编辑策略组"
            className="h-8 w-8 md:h-7 md:w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#DCE5E4]"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          {group.proxies.length > 0 && (
            <button
              type="button"
              onClick={() => onClearGroup(group.id)}
              className="h-8 md:h-7 px-2 rounded-lg text-[12px] text-[#4C6366] hover:text-[#8F4C07] hover:bg-[#F2E7D3]"
            >
              清空
            </button>
          )}
          <button
            type="button"
            onClick={() => onDeleteGroup(group)}
            title="移除策略组"
            className="h-8 w-8 md:h-7 md:w-7 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0]"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {group.dialerProxyGroup && (
        <div className="px-3.5 py-1.5 bg-[#D4E8E5]/55 border-b border-[#C4D2D0] text-[12.5px] text-[#0B5A54] flex items-center gap-1.5">
          <span className="font-medium">前置:</span>
          <span className="font-mono truncate">{group.dialerProxyGroup}</span>
        </div>
      )}

      <div
        ref={setDropRef}
        onClick={(e) => e.stopPropagation()}
        className="p-2.5 max-h-[440px] min-h-[96px] overflow-y-auto overscroll-y-contain space-y-1.5 bg-[#F3F6F6] cursor-default"
      >
        <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
          {group.proxies.length === 0 ? (
            <button
              type="button"
              onClick={() => onMobilePickNodes(group.id)}
              className="w-full h-[80px] rounded-xl border border-dashed border-[#A6B9B6] bg-[#E8EEED] hover:border-[#0F766E] flex items-center justify-center gap-1.5 text-[13.5px] font-medium text-[#0B5A54] transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>添加节点或策略</span>
            </button>
          ) : (
            group.proxies.map((proxyName, idx) => {
              let kindLabel = 'node';
              let kindClass = 'bg-[#DCE5E4] text-[#4C6366]';
              if (BUILTIN_POLICIES.has(proxyName)) {
                kindLabel = '内置';
                kindClass = 'cb-badge-ice';
              } else if (otherSet.has(proxyName)) {
                kindLabel = '组';
                kindClass = 'cb-badge-jade';
              } else {
                const proto = nodeTypeByName.get(proxyName);
                if (proto) {
                  kindLabel = proto;
                } else {
                  kindLabel = '缺失';
                  kindClass = 'cb-badge-amber';
                }
              }

              return (
                <SortableProxyItem
                  key={`${group.id}::${proxyName}`}
                  groupId={group.id}
                  proxyName={proxyName}
                  kindLabel={kindLabel}
                  kindClass={kindClass}
                  canMoveUp={idx > 0}
                  canMoveDown={idx < group.proxies.length - 1}
                  onMoveUp={() => onMoveProxy(group.id, proxyName, -1)}
                  onMoveDown={() => onMoveProxy(group.id, proxyName, 1)}
                  onRemove={() => onRemoveProxy(group.id, proxyName)}
                />
              );
            })
          )}
        </SortableContext>
      </div>
    </div>
  );
};
