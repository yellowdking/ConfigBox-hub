import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { getEventCoordinates } from '@dnd-kit/utilities';
import {
  Check,
  Globe,
  GripVertical,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  shortId,
  type LatencyState,
  type ProxyGroupEntry,
  type ProxyNode,
} from '../../types';
import {
  BUILTIN_POLICIES,
  DraggablePoolNode,
  DraggableRefChip,
  SortableGroupColumn,
  dedupeProxies,
} from './workbench/AssignBoardItems';

export { BUILTIN_POLICIES, dedupeProxies };

const REGION_PRESETS: Array<{ name: string; keywords: string[] }> = [
  { name: '🇭🇰 香港', keywords: ['香港', 'hk', 'hong kong', 'hongkong', 'hkg'] },
  { name: '🇯🇵 日本', keywords: ['日本', 'jp', 'japan', 'tokyo', 'osaka', 'tyo'] },
  { name: '🇸🇬 新加坡', keywords: ['新加坡', 'sg', 'singapore', 'sgp', '狮城'] },
  {
    name: '🇺🇸 美国',
    keywords: [
      '美国',
      'us',
      'usa',
      'united states',
      'america',
      'los angeles',
      'san jose',
      'seattle',
      'new york',
      'chicago',
    ],
  },
  { name: '🇹🇼 台湾', keywords: ['台湾', 'tw', 'taiwan', 'taipei'] },
  { name: '🇰🇷 韩国', keywords: ['韩国', 'kr', 'korea', 'seoul'] },
  {
    name: '🇪🇺 欧洲',
    keywords: [
      '英国',
      'uk',
      'london',
      '德国',
      'de',
      'frankfurt',
      '法国',
      'fr',
      'paris',
      '荷兰',
      'nl',
      'amsterdam',
      '欧洲',
      'eu',
    ],
  },
];

const kanbanCollision: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  if (pointerHits.length > 0) return pointerHits;
  return rectIntersection(args);
};

const snapOverlayToCursor: Modifier = ({
  activatorEvent,
  activeNodeRect,
  overlayNodeRect,
  transform,
}) => {
  if (!activatorEvent || !activeNodeRect) return transform;
  const coords = getEventCoordinates(activatorEvent);
  if (!coords) return transform;
  const offsetX = coords.x - activeNodeRect.left;
  const offsetY = coords.y - activeNodeRect.top;
  const overlayW = overlayNodeRect?.width ?? 120;
  const overlayH = overlayNodeRect?.height ?? 38;
  return {
    ...transform,
    x: transform.x + offsetX - overlayW / 2,
    y: transform.y + offsetY - overlayH / 2,
  };
};

interface ActiveDragState {
  kind: 'avail' | 'avail-ref' | 'batch-filtered' | 'item' | 'col';
  label: string;
}

