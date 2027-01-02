import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  Edit3,
  FileUp,
  Gauge,
  Globe,
  GripVertical,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../../utils/clipboard';
import {
  formatSubscriptionUserinfo,
  isIpLiteral,
  type ExternalSubscription,
  type LatencyState,
  type ProxyNode,
  type SpeedtestMode,
  type SpeedtestProgressSummary,
  type SpeedtestSettings,
  type SpeedtestSort,
  type WorkspaceSnapshot,
} from '../../types';
import { ModalShell } from '../common/ModalShell';
import {
  SpeedtestModePill,
  SpeedtestSettingsPopover,
  nextSortMode,
  sortItemsBySpeedtest,
  sortModeLabel,
} from '../common/SpeedtestBar';
import {
  BatchRenameModal,
  BatchTagModal,
  BindRelayModal,
  EditNodeModal,
  ExternalSubModal,
} from './NodeModals';
import { NodeTable } from './NodeTable';

const PAGE_STEP = 150;

function formatTimestamp(ms: number): string {
  if (!ms || ms <= 0) return '未更新';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function SortableTagChip({
  tag,
  count,
  selected,
  onSelect,
}: {
  tag: string;
  count: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tag });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`inline-flex items-center rounded-xl border text-[13px] transition-colors ${
        selected
          ? 'cb-badge-jade font-semibold'
          : 'bg-surface border-line text-muted hover:text-ink hover:border-lineStrong'
      }`}
    >
      <span
        {...attributes}
        {...listeners}
        title="拖拽调整该标签节点排序"
        className="hidden sm:inline-flex pl-2 pr-1 py-1.5 cursor-grab active:cursor-grabbing text-subtle hover:text-ink touch-none"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </span>
      <button
        type="button"
        onClick={onSelect}
        className="px-3 sm:pl-0.5 py-1.5 inline-flex items-center gap-1"
      >
        <span>{tag}</span>
        <span className="font-mono text-[12px] opacity-75">({count})</span>
      </button>
    </div>
  );
}

export interface NodesViewProps {
  snapshot: WorkspaceSnapshot;
  latencies: Record<string, LatencyState>;
  testingLatency: boolean;
  latencyProgress: SpeedtestProgressSummary | null;
  speedtestMode: SpeedtestMode;
  speedtestSettings: SpeedtestSettings;
  onChangeSpeedtestMode: (mode: SpeedtestMode) => void;
  onChangeSpeedtestSettings: (patch: Partial<SpeedtestSettings>) => void;
  onCancelSpeedtest: () => Promise<void>;
  onTestNodes: (nodes: ProxyNode[], modeOverride?: SpeedtestMode) => Promise<void>;
  onImportNodesRaw: (rawText: string, tags: string[]) => Promise<boolean>;
  onUpdateNode: (node: ProxyNode) => Promise<boolean>;
  onRenameNode: (nodeId: string, newName: string) => Promise<boolean>;
  onDeleteNodes: (nodeIds: string[]) => Promise<boolean>;
  onReorderNodes: (orderedIds: string[]) => Promise<boolean>;
  onReorderNodesByTags: (tagOrder: string[]) => Promise<boolean>;
  onBatchTagNodes: (
    nodeIds: string[],
    tags: string[],
    mode: 'add' | 'replace' | 'remove',
  ) => Promise<boolean>;
  onBatchRenameNodes: (
    nodeIds: string[],
    prefix: string,
    findText: string,
    replaceText: string,
  ) => Promise<boolean>;
  onBatchBindRelay: (nodeIds: string[], entryProxy: string | null) => Promise<boolean>;
  onConvertDomainToIp: (nodeIds: string[], chosenIp?: string) => Promise<boolean>;
  onRestoreDomain: (nodeIds: string[]) => Promise<boolean>;
  onExportUris: (nodes: ProxyNode[]) => Promise<string[]>;
  onUpsertExternalSub: (sub: ExternalSubscription, fetchNow?: boolean) => Promise<boolean>;
  onRefreshExternalSub: (subId: string) => Promise<boolean>;
  onRefreshAllExternalSubs: () => Promise<boolean>;
  onDeleteExternalSub: (subId: string, removeNodes: boolean) => Promise<boolean>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const NodesView: React.FC<NodesViewProps> = ({
  snapshot,
  latencies,
  testingLatency,
  latencyProgress,
  speedtestMode,
  speedtestSettings,
  onChangeSpeedtestMode,
  onChangeSpeedtestSettings,
  onCancelSpeedtest,
  onTestNodes,
  onImportNodesRaw,
  onUpdateNode,
  onRenameNode,
  onDeleteNodes,
  onReorderNodes,
  onReorderNodesByTags,
  onBatchTagNodes,
  onBatchRenameNodes,
  onBatchBindRelay,
  onConvertDomainToIp,
  onRestoreDomain,
  onExportUris,
  onUpsertExternalSub,
  onRefreshExternalSub,
  onRefreshAllExternalSubs,
  onDeleteExternalSub,
  onNotify,
}) => {
  const nodes = snapshot.nodes;
  const subs = snapshot.externalSubscriptions;

  // Quick Import & External Subscriptions Drawer
  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<'paste' | 'subs'>('paste');
  const [pasteText, setPasteText] = useState('');
  const [pasteTag, setPasteTag] = useState('手动输入');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  // Filters & Sort
  const [searchQuery, setSearchQuery] = useState('');
  const [protoFilter, setProtoFilter] = useState('全部');
  const [tagFilter, setTagFilter] = useState('全部');
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [nodeSort, setNodeSort] = useState<SpeedtestSort>('default');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);

  // Selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Modals
  const [editingNode, setEditingNode] = useState<ProxyNode | null>(null);
  const [deletingNode, setDeletingNode] = useState<ProxyNode | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [relayTargetNodes, setRelayTargetNodes] = useState<ProxyNode[] | null>(null);
  const [showBatchTag, setShowBatchTag] = useState(false);
  const [showBatchRename, setShowBatchRename] = useState(false);
  const [showCleanTimeout, setShowCleanTimeout] = useState(false);
  const [subModalTarget, setSubModalTarget] = useState<{
    open: boolean;
    sub: ExternalSubscription | null;
  }>({ open: false, sub: null });
  const [deletingSub, setDeletingSub] = useState<ExternalSubscription | null>(null);
  const [deleteSubRemoveNodes, setDeleteSubRemoveNodes] = useState(true);
  const [refreshingSubId, setRefreshingSubId] = useState<string | null>(null);
  const [bulkIpBusy, setBulkIpBusy] = useState(false);

  useEffect(() => {
    const valid = new Set(nodes.map((n) => n.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [nodes]);

  useEffect(() => {
    setConfirmBatchDelete(false);
  }, [selectedIds]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (editingNode || deletingNode || relayTargetNodes || showBatchTag || showBatchRename) return;
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingNode, deletingNode, relayTargetNodes, showBatchTag, showBatchRename]);

  const protoCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of nodes) {
      const key = n.type.toUpperCase();
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [nodes]);

  const orderedTagsWithCount = useMemo(() => {
    const order: string[] = [];
    const counts = new Map<string, number>();
    for (const n of nodes) {
      for (const raw of n.tags) {
        const t = raw.trim();
        if (!t) continue;
        if (!counts.has(t)) order.push(t);
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return order.map((tag) => ({ tag, count: counts.get(tag) ?? 0 }));
  }, [nodes]);

  const existingTagList = useMemo(
    () => orderedTagsWithCount.map((x) => x.tag),
    [orderedTagsWithCount],
  );

  const effectiveProto =
    protoFilter === '全部' || protoCounts.some(([p]) => p === protoFilter)
      ? protoFilter
      : '全部';
  const effectiveTag =
    tagFilter === '全部' || existingTagList.includes(tagFilter) ? tagFilter : '全部';

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = nodes.filter((n) => {
      if (effectiveProto !== '全部' && n.type.toUpperCase() !== effectiveProto) {
        return false;
      }
      if (effectiveTag !== '全部' && !n.tags.includes(effectiveTag)) {
        return false;
      }
      if (onlyConnected && typeof latencies[n.id]?.latencyMs !== 'number') {
        return false;
      }
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        n.server.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    return sortItemsBySpeedtest(base, (n) => latencies[n.id], nodeSort);
  }, [nodes, effectiveProto, effectiveTag, onlyConnected, searchQuery, latencies, nodeSort]);

  const selectedNodes = useMemo(
    () => filteredNodes.filter((n) => selectedIds.has(n.id)),
    [filteredNodes, selectedIds],
  );

  const failedFilteredNodes = useMemo(() => {
    if (testingLatency) return [];
    return filteredNodes.filter((n) => {
      const l = latencies[n.id];
      return l && !l.testing && typeof l.latencyMs !== 'number';
    });
  }, [filteredNodes, latencies, testingLatency]);

  const domainNodes = useMemo(
    () => filteredNodes.filter((n) => !isIpLiteral(n.server)),
    [filteredNodes],
  );

  const restorableNodes = useMemo(
    () =>
      filteredNodes.filter(
        (n) => isIpLiteral(n.server) && Boolean(n.originalDomain?.trim()),
      ),
    [filteredNodes],
  );

  const entryCandidates = useMemo(() => {
    const activeOut =
      snapshot.outputs.find((o) => o.id === snapshot.activeOutputId) ??
      snapshot.outputs[0];
    const tpl = snapshot.templates.find((t) => t.id === activeOut?.templateId);
    const groups =
      activeOut?.groupMode === 'board'
        ? activeOut.customGroups
        : tpl?.proxyGroups ?? [];
    const set = new Set<string>([
      ...groups.map((g) => g.name),
      ...nodes.map((n) => n.name),
    ]);
    return Array.from(set);
  }, [snapshot.outputs, snapshot.activeOutputId, snapshot.templates, nodes]);

  const canReorderRows =
    searchQuery.trim() === '' &&
    effectiveProto === '全部' &&
    effectiveTag === '全部' &&
    !onlyConnected &&
    nodeSort === 'default';

  const tagSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const handleTagDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = existingTagList.indexOf(String(active.id));
    const newIdx = existingTagList.indexOf(String(over.id));
    if (oldIdx < 0 || newIdx < 0) return;
    const nextOrder = arrayMove(existingTagList, oldIdx, newIdx);
    void onReorderNodesByTags(nextOrder);
  };

  const toggleSelect = (id: string, shiftKey: boolean) => {
    if (shiftKey && lastClickedIdRef.current) {
      const a = filteredNodes.findIndex((n) => n.id === lastClickedIdRef.current);
      const b = filteredNodes.findIndex((n) => n.id === id);
      if (a >= 0 && b >= 0) {
        const [start, end] = a <= b ? [a, b] : [b, a];
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i += 1) {
            next.add(filteredNodes[i].id);
          }
          return next;
        });
        lastClickedIdRef.current = id;
        return;
      }
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastClickedIdRef.current = id;
  };

