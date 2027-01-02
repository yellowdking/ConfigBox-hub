import React, { useMemo, useState } from 'react';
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
import type { LatencyState, ProxyGroupEntry, ProxyNode } from '../../../types';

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
  latency?: LatencyState;
  usageCount: number;
  hasGroups: boolean;
  inTargetGroup: boolean;
  onToggleTarget: (proxyName: string) => void;
}

export const DraggablePoolNode: React.FC<DraggablePoolNodeProps> = ({
  node,
  latency,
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
          ? 'opacity-45 border-accent bg-surface'
          : inTargetGroup
            ? 'border-accent bg-accentSoft'
            : 'border-line bg-surface hover:border-lineStrong'
      }`}
    >
      <span
        {...attributes}
        {...listeners}
        className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-subtle hover:text-ink shrink-0 touch-none"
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
          <div className="text-[13.5px] font-medium text-ink truncate">
            {node.name}
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="px-1.5 py-[1px] rounded bg-soft text-[11px] font-mono font-medium text-muted uppercase">
              {node.type}
            </span>
            {node.tags[0] && (
              <span className="px-1.5 py-[1px] rounded bg-accentSoft text-[11px] font-medium text-accentInk truncate max-w-[95px]">
                {node.tags[0]}
              </span>
            )}
            {latency && !latency.testing && (
              typeof latency.latencyMs === 'number' ? (
                <span
                  className={`px-1.5 py-[1px] rounded font-mono text-[11px] font-medium tabular-nums shrink-0 ${
                    latency.latencyMs < 200
                      ? 'cb-badge-emerald'
                      : latency.latencyMs < 500
                        ? 'cb-badge-amber'
                        : 'cb-badge-rose'
                  }`}
                >
                  {latency.latencyMs}ms
                </span>
              ) : latency.error ? (
                <span className="px-1.5 py-[1px] rounded cb-badge-rose text-[11px] font-medium truncate max-w-[70px]">
                  {latency.error}
                </span>
              ) : null
            )}
            {usageCount > 0 && (
              <span className="ml-auto text-[11.5px] font-mono font-semibold text-accent shrink-0">
                ×{usageCount}
              </span>
            )}
          </div>
        </div>

        <span
          className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center shrink-0 transition-colors ${
            inTargetGroup
              ? 'bg-accent border-accent text-onAccent'
              : 'bg-panel border-line text-muted group-hover:border-accent group-hover:text-accent'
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
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[12.5px] font-medium select-none transition-colors md:touch-none disabled:opacity-40 ${
        isDragging ? 'opacity-45' : ''
      } ${
        activeInTarget
          ? 'bg-accent border-accent text-onAccent'
          : isGroup
            ? 'cb-badge-jade hover:border-accent'
            : 'cb-badge-ice hover:border-sky-400/60'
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
      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-panel border border-line hover:border-lineStrong group"
    >
      <span
        {...attributes}
        {...listeners}
        className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-subtle hover:text-ink shrink-0 touch-none"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </span>
      <span className={`px-1.5 py-[1px] rounded text-[11px] font-mono shrink-0 ${kindClass}`}>
        {kindLabel}
      </span>
      <span className="text-[13.5px] font-medium text-ink truncate flex-1 min-w-0">
        {proxyName}
      </span>
      <div className="flex md:hidden items-center shrink-0">
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={onMoveUp}
          title="上移"
          className="h-7 w-7 rounded inline-flex items-center justify-center text-subtle active:bg-soft disabled:opacity-30"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={!canMoveDown}
          onClick={onMoveDown}
          title="下移"
          className="h-7 w-7 rounded inline-flex items-center justify-center text-subtle active:bg-soft disabled:opacity-30"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>
      <button
        type="button"
        onClick={onRemove}
        title="移出策略组"
        className="h-7 w-7 rounded-md inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft md:opacity-75 md:group-hover:opacity-100 shrink-0 transition-colors"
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
  const [confirmClear, setConfirmClear] = useState(false);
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
          ? 'border-accent ring-2 ring-accent/35'
          : isActiveTarget
            ? 'border-accent ring-2 ring-accent/30'
            : ''
      }`}
    >
      <div
        className={`px-3.5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2 transition-colors ${
          isActiveTarget ? 'bg-accentSoft' : 'bg-panel'
        }`}
      >
        <div className="flex items-center gap-2 w-full md:w-auto min-w-0 md:flex-1">
          <span
            {...attributes}
            {...listeners}
            onClick={(e) => e.stopPropagation()}
            className="hidden md:inline-flex cursor-grab active:cursor-grabbing text-subtle hover:text-ink shrink-0 touch-none"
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
            className="text-[15px] font-semibold text-ink hover:text-accent truncate text-left"
          >
            {group.name}
          </button>
          <span className="px-2 py-0.5 rounded-md bg-soft text-[11px] font-mono text-muted shrink-0">
            {group.type}
          </span>
          <span className="text-[12.5px] font-mono text-subtle tabular-nums shrink-0">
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
              className="h-8 w-7 rounded inline-flex items-center justify-center text-muted active:bg-soft disabled:opacity-30"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={onMoveDown}
              title="下移"
              className="h-8 w-7 rounded inline-flex items-center justify-center text-muted active:bg-soft disabled:opacity-30"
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
                : 'bg-surface border-line text-subtle'
            }`}
          >
            {group.enabled ? '启用' : '停用'}
          </button>
          <button
            type="button"
            onClick={() => onEditGroup(group)}
            title="编辑策略组"
            className="h-8 w-8 md:h-7 md:w-7 rounded-lg inline-flex items-center justify-center text-muted hover:text-accent hover:bg-soft"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          {group.proxies.length > 0 && (
            confirmClear ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    onClearGroup(group.id);
                  }}
                  className="h-7 px-2 rounded-lg bg-rose-600 text-white text-[11.5px] font-semibold"
                >
                  确认
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="h-7 px-1.5 rounded-lg text-[11.5px] text-muted hover:bg-soft"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="h-8 md:h-7 px-2 rounded-lg text-[12px] text-muted hover:text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
              >
                清空
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => onDeleteGroup(group)}
            title="移除策略组"
            className="h-8 w-8 md:h-7 md:w-7 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {group.dialerProxyGroup && (
        <div className="px-3.5 py-1.5 bg-accentSoft border-b border-line text-[12.5px] text-accentInk flex items-center gap-1.5">
          <span className="font-medium">前置:</span>
          <span className="font-mono truncate">{group.dialerProxyGroup}</span>
        </div>
      )}

      <div
        ref={setDropRef}
        className="p-2.5 min-h-[96px] md:max-h-[520px] md:overflow-y-auto space-y-1.5 bg-surface cursor-default"
      >
        <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
          {group.proxies.length === 0 ? (
            <button
              type="button"
              onClick={() => onMobilePickNodes(group.id)}
              className="w-full h-[80px] rounded-xl border border-dashed border-lineStrong bg-panel hover:border-accent flex items-center justify-center gap-1.5 text-[13.5px] font-medium text-accentInk transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>添加节点或策略</span>
            </button>
          ) : (
            group.proxies.map((proxyName, idx) => {
              let kindLabel = 'node';
              let kindClass = 'bg-soft text-muted';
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