function matchesRegionKeyword(lowerName: string, keyword: string): boolean {
  if (!/^[\x00-\x7f]{1,3}$/.test(keyword)) {
    return lowerName.includes(keyword);
  }
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`).test(lowerName);
}

export interface StepAssignBoardProps {
  selectedGroups: ProxyGroupEntry[];
  selectedNodes: ProxyNode[];
  latencies?: Record<string, LatencyState>;
  onChangeGroups: (next: ProxyGroupEntry[]) => void;
  onRemoveGroup: (group: ProxyGroupEntry) => void;
  onEditGroup: (group: ProxyGroupEntry) => void;
  onAddGroup: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const StepAssignBoard: React.FC<StepAssignBoardProps> = ({
  selectedGroups,
  selectedNodes,
  latencies,
  onChangeGroups,
  onRemoveGroup,
  onEditGroup,
  onAddGroup,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [protoFilter, setProtoFilter] = useState('全部');
  const [tagFilter, setTagFilter] = useState('全部');
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [mobilePane, setMobilePane] = useState<'groups' | 'pool'>('groups');
  const [targetGroupId, setTargetGroupId] = useState<string>('');

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const { setNodeRef: setPoolDropRef, isOver: isOverPool } = useDroppable({
    id: 'available-pool',
    data: { kind: 'available-pool' },
  });

  const { setNodeRef: setAllGroupsDropRef, isOver: isOverAllGroups } =
    useDroppable({
      id: 'drop-all-groups',
      data: { kind: 'drop-all-groups' },
    });

  const {
    attributes: batchAttrs,
    listeners: batchListeners,
    setNodeRef: setBatchDragRef,
  } = useDraggable({
    id: 'batch-filtered',
    data: { kind: 'batch-filtered' },
  });

  const nodeTypeByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of selectedNodes) map.set(n.name, n.type);
    return map;
  }, [selectedNodes]);

  const usageCountByName = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of selectedGroups) {
      for (const p of g.proxies) {
        map.set(p, (map.get(p) ?? 0) + 1);
      }
    }
    return map;
  }, [selectedGroups]);

  const protocols = useMemo(() => {
    const set = new Set<string>();
    for (const n of selectedNodes) set.add(n.type.toUpperCase());
    return ['全部', ...Array.from(set).sort()];
  }, [selectedNodes]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of selectedNodes) {
      for (const t of n.tags) if (t.trim()) set.add(t.trim());
    }
    return ['全部', ...Array.from(set).sort()];
  }, [selectedNodes]);

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return selectedNodes.filter((n) => {
      if (protoFilter !== '全部' && n.type.toUpperCase() !== protoFilter) {
        return false;
      }
      if (tagFilter !== '全部' && !n.tags.includes(tagFilter)) return false;
      if (onlyUnassigned && (usageCountByName.get(n.name) ?? 0) > 0) {
        return false;
      }
      if (q) {
        const hay = `${n.name} ${n.server} ${n.type} ${n.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    selectedNodes,
    protoFilter,
    tagFilter,
    onlyUnassigned,
    searchQuery,
    usageCountByName,
  ]);

  const addNamesToGroup = (groupId: string, names: string[]) => {
    if (names.length === 0) return;
    onChangeGroups(
      selectedGroups.map((g) =>
        g.id === groupId
          ? { ...g, proxies: dedupeProxies([...g.proxies, ...names], g.name) }
          : g,
      ),
    );
  };

  const addNamesToAllEnabledGroups = (names: string[]) => {
    if (names.length === 0) return;
    onChangeGroups(
      selectedGroups.map((g) =>
        g.enabled
          ? { ...g, proxies: dedupeProxies([...g.proxies, ...names], g.name) }
          : g,
      ),
    );
  };

  const handleRemoveProxy = (groupId: string, proxyName: string) => {
    onChangeGroups(
      selectedGroups.map((g) =>
        g.id === groupId
          ? { ...g, proxies: g.proxies.filter((p) => p !== proxyName) }
          : g,
      ),
    );
  };

  const handleMoveProxy = (
    groupId: string,
    proxyName: string,
    delta: -1 | 1,
  ) => {
    onChangeGroups(
      selectedGroups.map((g) => {
        if (g.id !== groupId) return g;
        const idx = g.proxies.indexOf(proxyName);
        const nextIdx = idx + delta;
        if (idx < 0 || nextIdx < 0 || nextIdx >= g.proxies.length) return g;
        return { ...g, proxies: arrayMove(g.proxies, idx, nextIdx) };
      }),
    );
  };

  const targetIsAll = targetGroupId === '__ALL__';
  const effectiveTargetGroup = useMemo(() => {
    if (targetIsAll || selectedGroups.length === 0) return null;
    return (
      selectedGroups.find((g) => g.id === targetGroupId) ??
      selectedGroups[0]
    );
  }, [targetGroupId, targetIsAll, selectedGroups]);

  const isInTargetGroup = (proxyName: string): boolean => {
    if (selectedGroups.length === 0) return false;
    if (targetIsAll) {
      const enabled = selectedGroups.filter(
        (g) => g.enabled && g.name !== proxyName,
      );
      return (
        enabled.length > 0 &&
        enabled.every((g) => g.proxies.includes(proxyName))
      );
    }
    return Boolean(effectiveTargetGroup?.proxies.includes(proxyName));
  };

  const handleToggleTargetProxy = (proxyName: string) => {
    if (selectedGroups.length === 0) return;
    if (targetIsAll) {
      const enabled = selectedGroups.filter(
        (g) => g.enabled && g.name !== proxyName,
      );
      if (enabled.length === 0) return;
      const allHave = enabled.every((g) => g.proxies.includes(proxyName));
      if (allHave) {
        onChangeGroups(
          selectedGroups.map((g) =>
            g.enabled
              ? { ...g, proxies: g.proxies.filter((p) => p !== proxyName) }
              : g,
          ),
        );
      } else {
        addNamesToAllEnabledGroups([proxyName]);
      }
      return;
    }
    if (!effectiveTargetGroup || effectiveTargetGroup.name === proxyName) {
      return;
    }
    if (effectiveTargetGroup.proxies.includes(proxyName)) {
      handleRemoveProxy(effectiveTargetGroup.id, proxyName);
    } else {
      addNamesToGroup(effectiveTargetGroup.id, [proxyName]);
    }
  };

  const handleAddFilteredToTarget = () => {
    const names = filteredNodes.map((n) => n.name);
    if (names.length === 0 || selectedGroups.length === 0) return;
    if (targetIsAll) {
      addNamesToAllEnabledGroups(names);
      onNotify(`已加入 ${names.length} 个节点到全部启用组`);
    } else if (effectiveTargetGroup) {
      addNamesToGroup(effectiveTargetGroup.id, names);
      onNotify(`已加入 ${names.length} 个节点到 ${effectiveTargetGroup.name}`);
    }
  };

  const handleAddFilteredToAll = () => {
    const names = filteredNodes.map((n) => n.name);
    if (names.length === 0 || selectedGroups.length === 0) return;
    addNamesToAllEnabledGroups(names);
    onNotify(`已加入 ${names.length} 个节点到全部启用组`);
  };

  const handleFillFirstGroup = () => {
    if (selectedGroups.length === 0 || selectedNodes.length === 0) return;
    const first = selectedGroups[0];
    addNamesToGroup(
      first.id,
      selectedNodes.map((n) => n.name),
    );
    onNotify(`已填充 ${selectedNodes.length} 个节点到 ${first.name}`);
  };

  const handleAutoRegion = () => {
    const regionGroups: ProxyGroupEntry[] = [];
    for (const preset of REGION_PRESETS) {
      const matched = selectedNodes
        .filter((n) => {
          const lower = n.name.toLowerCase();
          return preset.keywords.some((kw) => matchesRegionKeyword(lower, kw));
        })
        .map((n) => n.name);
      if (matched.length > 0) {
        regionGroups.push({
          id: shortId(),
          name: preset.name,
          type: 'url-test',
          proxies: dedupeProxies(matched, preset.name),
          url: 'https://www.gstatic.com/generate_204',
          interval: 300,
          rawYaml: '',
          enabled: true,
          includeAllNodes: false,
          filterRegex: '',
          excludeRegex: '',
          dialerProxyGroup: null,
        });
      }
    }
    if (regionGroups.length === 0) {
      onNotify('未识别到常见地区节点', true);
      return;
    }
    const next = selectedGroups.map((g) => ({ ...g, proxies: [...g.proxies] }));
    const regionNames = regionGroups.map((rg) => rg.name);
    for (const rg of regionGroups) {
      const idx = next.findIndex((g) => g.name === rg.name);
      if (idx >= 0) {
        next[idx] = { ...next[idx], proxies: rg.proxies };
      } else {
        next.push(rg);
      }
    }
    if (next.length > 0) {
      const first = next[0];
      const toPrepend = regionNames.filter((rn) => rn !== first.name);
      next[0] = {
        ...first,
        proxies: dedupeProxies([...toPrepend, ...first.proxies], first.name),
      };
    }
    onChangeGroups(next);
    onNotify(`已生成 ${regionGroups.length} 个地区分组`);
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as Record<string, unknown> | undefined;
    const kind = data?.kind as ActiveDragState['kind'] | undefined;
    if (!kind) {
      setActiveDrag(null);
      return;
    }
    if (kind === 'avail') {
      setActiveDrag({ kind, label: (data?.node as ProxyNode).name });
    } else if (kind === 'avail-ref') {
      setActiveDrag({ kind, label: String(data?.name ?? '') });
    } else if (kind === 'batch-filtered') {
      setActiveDrag({
        kind,
        label: `当前筛选 (${filteredNodes.length} 个节点)`,
      });
    } else if (kind === 'item') {
      setActiveDrag({ kind, label: String(data?.proxyName ?? '') });
    } else if (kind === 'col') {
      const g = selectedGroups.find((x) => x.id === data?.groupId);
      setActiveDrag({ kind, label: g?.name ?? '策略组' });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDrag(null);
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current as Record<string, unknown> | undefined;
    const overData = over.data.current as Record<string, unknown> | undefined;
    const activeKind = activeData?.kind as string | undefined;
    const overKind = overData?.kind as string | undefined;
    if (!activeKind) return;

    const resolveTargetGroupId = (): string | null => {
      if (
        overKind === 'group-drop' ||
        overKind === 'col' ||
        overKind === 'item'
      ) {
        return String(overData?.groupId ?? '');
      }
      return null;
    };

    if (activeKind === 'col') {
      const srcId = String(activeData?.groupId ?? '');
      const dstId = resolveTargetGroupId();
      if (!dstId || srcId === dstId) return;
      const oldIdx = selectedGroups.findIndex((g) => g.id === srcId);
      const newIdx = selectedGroups.findIndex((g) => g.id === dstId);
      if (oldIdx >= 0 && newIdx >= 0) {
        onChangeGroups(arrayMove(selectedGroups, oldIdx, newIdx));
      }
      return;
    }

    if (activeKind === 'avail' || activeKind === 'avail-ref') {
      const name =
        activeKind === 'avail'
          ? (activeData?.node as ProxyNode).name
          : String(activeData?.name ?? '');
      if (!name) return;
      if (overKind === 'drop-all-groups') {
        addNamesToAllEnabledGroups([name]);
        return;
      }
      const tid = resolveTargetGroupId();
      if (tid) addNamesToGroup(tid, [name]);
      return;
    }

    if (activeKind === 'batch-filtered') {
      const names = filteredNodes.map((n) => n.name);
      if (names.length === 0) return;
      if (overKind === 'drop-all-groups') {
        addNamesToAllEnabledGroups(names);
        return;
      }
      const tid = resolveTargetGroupId();
      if (tid) addNamesToGroup(tid, names);
      return;
    }

    if (activeKind === 'item') {
      const srcGroupId = String(activeData?.groupId ?? '');
      const proxyName = String(activeData?.proxyName ?? '');
      if (!srcGroupId || !proxyName) return;

      if (overKind === 'available-pool') {
        handleRemoveProxy(srcGroupId, proxyName);
        return;
      }

      const dstGroupId = resolveTargetGroupId();
      if (!dstGroupId) return;

      if (srcGroupId === dstGroupId) {
        const dstProxy =
          overKind === 'item' ? String(overData?.proxyName ?? '') : null;
        if (!dstProxy || dstProxy === proxyName) return;
        onChangeGroups(
          selectedGroups.map((g) => {
            if (g.id !== srcGroupId) return g;
            const oldIdx = g.proxies.indexOf(proxyName);
            const newIdx = g.proxies.indexOf(dstProxy);
            if (oldIdx < 0 || newIdx < 0) return g;
            return { ...g, proxies: arrayMove(g.proxies, oldIdx, newIdx) };
          }),
        );
      } else {
        onChangeGroups(
          selectedGroups.map((g) => {
            if (g.id === srcGroupId) {
              return {
                ...g,
                proxies: g.proxies.filter((p) => p !== proxyName),
              };
            }
            if (g.id === dstGroupId) {
              const dstProxy =
                overKind === 'item' ? String(overData?.proxyName ?? '') : null;
              const cleaned = g.proxies.filter((p) => p !== proxyName);
              if (proxyName === g.name) return g;
              if (dstProxy) {
                const idx = cleaned.indexOf(dstProxy);
                if (idx >= 0) {
                  cleaned.splice(idx, 0, proxyName);
                  return { ...g, proxies: cleaned };
                }
              }
              return { ...g, proxies: [...cleaned, proxyName] };
            }
            return g;
          }),
        );
      }
    }
  };

  const isDraggingPoolOrBatch =
    activeDrag?.kind === 'avail' ||
    activeDrag?.kind === 'avail-ref' ||
    activeDrag?.kind === 'batch-filtered';

  const groupColumnIds = useMemo(
    () => selectedGroups.map((g) => `col::${g.id}`),
    [selectedGroups],
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={kanbanCollision}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden bg-transparent">
        {/* Mobile View Switcher */}
        <div className="md:hidden shrink-0 px-3 pt-3">
          <div className="grid grid-cols-2 p-1 rounded-xl bg-soft border border-line gap-1">
            <button
              type="button"
              onClick={() => setMobilePane('groups')}
              className={`h-9 rounded-lg text-[13.5px] font-medium transition-colors ${
                mobilePane === 'groups'
                  ? 'bg-surface shadow-sm border border-line text-accentInk font-semibold'
                  : 'text-muted'
              }`}
            >
              策略组 ({selectedGroups.length})
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('pool')}
              className={`h-9 rounded-lg text-[13.5px] font-medium transition-colors ${
                mobilePane === 'pool'
                  ? 'bg-surface shadow-sm border border-line text-accentInk font-semibold'
                  : 'text-muted'
              }`}
            >
              添加节点 ({selectedNodes.length})
            </button>
          </div>
        </div>

        {/* Left Column: Selected Nodes + Active Target Selector */}
        <aside
          ref={setPoolDropRef}
          className={`w-full md:w-[340px] lg:w-[360px] flex-1 md:flex-initial min-h-0 shrink-0 bg-surface md:border-r flex-col overflow-hidden transition-colors mt-3 md:mt-0 ${
            isOverPool
              ? 'border-accent bg-accentSoft'
              : 'border-line'
          } ${mobilePane === 'pool' ? 'flex' : 'hidden md:flex'}`}
        >
          {/* Unified Target Group Selector */}
          {selectedGroups.length > 0 && (
            <div className="px-3.5 py-2.5 border-y md:border-t-0 border-line bg-panel space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-muted">
                  当前目标组
                </span>
                <button
                  type="button"
                  onClick={() => setMobilePane('groups')}
                  className="md:hidden text-[13px] font-semibold text-accent"
                >
                  完成
                </button>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {selectedGroups.map((g) => {
                  const active =
                    !targetIsAll && effectiveTargetGroup?.id === g.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setTargetGroupId(g.id)}
                      className={`h-8 px-2.5 rounded-lg border text-[12.5px] font-medium shrink-0 transition-colors ${
                        active
                          ? 'bg-accent border-accent text-onAccent'
                          : 'bg-surface border-line text-ink hover:border-accent'
                      }`}
                    >
                      {g.name} ({g.proxies.length})
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setTargetGroupId('__ALL__')}
                  className={`h-8 px-2.5 rounded-lg border text-[12.5px] font-medium shrink-0 transition-colors ${
                    targetIsAll
                      ? 'bg-accent border-accent text-onAccent'
                      : 'bg-surface border-line text-muted hover:border-accent'
                  }`}
                >
                  全部启用组
                </button>
              </div>
            </div>
          )}

          <div className="p-3.5 border-b border-line space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-ink">
                已选节点 ({filteredNodes.length}/{selectedNodes.length})
              </span>
              {filteredNodes.length > 0 && selectedGroups.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleAddFilteredToTarget}
                    className="h-8 px-2.5 rounded-lg cb-badge-jade text-[12.5px] font-semibold inline-flex items-center gap-1 hover:brightness-95"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>加入当前组 ({filteredNodes.length})</span>
                  </button>
                  {!targetIsAll && (
                    <button
                      type="button"
                      onClick={handleAddFilteredToAll}
                      className="h-8 px-2 cb-btn-secondary text-[12px] font-medium"
                    >
                      全部组
                    </button>
                  )}
                  <span
                    ref={setBatchDragRef}
                    {...batchAttrs}
                    {...batchListeners}
                    className="hidden lg:inline-flex h-8 w-8 rounded-lg bg-panel border border-line text-muted hover:text-accent hover:border-accent cursor-grab active:cursor-grabbing items-center justify-center select-none touch-none"
                    title="拖拽批量加入任意策略组"
                  >
                    <GripVertical className="w-4 h-4" />
                  </span>
                </div>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索节点"
                className="cb-input w-full h-10 pl-9 pr-8 text-[13.5px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle hover:text-ink"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={protoFilter}
                onChange={(e) => setProtoFilter(e.target.value)}
                className="cb-input h-9 px-2 text-[12.5px] flex-1 min-w-0"
              >
                {protocols.map((p) => (
                  <option key={p} value={p}>
                    {p === '全部' ? '全部协议' : p}
                  </option>
                ))}
              </select>
              <select
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="cb-input h-9 px-2 text-[12.5px] flex-1 min-w-0"
              >
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    {t === '全部' ? '全部标签' : t}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setOnlyUnassigned((v) => !v)}
                className={`h-9 px-2.5 rounded-lg border text-[12.5px] font-medium shrink-0 transition-colors ${
                  onlyUnassigned
                    ? 'cb-badge-jade'
                    : 'bg-panel border-line text-muted hover:text-ink'
                }`}
              >
                未分配
              </button>
            </div>

            <div className="pt-1 flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-0.5">
              {(['DIRECT', 'REJECT'] as const).map((builtin) => (
                <DraggableRefChip
                  key={builtin}
                  name={builtin}
                  isGroup={false}
                  activeInTarget={isInTargetGroup(builtin)}
                  disabled={selectedGroups.length === 0}
                  onToggle={() => handleToggleTargetProxy(builtin)}
                />
              ))}
              {selectedGroups.map((g) => {
                const isSelf =
                  !targetIsAll && effectiveTargetGroup?.id === g.id;
                return (
                  <DraggableRefChip
                    key={g.id}
                    name={g.name}
                    isGroup={true}
                    activeInTarget={isInTargetGroup(g.name)}
                    disabled={selectedGroups.length === 0 || isSelf}
                    onToggle={() => handleToggleTargetProxy(g.name)}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2 bg-panel">
            {filteredNodes.length === 0 ? (
              <div className="py-12 text-center text-[13.5px] text-subtle">
                {selectedNodes.length === 0
                  ? '请先在「2. 选节点」选择节点'
                  : '暂无匹配节点'}
              </div>
            ) : (
              filteredNodes.map((node) => (
                <DraggablePoolNode
                  key={node.id}
                  node={node}
                  latency={latencies?.[node.id]}
                  usageCount={usageCountByName.get(node.name) ?? 0}
                  hasGroups={selectedGroups.length > 0}
                  inTargetGroup={isInTargetGroup(node.name)}
                  onToggleTarget={handleToggleTargetProxy}
                />
              ))
            )}
          </div>
        </aside>

        {/* Right Kanban Area */}
        <section
          className={`flex-1 min-w-0 min-h-0 overflow-y-auto p-3.5 md:p-5 space-y-3.5 ${
            mobilePane === 'groups' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-[14px] font-medium text-muted">
              已选 {selectedGroups.length} 个策略组
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {selectedGroups.length > 0 && selectedNodes.length > 0 && (
                <button
                  type="button"
                  onClick={handleFillFirstGroup}
                  className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-4 h-4 text-accent" />
                  <span>填充首组</span>
                </button>
              )}
              {selectedNodes.length > 0 && (
                <button
                  type="button"
                  onClick={handleAutoRegion}
                  className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                >
                  <Globe className="w-4 h-4 text-accent" />
                  <span>地区分组</span>
                </button>
              )}
              <button
                type="button"
                onClick={onAddGroup}
                className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4 text-accent" />
                <span>新建策略组</span>
              </button>
            </div>
          </div>

          {isDraggingPoolOrBatch && (
            <div
              ref={setAllGroupsDropRef}
              className={`h-12 rounded-xl border-2 border-dashed flex items-center justify-center text-[14px] font-medium transition-colors ${
                isOverAllGroups
                  ? 'bg-accentSoft border-accent text-accentInk'
                  : 'bg-surface border-accent/40 text-muted'
              }`}
            >
              拖到此处：加入全部启用策略组
            </div>
          )}

          {selectedGroups.length === 0 ? (
            <div className="cb-card p-12 text-center space-y-3.5">
              <div className="text-[14.5px] text-muted">
                请先在「1. 选策略组」挑选策略组
              </div>
              <button
                type="button"
                onClick={onAddGroup}
                className="h-10 px-5 cb-btn-primary text-[14px] font-medium inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>新建策略组</span>
              </button>
            </div>
          ) : (
            <SortableContext
              items={groupColumnIds}
              strategy={rectSortingStrategy}
            >
              <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-4 items-start">
                {selectedGroups.map((group, idx) => (
                  <SortableGroupColumn
                    key={group.id}
                    group={group}
                    isActiveTarget={
                      !targetIsAll && effectiveTargetGroup?.id === group.id
                    }
                    otherGroupNames={selectedGroups
                      .filter((x) => x.id !== group.id)
                      .map((x) => x.name)}
                    nodeTypeByName={nodeTypeByName}
                    canMoveUp={idx > 0}
                    canMoveDown={idx < selectedGroups.length - 1}
                    onSelectTarget={() => setTargetGroupId(group.id)}
                    onMoveUp={() => {
                      if (idx > 0) {
                        onChangeGroups(arrayMove(selectedGroups, idx, idx - 1));
                      }
                    }}
                    onMoveDown={() => {
                      if (idx < selectedGroups.length - 1) {
                        onChangeGroups(arrayMove(selectedGroups, idx, idx + 1));
                      }
                    }}
                    onMobilePickNodes={(gid) => {
                      setTargetGroupId(gid);
                      setMobilePane('pool');
                    }}
                    onMoveProxy={handleMoveProxy}
                    onRemoveProxy={handleRemoveProxy}
                    onToggleEnabled={(gid) =>
                      onChangeGroups(
                        selectedGroups.map((x) =>
                          x.id === gid ? { ...x, enabled: !x.enabled } : x,
                        ),
                      )
                    }
                    onClearGroup={(gid) =>
                      onChangeGroups(
                        selectedGroups.map((x) =>
                          x.id === gid ? { ...x, proxies: [] } : x,
                        ),
                      )
                    }
                    onEditGroup={onEditGroup}
                    onDeleteGroup={onRemoveGroup}
                  />
                ))}
              </div>
            </SortableContext>
          )}
        </section>
      </div>

      {createPortal(
        <DragOverlay
          dropAnimation={null}
          zIndex={1000}
          modifiers={[snapOverlayToCursor]}
          style={{ width: 'max-content', height: 'auto' }}
        >
          {activeDrag ? (
            <div className="px-3.5 py-2 rounded-xl bg-surface border border-accent shadow-lg text-[13.5px] font-medium text-ink inline-flex items-center gap-2 pointer-events-none whitespace-nowrap">
              <Check className="w-4 h-4 text-accent shrink-0" />
              <span className="truncate max-w-[260px]">{activeDrag.label}</span>
            </div>
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
};
