import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  formatHostPort,
  type LatencyState,
  type NodeSelectionMode,
  type ProxyNode,
} from '../../../types';
import { shortErrorLabel } from '../../common/SpeedtestBar';

const NODE_PICK_GRID =
  'grid grid-cols-[20px_76px_minmax(160px,1.4fr)_110px_minmax(170px,1fr)_90px] items-center gap-3';

export interface StepNodesPanelProps {
  allNodes: ProxyNode[];
  eligibleNodes: ProxyNode[];
  latencies: Record<string, LatencyState>;
  mode: NodeSelectionMode;
  selectedTags: string[];
  selectedNodeIds: string[];
  onChangeMode: (mode: NodeSelectionMode) => void;
  onChangeSelectedTags: (next: string[]) => void;
  onChangeSelectedNodeIds: (next: string[]) => void;
}

export const StepNodesPanel: React.FC<StepNodesPanelProps> = ({
  allNodes,
  eligibleNodes,
  latencies,
  mode,
  selectedTags,
  selectedNodeIds,
  onChangeMode,
  onChangeSelectedTags,
  onChangeSelectedNodeIds,
}) => {
  const [search, setSearch] = useState('');
  const [protoFilter, setProtoFilter] = useState('全部');
  const [tagFilter, setTagFilter] = useState('全部');
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [onlySelected, setOnlySelected] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of allNodes) {
      for (const t of n.tags) {
        const clean = t.trim();
        if (clean) map.set(clean, (map.get(clean) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allNodes]);

  const protoCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of allNodes) {
      const key = n.type.toUpperCase();
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [allNodes]);

  const protocols = useMemo(
    () => ['全部', ...protoCounts.map(([p]) => p).sort()],
    [protoCounts],
  );

  const isNodePicked = (n: ProxyNode) =>
    selectedNodeIds.includes(n.id) || selectedNodeIds.includes(n.name);

  const filteredPoolNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allNodes.filter((n) => {
      if (protoFilter !== '全部' && n.type.toUpperCase() !== protoFilter) {
        return false;
      }
      if (tagFilter !== '全部' && !n.tags.includes(tagFilter)) return false;
      if (onlySelected && !isNodePicked(n)) return false;
      if (onlyConnected) {
        const st = latencies[n.id];
        if (!st || st.testing || typeof st.latencyMs !== 'number') return false;
      }
      if (q) {
        const hay = `${n.name} ${n.server} ${n.type} ${n.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allNodes, protoFilter, tagFilter, onlyConnected, onlySelected, selectedNodeIds, latencies, search]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-3.5 md:p-5 gap-3.5 bg-transparent">
      <div className="cb-card px-4 py-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 shrink-0">
        <div className="grid grid-cols-3 sm:inline-flex p-1 rounded-xl bg-soft border border-line gap-1 sm:gap-0">
          {(
            [
              { key: 'all', label: `全部 (${allNodes.length})` },
              { key: 'tags', label: '按标签' },
              { key: 'manual', label: '手动勾选' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onChangeMode(item.key)}
              className={`h-8 sm:h-8 px-2.5 sm:px-4 rounded-lg text-[13.5px] font-medium transition-colors truncate ${
                mode === item.key
                  ? 'bg-surface shadow-sm border border-line text-accentInk font-semibold'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <span className="text-[14px] font-semibold text-accentInk tabular-nums">
          已选 {eligibleNodes.length} 个节点
        </span>
      </div>

      {mode === 'all' && (
        <div className="cb-card p-6 space-y-4">
          <div className="text-[15px] font-semibold text-ink text-center">
            已包含全部 {allNodes.length} 个节点
          </div>
          {protoCounts.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {protoCounts.map(([proto, cnt]) => (
                <span
                  key={proto}
                  className="px-3 py-1.5 rounded-lg bg-panel border border-line font-mono text-[13px] font-medium text-muted"
                >
                  {proto} · {cnt}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {mode === 'tags' && (
        <div className="cb-card p-4 overflow-y-auto flex-1">
          {tagCounts.length === 0 ? (
            <div className="py-12 text-center text-[14px] text-subtle">
              暂无节点标签
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {tagCounts.map(([tag, cnt]) => {
                const checked = selectedTags.includes(tag);
                return (
                  <label
                    key={tag}
                    className={`flex items-center justify-between px-3.5 py-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-accentSoft border-accent text-accentInk'
                        : 'bg-panel border-line text-ink hover:border-lineStrong'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 text-[14px] font-medium truncate">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          onChangeSelectedTags(
                            selectedTags.includes(tag)
                              ? selectedTags.filter((t) => t !== tag)
                              : [...selectedTags, tag],
                          )
                        }
                        className="w-[18px] h-[18px] accent-accent shrink-0"
                      />
                      <span className="truncate">{tag}</span>
                    </span>
                    <span className="font-mono text-[13px] text-subtle shrink-0 ml-2">
                      {cnt}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {mode === 'manual' && (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
          <div className="cb-card px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0 w-full sm:w-auto">
              <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-[300px]">
                <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索节点"
                  className="cb-input w-full h-10 pl-9 pr-8 text-[14px]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle hover:text-ink"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <select
                value={protoFilter}
                onChange={(e) => setProtoFilter(e.target.value)}
                className="cb-input h-9 px-2.5 text-[13.5px] flex-1 sm:flex-initial min-w-[108px]"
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
                className="cb-input h-9 px-2.5 text-[13.5px] flex-1 sm:flex-initial min-w-[108px]"
              >
                <option value="全部">全部标签</option>
                {tagCounts.map(([t]) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setOnlyConnected((v) => !v)}
                className={`h-9 px-3 rounded-xl border text-[13px] font-medium transition-colors shrink-0 ${
                  onlyConnected
                    ? 'cb-badge-emerald font-semibold'
                    : 'bg-panel border-line text-muted hover:text-ink'
                }`}
              >
                仅已连通
              </button>
              <button
                type="button"
                onClick={() => setOnlySelected((v) => !v)}
                className={`h-9 px-3 rounded-xl border text-[13px] font-medium transition-colors shrink-0 ${
                  onlySelected
                    ? 'cb-badge-jade font-semibold'
                    : 'bg-panel border-line text-muted hover:text-ink'
                }`}
              >
                仅看已选
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={() => {
                  const next = new Set(selectedNodeIds);
                  for (const n of filteredPoolNodes) next.add(n.id);
                  onChangeSelectedNodeIds(Array.from(next));
                }}
                className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium"
              >
                全选当前 ({filteredPoolNodes.length})
              </button>
              {selectedNodeIds.length > 0 && (
                confirmClear ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(false);
                        onChangeSelectedNodeIds([]);
                      }}
                      className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px] font-semibold"
                    >
                      确认清空
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="h-9 px-2.5 cb-btn-secondary text-[13px]"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium"
                  >
                    清空
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
            {filteredPoolNodes.length === 0 ? (
              <div className="cb-card py-12 text-center text-[14px] text-subtle">
                无匹配节点
              </div>
            ) : (
              filteredPoolNodes.map((n) => {
                const checked = isNodePicked(n);
                const st = latencies[n.id];
                const latencyBadge = (() => {
                  if (!st) return null;
                  if (typeof st.latencyMs === 'number') {
                    const ms = st.latencyMs;
                    const cls =
                      ms < 150
                        ? 'cb-badge-emerald'
                        : ms < 400
                          ? 'cb-badge-amber'
                          : 'cb-badge-rose';
                    return (
                      <span
                        className={`px-2.5 py-0.5 rounded-lg font-mono tabular-nums text-[12.5px] font-medium shrink-0 ${cls}`}
                      >
                        {ms}ms
                      </span>
                    );
                  }
                  if (st.error) {
                    return (
                      <span className="px-2.5 py-0.5 rounded-lg font-mono text-[12.5px] font-medium cb-badge-rose shrink-0">
                        {shortErrorLabel(st.error)}
                      </span>
                    );
                  }
                  return null;
                })();

                const toggleNode = () =>
                  onChangeSelectedNodeIds(
                    checked
                      ? selectedNodeIds.filter((id) => id !== n.id && id !== n.name)
                      : [...selectedNodeIds, n.id],
                  );

                return (
                  <label
                    key={n.id}
                    className={`block px-4 py-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-accentSoft border-accent'
                        : 'bg-surface border-line hover:border-lineStrong'
                    }`}
                  >
                    {/* Mobile Compact 2-Row Card */}
                    <div className="md:hidden space-y-1.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={toggleNode}
                          className="w-[18px] h-[18px] accent-accent shrink-0"
                        />
                        <span className="px-2 py-0.5 rounded-md bg-soft font-mono text-[11.5px] font-semibold text-muted uppercase shrink-0">
                          {n.type}
                        </span>
                        <span className="text-[14px] font-medium text-ink truncate flex-1 min-w-0">
                          {n.name}
                        </span>
                        {latencyBadge}
                      </div>
                      <div className="pl-7 flex items-center gap-2 min-w-0 text-[12.5px]">
                        {n.tags[0] && (
                          <span className="px-2 py-0.5 rounded-md bg-panel border border-line text-muted shrink-0 max-w-[120px] truncate">
                            {n.tags[0]}
                          </span>
                        )}
                        <span className="font-mono text-subtle truncate min-w-0 flex-1">
                          {formatHostPort(n.server, n.port)}
                        </span>
                      </div>
                    </div>

                    {/* Desktop 6-Column Row */}
                    <div className={`hidden md:grid ${NODE_PICK_GRID.replace(/^grid /, '')}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={toggleNode}
                        className="w-[18px] h-[18px] accent-accent"
                      />
                      <span className="px-2 py-0.5 rounded-md bg-soft text-center font-mono text-[11.5px] font-semibold text-muted uppercase truncate">
                        {n.type}
                      </span>
                      <span className="text-[14px] font-medium text-ink truncate">
                        {n.name}
                      </span>
                      <span className="text-[13px] text-muted truncate">
                        {n.tags[0] || ''}
                      </span>
                      <span className="font-mono text-[13px] text-subtle truncate">
                        {formatHostPort(n.server, n.port)}
                      </span>
                      <div className="flex justify-end">{latencyBadge}</div>
                    </div>
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