  const handleImportPaste = async () => {
    if (!pasteText.trim() || importing) return;
    setImporting(true);
    try {
      const tags = pasteTag
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const ok = await onImportNodesRaw(pasteText, tags);
      if (ok) {
        setPasteText('');
        setImportOpen(false);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleCopyUris = async (targetNodes: ProxyNode[]) => {
    if (targetNodes.length === 0) return;
    const uris = await onExportUris(targetNodes);
    if (uris.length === 0) {
      onNotify('无可导出的 URI 链接', true);
      return;
    }
    try {
      await copyToClipboard(uris.join('\n'));
      onNotify(`已复制 ${uris.length} 条 URI`);
    } catch {
      onNotify('复制失败', true);
    }
  };

  const handleCopyYaml = async (targetNodes: ProxyNode[]) => {
    if (targetNodes.length === 0) return;
    const blocks = targetNodes
      .map((n) => n.rawYaml.trim())
      .filter(Boolean)
      .map((raw) => {
        const lines = raw.split(/\r?\n/);
        return lines
          .map((line, idx) => (idx === 0 ? `  - ${line}` : `    ${line}`))
          .join('\n');
      });
    if (blocks.length === 0) {
      onNotify('无可导出的 YAML', true);
      return;
    }
    try {
      await copyToClipboard(`proxies:\n${blocks.join('\n')}\n`);
      onNotify(`已复制 ${blocks.length} 个节点 YAML`);
    } catch {
      onNotify('复制失败', true);
    }
  };

  const copyEgressIp = async (ip: string) => {
    try {
      await copyToClipboard(ip);
      onNotify(`已复制 ${ip}`);
    } catch {
      onNotify('复制失败', true);
    }
  };

  const selectedDomainIds = selectedNodes
    .filter((n) => !isIpLiteral(n.server))
    .map((n) => n.id);
  const selectedRestorableIds = selectedNodes
    .filter((n) => isIpLiteral(n.server) && Boolean(n.originalDomain?.trim()))
    .map((n) => n.id);

  const handleToggleDrawerTab = (tab: 'paste' | 'subs') => {
    if (importOpen && importTab === tab) {
      setImportOpen(false);
    } else {
      setImportTab(tab);
      setImportOpen(true);
    }
  };

  const handleLoadImportFile = async (file: File | undefined | null) => {
    if (!file) return;
    const content = await file.text();
    setPasteText(content);
    const stem = file.name.replace(/\.(ya?ml|conf|txt)$/i, '').trim();
    if (stem && (!pasteTag.trim() || pasteTag === '手动输入')) {
      setPasteTag(stem);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Collapsible Import & External Subscriptions Card */}
      <div className="cb-card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleToggleDrawerTab('paste')}
              className={`h-10 px-4 text-[14px] font-semibold inline-flex items-center gap-1.5 rounded-xl transition-colors cb-btn-primary ${
                importOpen && importTab === 'paste'
                  ? 'ring-2 ring-accent/35'
                  : ''
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>导入节点</span>
            </button>
            <button
              type="button"
              onClick={() => handleToggleDrawerTab('subs')}
              className={`h-10 px-4 rounded-xl border text-[14px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                importOpen && importTab === 'subs'
                  ? 'cb-badge-jade font-semibold'
                  : 'cb-btn-secondary'
              }`}
            >
              <CloudDownload className="w-4 h-4" />
              <span>外部订阅 ({subs.length})</span>
            </button>
          </div>

          {importOpen && (
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="h-9 px-3 cb-btn-ghost text-[13.5px] inline-flex items-center gap-1 shrink-0"
            >
              <span>收起</span>
              <ChevronUp className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="cb-collapse-grid" data-open={importOpen ? 'true' : 'false'}>
          <div className="cb-collapse-inner">
          <div className="px-4 pb-4 pt-3 border-t border-line space-y-3 bg-panel">
            {importTab === 'paste' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[13.5px] font-semibold text-ink">
                    粘贴节点 / YAML
                  </span>
                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".yaml,.yml,.conf,.txt,text/yaml,application/x-yaml,text/plain"
                      onChange={(e) => {
                        void handleLoadImportFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                    >
                      <FileUp className="w-4 h-4 text-accent" />
                      <span>选择文件</span>
                    </button>
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="粘贴 URI 节点链接（每行一条）、Base64 订阅内容或 Clash YAML proxies 片段..."
                  className="w-full p-3.5 cb-input font-mono text-[13px] resize-y"
                />
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[200px]">
                    <span className="text-[13.5px] text-muted shrink-0">标签</span>
                    <input
                      type="text"
                      value={pasteTag}
                      onChange={(e) => setPasteTag(e.target.value)}
                      placeholder="手动输入"
                      className="h-9 w-48 px-3 cb-input text-[13.5px]"
                    />
                    {existingTagList.slice(0, 6).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setPasteTag(t)}
                        className="px-2.5 py-1 rounded-lg bg-surface border border-line text-[12.5px] text-muted hover:text-accentInk hover:border-accent/40"
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!pasteText.trim() || importing}
                    onClick={() => void handleImportPaste()}
                    className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
                  >
                    {importing ? '解析中...' : '保存入库'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[13.5px] font-semibold text-ink">
                    外部订阅源 ({subs.length})
                  </span>
                  <div className="flex items-center gap-2">
                    {subs.length > 0 && (
                      <button
                        type="button"
                        disabled={refreshingSubId !== null}
                        onClick={async () => {
                          setRefreshingSubId('all');
                          try {
                            await onRefreshAllExternalSubs();
                          } finally {
                            setRefreshingSubId(null);
                          }
                        }}
                        className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${refreshingSubId === 'all' ? 'animate-spin' : ''}`}
                        />
                        <span>全部更新</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSubModalTarget({ open: true, sub: null })}
                      className="h-9 px-3.5 cb-btn-primary text-[13px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>添加订阅</span>
                    </button>
                  </div>
                </div>

                {subs.length === 0 ? (
                  <div className="py-6 text-center text-[13.5px] text-muted">
                    暂无外部订阅源
                  </div>
                ) : (
                  <div className="space-y-2">
                    {subs.map((sub) => {
                      const quota = formatSubscriptionUserinfo(sub.userinfo);
                      return (
                        <div
                          key={sub.id}
                          className="bg-surface border border-line rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[14.5px] font-semibold text-ink truncate">
                                {sub.name}
                              </span>
                              <span className="px-2 py-0.5 rounded-md cb-badge-jade font-mono text-[12px] font-medium">
                                {sub.nodeCount} 节点
                              </span>
                              {sub.tag && (
                                <span className="px-2 py-0.5 rounded-md bg-soft border border-line text-muted text-[12px]">
                                  {sub.tag}
                                </span>
                              )}
                              {quota && (
                                <span
                                  className={`px-2 py-0.5 rounded-md font-mono text-[12px] ${
                                    quota.expired
                                      ? 'cb-badge-rose'
                                      : 'bg-panel border border-line text-muted'
                                  }`}
                                >
                                  {quota.text}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[12.5px] text-subtle truncate">
                              {sub.url}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[12.5px] text-subtle hidden sm:inline mr-1">
                              {formatTimestamp(sub.lastUpdatedAt)}
                            </span>
                            <button
                              type="button"
                              disabled={refreshingSubId !== null}
                              title="刷新订阅"
                              onClick={async () => {
                                setRefreshingSubId(sub.id);
                                try {
                                  await onRefreshExternalSub(sub.id);
                                } finally {
                                  setRefreshingSubId(null);
                                }
                              }}
                              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-accent hover:bg-accentSoft transition-colors disabled:opacity-45"
                            >
                              <RefreshCw
                                className={`w-4 h-4 ${
                                  refreshingSubId === sub.id || refreshingSubId === 'all'
                                    ? 'animate-spin'
                                    : ''
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              title="编辑"
                              onClick={() => setSubModalTarget({ open: true, sub })}
                              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-muted hover:text-ink hover:bg-soft"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              title="删除"
                              onClick={() => {
                                setDeleteSubRemoveNodes(true);
                                setDeletingSub(sub);
                              }}
                              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          </div>
        </div>
      </div>

      {/* Filter & Speedtest Toolbar */}
      <div className="cb-card p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:flex-1 sm:min-w-[240px]">
            <Search className="w-4 h-4 text-subtle absolute left-3.5 inset-y-0 my-auto pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(PAGE_STEP);
              }}
              placeholder="搜索节点名称、服务器地址或标签..."
              className="w-full h-10 pl-10 pr-8 cb-input text-[14px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 inset-y-0 my-auto text-subtle hover:text-ink"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <SpeedtestModePill
            mode={speedtestMode}
            onChange={onChangeSpeedtestMode}
          />

          {testingLatency ? (
            <button
              type="button"
              onClick={() => void onCancelSpeedtest()}
              className="h-10 px-4 rounded-xl cb-badge-rose text-[13.5px] font-semibold font-mono tabular-nums inline-flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>
                停止{' '}
                {latencyProgress
                  ? `${latencyProgress.done}/${latencyProgress.total}`
                  : ''}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={filteredNodes.length === 0}
              onClick={() =>
                void onTestNodes(
                  selectedNodes.length > 0 ? selectedNodes : filteredNodes,
                )
              }
              className="h-10 px-4 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
            >
              <Gauge className="w-4 h-4 text-accent" />
              <span>
                {selectedNodes.length > 0
                  ? `测速已选 (${selectedNodes.length})`
                  : '一键测速'}
              </span>
            </button>
          )}

          <SpeedtestSettingsPopover
            mode={speedtestMode}
            settings={speedtestSettings}
            onChange={onChangeSpeedtestSettings}
          />

          <button
            type="button"
            onClick={() => setNodeSort((s) => nextSortMode(s))}
            className={`h-10 px-3.5 rounded-xl border text-[13.5px] font-medium inline-flex items-center gap-1.5 transition-colors ${
              nodeSort !== 'default' ? 'cb-badge-jade' : 'cb-btn-secondary'
            }`}
          >
            <ArrowUpDown className="w-4 h-4" />
            <span>{sortModeLabel(nodeSort)}</span>
          </button>
        </div>

        {/* Protocol Pills with Counts */}
        {nodes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setProtoFilter('全部')}
              className={`px-3 py-1.5 rounded-xl border text-[13px] transition-colors ${
                effectiveProto === '全部'
                  ? 'cb-badge-jade font-semibold'
                  : 'bg-panel border-line text-muted hover:text-ink'
              }`}
            >
              全部 <span className="font-mono text-[12px]">({nodes.length})</span>
            </button>
            {protoCounts.map(([proto, cnt]) => (
              <button
                key={proto}
                type="button"
                onClick={() => setProtoFilter(proto)}
                className={`px-3 py-1.5 rounded-xl border text-[13px] font-mono transition-colors ${
                  effectiveProto === proto
                    ? 'cb-badge-jade font-semibold'
                    : 'bg-panel border-line text-muted hover:text-ink'
                }`}
              >
                {proto} <span className="text-[12px]">({cnt})</span>
              </button>
            ))}

            <div className="ml-auto flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setOnlyConnected((v) => !v)}
                className={`h-9 px-3 rounded-xl border text-[13px] font-medium transition-colors ${
                  onlyConnected
                    ? 'cb-badge-emerald font-semibold'
                    : 'bg-panel border-line text-muted hover:text-ink'
                }`}
              >
                仅已连通
              </button>

              {filteredNodes.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds((prev) => {
                      const allSel = filteredNodes.every((n) => prev.has(n.id));
                      const next = new Set(prev);
                      if (allSel) filteredNodes.forEach((n) => next.delete(n.id));
                      else filteredNodes.forEach((n) => next.add(n.id));
                      return next;
                    })
                  }
                  className="h-9 px-3 rounded-lg text-[13px] font-medium text-accent hover:bg-accentSoft"
                >
                  {filteredNodes.every((n) => selectedIds.has(n.id))
                    ? `取消全选 (${filteredNodes.length})`
                    : `全选当前 (${filteredNodes.length})`}
                </button>
              )}

              {!testingLatency && failedFilteredNodes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCleanTimeout(true)}
                  className="h-9 px-3 rounded-lg text-[13px] font-medium text-danger hover:bg-dangerSoft"
                >
                  清理超时 ({failedFilteredNodes.length})
                </button>
              )}

              {domainNodes.length > 0 && (
                <button
                  type="button"
                  disabled={bulkIpBusy}
                  onClick={async () => {
                    setBulkIpBusy(true);
                    try {
                      await onConvertDomainToIp(domainNodes.map((n) => n.id));
                    } finally {
                      setBulkIpBusy(false);
                    }
                  }}
                  className="h-9 px-3 rounded-xl border border-line bg-surface hover:bg-panel text-[13px] font-medium text-ink inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Globe className={`w-3.5 h-3.5 text-accent ${bulkIpBusy ? 'animate-spin' : ''}`} />
                  <span>{bulkIpBusy ? '解析中...' : `转IP (${domainNodes.length})`}</span>
                </button>
              )}

              {restorableNodes.length > 0 && (
                <button
                  type="button"
                  disabled={bulkIpBusy}
                  onClick={async () => {
                    setBulkIpBusy(true);
                    try {
                      await onRestoreDomain(restorableNodes.map((n) => n.id));
                    } finally {
                      setBulkIpBusy(false);
                    }
                  }}
                  className="h-9 px-3 rounded-xl border border-line bg-surface hover:bg-panel text-[13px] font-medium text-sky-700 dark:text-sky-300 inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>恢复域名 ({restorableNodes.length})</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Draggable Tag Filter Pills */}
        {orderedTagsWithCount.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setTagFilter('全部')}
              className={`px-3 py-1.5 rounded-xl border text-[13px] transition-colors ${
                effectiveTag === '全部'
                  ? 'cb-badge-jade font-semibold'
                  : 'bg-panel border-line text-muted hover:text-ink'
              }`}
            >
              全部标签
            </button>
            <DndContext
              sensors={tagSensors}
              collisionDetection={closestCenter}
              onDragEnd={handleTagDragEnd}
            >
              <SortableContext
                items={existingTagList}
                strategy={horizontalListSortingStrategy}
              >
                {orderedTagsWithCount.map(({ tag, count }) => (
                  <SortableTagChip
                    key={tag}
                    tag={tag}
                    count={count}
                    selected={effectiveTag === tag}
                    onSelect={() => setTagFilter(tag)}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
        )}
      </div>

      {/* Node Table */}
      {nodes.length === 0 ? (
        <div className="cb-card p-12 text-center space-y-4">
          <div className="text-[15.5px] font-semibold text-ink">
            节点库为空
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setImportTab('paste');
                setImportOpen(true);
              }}
              className="h-10 px-5 cb-btn-primary text-[14px] font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>导入节点</span>
            </button>
            <button
              type="button"
              onClick={() => setSubModalTarget({ open: true, sub: null })}
              className="h-10 px-5 cb-btn-secondary text-[14px] font-medium inline-flex items-center gap-1.5"
            >
              <CloudDownload className="w-4 h-4 text-accent" />
              <span>添加外部订阅</span>
            </button>
          </div>
        </div>
      ) : filteredNodes.length === 0 ? (
        <div className="cb-card p-10 text-center text-[14.5px] text-muted">
          无匹配节点
        </div>
      ) : (
        <div className={selectedNodes.length > 0 ? 'pb-20 space-y-2.5' : 'space-y-2.5'}>
          <NodeTable
            nodes={filteredNodes.slice(0, visibleLimit)}
            canReorder={canReorderRows}
            selectedIds={selectedIds}
            latencies={latencies}
            onToggleSelect={toggleSelect}
            onReorderNodes={async (ids) => {
              await onReorderNodes(ids);
            }}
            onRenameNode={onRenameNode}
            onTestNodes={async (list, mode) => {
              await onTestNodes(list, mode);
            }}
            onCopyIp={(ip) => void copyEgressIp(ip)}
            onConvertToIp={async (ids) => {
              await onConvertDomainToIp(ids);
            }}
            onRestoreDomain={async (ids) => {
              await onRestoreDomain(ids);
            }}
            onBindRelay={(node) => setRelayTargetNodes([node])}
            onEditNode={(node) => setEditingNode(node)}
            onCopyUri={async (node) => {
              await handleCopyUris([node]);
            }}
            onDeleteNode={(node) => setDeletingNode(node)}
          />

          {filteredNodes.length > visibleLimit && (
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + PAGE_STEP)}
                className="flex-1 h-10 cb-btn-secondary text-[13.5px] font-medium text-accent"
              >
                加载更多（{visibleLimit} / {filteredNodes.length}）
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(filteredNodes.length)}
                className="h-10 px-5 cb-btn-secondary text-[13.5px] font-medium"
              >
                显示全部
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sticky Bottom Batch Action Bar */}
      {selectedNodes.length > 0 && (
        <div className="cb-toast-in sticky bottom-2 md:bottom-4 z-20 cb-popover border-accent/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <span className="text-[14px] font-semibold text-ink tabular-nums">
              已选 {selectedNodes.length} 个
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set());
                setConfirmBatchDelete(false);
              }}
              className="text-[13px] font-medium text-muted hover:text-ink"
            >
              清空
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={testingLatency}
              onClick={() => void onTestNodes(selectedNodes)}
              className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1"
            >
              <Gauge className="w-3.5 h-3.5 text-accent" />
              <span>测速已选</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyUris(selectedNodes)}
              className="h-9 px-3 cb-btn-secondary text-[13px] font-medium"
            >
              导出 URI
            </button>
            <button
              type="button"
              onClick={() => void handleCopyYaml(selectedNodes)}
              className="h-9 px-3 cb-btn-secondary text-[13px] font-medium"
            >
              导出 YAML
            </button>
            <button
              type="button"
              onClick={() => setShowBatchTag(true)}
              className="h-9 px-3 rounded-xl cb-badge-jade text-[13px] font-medium"
            >
              批量标签
            </button>
            <button
              type="button"
              onClick={() => setShowBatchRename(true)}
              className="h-9 px-3 cb-btn-secondary text-[13px] font-medium"
            >
              批量改名
            </button>
            {selectedDomainIds.length > 0 && (
              <button
                type="button"
                onClick={() => void onConvertDomainToIp(selectedDomainIds)}
                className="h-9 px-3 rounded-xl cb-badge-emerald text-[13px] font-medium"
              >
                转IP ({selectedDomainIds.length})
              </button>
            )}
            {selectedRestorableIds.length > 0 && (
              <button
                type="button"
                onClick={() => void onRestoreDomain(selectedRestorableIds)}
                className="h-9 px-3 rounded-xl cb-badge-ice text-[13px] font-medium"
              >
                恢复域名 ({selectedRestorableIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setRelayTargetNodes(selectedNodes)}
              className="h-9 px-3 rounded-xl cb-badge-amber text-[13px] font-medium"
            >
              绑中转
            </button>
            {confirmBatchDelete ? (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    const ids = selectedNodes.map((n) => n.id);
                    setConfirmBatchDelete(false);
                    const ok = await onDeleteNodes(ids);
                    if (ok) setSelectedIds(new Set());
                  }}
                  className="h-9 px-3.5 rounded-xl bg-rose-600 text-white text-[13px] font-semibold"
                >
                  确认删除 ({selectedNodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBatchDelete(false)}
                  className="h-9 px-3 cb-btn-secondary text-[13px]"
                >
                  取消
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmBatchDelete(true)}
                className="h-9 px-3 rounded-xl cb-badge-rose text-[13px] font-medium"
              >
                删除
              </button>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {editingNode && (
        <EditNodeModal
          node={editingNode}
          entryCandidates={entryCandidates}
          latency={latencies[editingNode.id]}
          onTestLatency={() => void onTestNodes([editingNode])}
          onTestSpeed={() => void onTestNodes([editingNode], 'full')}
          onCopyUri={() => void handleCopyUris([editingNode])}
          onConvertToIp={async (ip) => {
            const ok = await onConvertDomainToIp([editingNode.id], ip);
            if (ok) setEditingNode(null);
          }}
          onRestoreToDomain={async () => {
            const ok = await onRestoreDomain([editingNode.id]);
            if (ok) setEditingNode(null);
          }}
          onClose={() => setEditingNode(null)}
          onSave={onUpdateNode}
        />
      )}

      {relayTargetNodes && (
        <BindRelayModal
          selectedNodes={relayTargetNodes}
          entryCandidates={entryCandidates}
          onClose={() => setRelayTargetNodes(null)}
          onConfirm={(entry) =>
            onBatchBindRelay(
              relayTargetNodes.map((n) => n.id),
              entry,
            )
          }
        />
      )}

      {showBatchTag && (
        <BatchTagModal
          count={selectedNodes.length}
          existingTags={existingTagList}
          onClose={() => setShowBatchTag(false)}
          onConfirm={(tags, mode) =>
            onBatchTagNodes(
              selectedNodes.map((n) => n.id),
              tags,
              mode,
            )
          }
        />
      )}

      {showBatchRename && (
        <BatchRenameModal
          count={selectedNodes.length}
          onClose={() => setShowBatchRename(false)}
          onConfirm={(prefix, findText, replaceText) =>
            onBatchRenameNodes(
              selectedNodes.map((n) => n.id),
              prefix,
              findText,
              replaceText,
            )
          }
        />
      )}

      {subModalTarget.open && (
        <ExternalSubModal
          initial={subModalTarget.sub}
          onClose={() => setSubModalTarget({ open: false, sub: null })}
          onSave={onUpsertExternalSub}
        />
      )}

      {deletingSub && (
        <ModalShell
          title="删除外部订阅"
          onClose={() => setDeletingSub(null)}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <button
                type="button"
                onClick={() => setDeletingSub(null)}
                className="h-9 px-4 cb-btn-ghost text-[13px] font-medium"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = deletingSub;
                  setDeletingSub(null);
                  await onDeleteExternalSub(target.id, deleteSubRemoveNodes);
                }}
                className="h-9 px-4 rounded-lg bg-rose-600 text-white text-[13px] font-medium"
              >
                删除
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="text-[13px] text-ink">
              确定删除订阅「{deletingSub.name}」？
            </div>
            <label className="flex items-center justify-between px-3 py-2 cb-panel cursor-pointer">
              <span className="text-[12.5px] text-ink">同时删除该订阅节点</span>
              <input
                type="checkbox"
                checked={deleteSubRemoveNodes}
                onChange={(e) => setDeleteSubRemoveNodes(e.target.checked)}
                className="w-4 h-4"
              />
            </label>
          </div>
        </ModalShell>
      )}

      {deletingNode && (
        <ModalShell
          title="删除节点"
          onClose={() => setDeletingNode(null)}
          disabled={deletingBusy}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingNode(null)}
                className="h-9 px-4 cb-btn-ghost text-[13px] font-medium"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={async () => {
                  const target = deletingNode;
                  setDeletingBusy(true);
                  try {
                    const ok = await onDeleteNodes([target.id]);
                    if (ok) setDeletingNode(null);
                  } finally {
                    setDeletingBusy(false);
                  }
                }}
                className="h-9 px-4 rounded-lg bg-rose-600 text-white text-[13px] font-medium disabled:opacity-50"
              >
                {deletingBusy ? '删除中...' : '删除'}
              </button>
            </>
          }
        >
          <div className="text-[13.5px] text-ink break-all">
            确定删除节点「{deletingNode.name}」？
          </div>
        </ModalShell>
      )}

      {showCleanTimeout && (
        <ModalShell
          title="清理超时节点"
          onClose={() => setShowCleanTimeout(false)}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <button
                type="button"
                onClick={() => setShowCleanTimeout(false)}
                className="h-9 px-4 cb-btn-ghost text-[13px] font-medium"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ids = failedFilteredNodes.map((n) => n.id);
                  setShowCleanTimeout(false);
                  await onDeleteNodes(ids);
                }}
                className="h-9 px-4 rounded-lg bg-rose-600 text-white text-[13px] font-medium"
              >
                清理 ({failedFilteredNodes.length})
              </button>
            </>
          }
        >
          <div className="text-[13px] text-ink">
            确定从节点库移除 {failedFilteredNodes.length} 个超时节点？
          </div>
        </ModalShell>
      )}
    </div>
  );
};
