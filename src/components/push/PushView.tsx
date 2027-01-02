import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, RefreshCw, Search, Send, Trash2, X } from 'lucide-react';
import { authApi } from '../../authApi';
import { formatError } from '../../api';
import { SpotlightCard } from '../common/Motion';
import type { AuthUser, PushInboxItem, WorkspaceSnapshot } from '../../types';

function formatPushTime(ms: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface PushViewProps {
  user: AuthUser;
  globalPushEnabled: boolean;
  snapshot: WorkspaceSnapshot;
  inbox: PushInboxItem[];
  onRefreshInbox: () => Promise<void>;
  onSnapshotUpdated: (next: WorkspaceSnapshot) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const PushView: React.FC<PushViewProps> = ({
  user,
  globalPushEnabled,
  snapshot,
  inbox,
  onRefreshInbox,
  onSnapshotUpdated,
  onNotify,
}) => {
  const [toUsername, setToUsername] = useState('');
  const [kind, setKind] = useState<'output' | 'nodes'>('output');
  const [selectedOutputId, setSelectedOutputId] = useState(
    snapshot.activeOutputId || snapshot.outputs[0]?.id || '',
  );
  const [includeNodes, setIncludeNodes] = useState(true);
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
  const [nodeSearch, setNodeSearch] = useState('');
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDismissId, setConfirmDismissId] = useState<string | null>(null);

  useEffect(() => {
    if (
      !selectedOutputId ||
      !snapshot.outputs.some((o) => o.id === selectedOutputId)
    ) {
      setSelectedOutputId(snapshot.activeOutputId || snapshot.outputs[0]?.id || '');
    }
  }, [selectedOutputId, snapshot.activeOutputId, snapshot.outputs]);

  const canSend = globalPushEnabled && user.canPush;
  const filteredNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return snapshot.nodes;
    return snapshot.nodes.filter((n) =>
      `${n.name} ${n.type} ${n.tags.join(' ')}`.toLowerCase().includes(q),
    );
  }, [snapshot.nodes, nodeSearch]);

  const allNodesSelected = useMemo(
    () =>
      filteredNodes.length > 0 &&
      filteredNodes.every((n) => selectedNodeIds.has(n.id)),
    [filteredNodes, selectedNodeIds],
  );

  const toggleNode = (id: string) => {
    setSelectedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend || sending || !toUsername.trim()) return;
    setSending(true);
    try {
      await authApi.sendPush({
        toUsername: toUsername.trim(),
        kind,
        outputId: kind === 'output' ? selectedOutputId : undefined,
        includeNodes: kind === 'output' ? includeNodes : undefined,
        nodeIds: kind === 'nodes' ? Array.from(selectedNodeIds) : undefined,
      });
      onNotify('已发送');
      setToUsername('');
    } catch (err) {
      onNotify(formatError(err), true);
    } finally {
      setSending(false);
    }
  };

  const handleImport = async (itemId: string) => {
    setBusyId(itemId);
    try {
      const res = await authApi.importInboxItem(itemId);
      onSnapshotUpdated(res.snapshot);
      await onRefreshInbox();
      onNotify('已导入');
    } catch (err) {
      onNotify(formatError(err), true);
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (itemId: string) => {
    setBusyId(itemId);
    try {
      await authApi.dismissInboxItem(itemId);
      await onRefreshInbox();
      onNotify('已删除');
    } catch (err) {
      onNotify(formatError(err), true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Send card */}
      <SpotlightCard staggerIndex={0} className="cb-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-ink">发送</h2>
          {!globalPushEnabled ? (
            <span className="px-2.5 py-0.5 rounded-md cb-badge-rose text-[12.5px] font-medium">
              已关闭
            </span>
          ) : !user.canPush ? (
            <span className="px-2.5 py-0.5 rounded-md cb-badge-amber text-[12.5px] font-medium">
              未开启权限
            </span>
          ) : null}
        </div>

        <form onSubmit={handleSend} className="space-y-3.5">
          <div>
            <label className="block text-[13px] font-medium text-muted mb-1.5">
              接收用户名
            </label>
            <input
              type="text"
              disabled={!canSend}
              value={toUsername}
              onChange={(e) => setToUsername(e.target.value)}
              placeholder="输入对方用户名"
              className="cb-input w-full h-10 px-3.5 text-[14px] disabled:opacity-50"
            />
          </div>

          <div className="cb-pill-group">
            <button
              type="button"
              onClick={() => setKind('output')}
              className={`cb-pill-tab px-4 py-1.5 text-[13.5px] ${
                kind === 'output' ? 'cb-pill-tab-active' : ''
              }`}
            >
              配置
            </button>
            <button
              type="button"
              onClick={() => setKind('nodes')}
              className={`cb-pill-tab px-4 py-1.5 text-[13.5px] ${
                kind === 'nodes' ? 'cb-pill-tab-active' : ''
              }`}
            >
              节点
            </button>
          </div>

          {kind === 'output' ? (
            <div className="space-y-3">
              <select
                disabled={!canSend}
                value={selectedOutputId}
                onChange={(e) => setSelectedOutputId(e.target.value)}
                className="cb-input w-full h-10 px-3 text-[14px] disabled:opacity-50"
              >
                {snapshot.outputs.map((out) => (
                  <option key={out.id} value={out.id}>
                    {out.name} ({snapshot.compiledNodeCounts[out.id] ?? 0})
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-2.5 text-[14px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canSend}
                  checked={includeNodes}
                  onChange={(e) => setIncludeNodes(e.target.checked)}
                  className="w-[18px] h-[18px] accent-accent"
                />
                <span>同时包含节点</span>
              </label>
            </div>
          ) : (
            <div className="cb-panel p-3 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={nodeSearch}
                  onChange={(e) => setNodeSearch(e.target.value)}
                  placeholder="搜索节点"
                  className="cb-input w-full h-9 pl-9 pr-8 text-[13.5px]"
                />
                {nodeSearch && (
                  <button
                    type="button"
                    onClick={() => setNodeSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle hover:text-ink"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between px-1">
                <span className="text-[13px] text-muted">
                  已选 {selectedNodeIds.size}/{snapshot.nodes.length}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedNodeIds((prev) => {
                      const next = new Set(prev);
                      if (allNodesSelected) {
                        filteredNodes.forEach((n) => next.delete(n.id));
                      } else {
                        filteredNodes.forEach((n) => next.add(n.id));
                      }
                      return next;
                    })
                  }
                  className="text-[13px] text-accent font-semibold"
                >
                  {allNodesSelected ? '取消当前' : '全选当前'}
                </button>
              </div>
              <div className="max-h-[340px] overflow-y-auto space-y-1 pr-0.5">
                {filteredNodes.length === 0 ? (
                  <div className="py-6 text-center text-[13.5px] text-subtle">
                    {snapshot.nodes.length === 0 ? '暂无节点' : '无匹配节点'}
                  </div>
                ) : (
                  filteredNodes.map((node) => (
                    <label
                      key={node.id}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-soft/60 cursor-pointer text-[13.5px]"
                    >
                      <input
                        type="checkbox"
                        checked={selectedNodeIds.has(node.id)}
                        onChange={() => toggleNode(node.id)}
                        className="w-[18px] h-[18px] accent-accent shrink-0"
                      />
                      <span className="truncate flex-1">{node.name}</span>
                      <span className="text-[12px] font-mono text-subtle shrink-0">
                        {node.type}
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={
              !canSend ||
              sending ||
              !toUsername.trim() ||
              (kind === 'output' ? !selectedOutputId : selectedNodeIds.size === 0)
            }
            className="w-full h-10 cb-btn-primary text-[14px] font-semibold inline-flex items-center justify-center gap-2"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>发送</span>
          </button>
        </form>
      </SpotlightCard>

      {/* Inbox card */}
      <SpotlightCard staggerIndex={1} className="cb-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-ink">
            收件箱 ({inbox.length})
          </h2>
          <button
            type="button"
            onClick={() => void onRefreshInbox()}
            className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            <span>刷新</span>
          </button>
        </div>

        {inbox.length === 0 ? (
          <div className="cb-panel py-12 text-center text-[14px] text-subtle">
            暂无内容
          </div>
        ) : (
          <div className="space-y-2.5">
            {inbox.map((item) => (
              <div key={item.id} className="cb-panel p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded-md cb-badge-jade text-[12px] font-medium shrink-0">
                      {item.hasOutput ? '配置' : '节点'}
                    </span>
                    <span className="text-[14.5px] font-semibold text-ink truncate">
                      {item.title}
                    </span>
                  </div>
                  <div className="text-[13px] text-subtle mt-1">
                    来自 {item.fromUsername} · {item.nodeCount} 节点
                    {item.createdAt ? ` · ${formatPushTime(item.createdAt)}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {confirmDismissId === item.id ? (
                    <>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => {
                          setConfirmDismissId(null);
                          void handleDismiss(item.id);
                        }}
                        className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px] font-medium"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDismissId(null)}
                        className="h-9 px-3 cb-btn-secondary text-[13px]"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleImport(item.id)}
                        className="h-9 px-3.5 cb-btn-primary text-[13px] font-semibold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" />
                        <span>导入</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => setConfirmDismissId(item.id)}
                        title="删除"
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </SpotlightCard>
    </div>
  );
};
