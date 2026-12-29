import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, RefreshCw, Send, Trash2 } from 'lucide-react';
import { authApi } from '../../authApi';
import { formatError } from '../../api';
import type { AuthUser, PushInboxItem, WorkspaceSnapshot } from '../../types';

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
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (
      !selectedOutputId ||
      !snapshot.outputs.some((o) => o.id === selectedOutputId)
    ) {
      setSelectedOutputId(snapshot.activeOutputId || snapshot.outputs[0]?.id || '');
    }
  }, [selectedOutputId, snapshot.activeOutputId, snapshot.outputs]);

  const canSend = globalPushEnabled && user.canPush;
  const allNodesSelected = useMemo(
    () => snapshot.nodes.length > 0 && selectedNodeIds.size === snapshot.nodes.length,
    [snapshot.nodes.length, selectedNodeIds.size],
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
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 md:gap-4">
      {/* Send card */}
      <section className="cb-card p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[14.5px] font-semibold text-[#1B2C2E]">发送</h2>
          {!globalPushEnabled ? (
            <span className="px-2 py-0.5 rounded cb-badge-rose text-[11.5px] font-medium">
              已关闭
            </span>
          ) : !user.canPush ? (
            <span className="px-2 py-0.5 rounded cb-badge-amber text-[11.5px] font-medium">
              未开启权限
            </span>
          ) : null}
        </div>

        <form onSubmit={handleSend} className="space-y-3">
          <div>
            <label className="block text-[12px] font-medium text-[#4C6366] mb-1">
              接收用户名
            </label>
            <input
              type="text"
              disabled={!canSend}
              value={toUsername}
              onChange={(e) => setToUsername(e.target.value)}
              placeholder="输入对方用户名"
              className="cb-input w-full h-9 px-3 text-[13px] disabled:opacity-50"
            />
          </div>

          <div className="inline-flex p-1 rounded-lg bg-[#DCE5E4] border border-[#C4D2D0]">
            <button
              type="button"
              onClick={() => setKind('output')}
              className={`px-3 py-1 rounded-md text-[12.5px] font-medium ${
                kind === 'output'
                  ? 'bg-[#F3F6F6] text-[#0B5A54] shadow-sm'
                  : 'text-[#4C6366]'
              }`}
            >
              配置
            </button>
            <button
              type="button"
              onClick={() => setKind('nodes')}
              className={`px-3 py-1 rounded-md text-[12.5px] font-medium ${
                kind === 'nodes'
                  ? 'bg-[#F3F6F6] text-[#0B5A54] shadow-sm'
                  : 'text-[#4C6366]'
              }`}
            >
              节点
            </button>
          </div>

          {kind === 'output' ? (
            <div className="space-y-2.5">
              <select
                disabled={!canSend}
                value={selectedOutputId}
                onChange={(e) => setSelectedOutputId(e.target.value)}
                className="cb-input w-full h-9 px-2.5 text-[13px] disabled:opacity-50"
              >
                {snapshot.outputs.map((out) => (
                  <option key={out.id} value={out.id}>
                    {out.name} ({snapshot.compiledNodeCounts[out.id] ?? 0})
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-2 text-[13px] text-[#1B2C2E] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canSend}
                  checked={includeNodes}
                  onChange={(e) => setIncludeNodes(e.target.checked)}
                  className="w-4 h-4 accent-[#0F766E]"
                />
                <span>同时包含节点</span>
              </label>
            </div>
          ) : (
            <div className="cb-panel p-2.5 space-y-2 max-h-[260px] overflow-y-auto">
              <div className="flex items-center justify-between px-1">
                <span className="text-[12px] text-[#4C6366]">
                  已选 {selectedNodeIds.size}/{snapshot.nodes.length}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedNodeIds(
                      allNodesSelected
                        ? new Set()
                        : new Set(snapshot.nodes.map((n) => n.id)),
                    )
                  }
                  className="text-[12px] text-[#0F766E] font-medium"
                >
                  {allNodesSelected ? '清空' : '全选'}
                </button>
              </div>
              {snapshot.nodes.length === 0 ? (
                <div className="py-4 text-center text-[12.5px] text-[#6F8588]">
                  暂无节点
                </div>
              ) : (
                snapshot.nodes.map((node) => (
                  <label
                    key={node.id}
                    className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[#DCE5E4]/60 cursor-pointer text-[12.5px]"
                  >
                    <input
                      type="checkbox"
                      checked={selectedNodeIds.has(node.id)}
                      onChange={() => toggleNode(node.id)}
                      className="w-4 h-4 accent-[#0F766E] shrink-0"
                    />
                    <span className="truncate flex-1">{node.name}</span>
                    <span className="text-[11px] font-mono text-[#6F8588] shrink-0">
                      {node.type}
                    </span>
                  </label>
                ))
              )}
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
            className="w-full h-9 cb-btn-primary text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>发送</span>
          </button>
        </form>
      </section>

      {/* Inbox card */}
      <section className="cb-card p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[14.5px] font-semibold text-[#1B2C2E]">
            收件箱 ({inbox.length})
          </h2>
          <button
            type="button"
            onClick={() => void onRefreshInbox()}
            className="h-7 px-2.5 cb-btn-secondary text-[12px] inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>刷新</span>
          </button>
        </div>

        {inbox.length === 0 ? (
          <div className="cb-panel py-10 text-center text-[13px] text-[#6F8588]">
            暂无内容
          </div>
        ) : (
          <div className="space-y-2.5">
            {inbox.map((item) => (
              <div key={item.id} className="cb-panel p-3 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="px-1.5 py-0.5 rounded cb-badge-jade text-[11px] font-medium shrink-0">
                      {item.hasOutput ? '配置' : '节点'}
                    </span>
                    <span className="text-[13.5px] font-semibold text-[#1B2C2E] truncate">
                      {item.title}
                    </span>
                  </div>
                  <div className="text-[12px] text-[#6F8588] mt-1">
                    来自 {item.fromUsername} · {item.nodeCount} 节点
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleImport(item.id)}
                    className="h-8 px-2.5 cb-btn-primary text-[12px] font-medium inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>导入</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleDismiss(item.id)}
                    title="删除"
                    className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
