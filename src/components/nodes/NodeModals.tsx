import React, { useMemo, useState } from 'react';
import { Check, Copy, Link2, Loader2, RefreshCw, RotateCcw, Search, X } from 'lucide-react';
import { api, formatError } from '../../api';
import { handleYamlTabKeyDown } from '../../utils/yamlHeader';
import {
  formatHostPort,
  isIpLiteral,
  type ExternalSubscription,
  type LatencyState,
  type ProxyNode,
} from '../../types';
import { ModalShell } from '../common/ModalShell';
import { LatencyChip, SpeedChip } from '../common/SpeedtestBar';

export function EditNodeModal({
  node,
  entryCandidates,
  latency,
  onTestLatency,
  onTestSpeed,
  onCopyUri,
  onConvertToIp,
  onRestoreToDomain,
  onClose,
  onSave,
}: {
  node: ProxyNode;
  entryCandidates: string[];
  latency?: LatencyState;
  onTestLatency: () => void;
  onTestSpeed: () => void;
  onCopyUri: () => void;
  onConvertToIp: (chosenIp?: string) => Promise<void>;
  onRestoreToDomain: () => Promise<void>;
  onClose: () => void;
  onSave: (next: ProxyNode) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<'basic' | 'yaml'>('basic');
  const [name, setName] = useState(node.name);
  const [server, setServer] = useState(node.server);
  const [port, setPort] = useState(String(node.port));
  const [udp, setUdp] = useState(node.udp);
  const [dialerProxy, setDialerProxy] = useState(node.dialerProxy ?? '');
  const [tagsText, setTagsText] = useState(node.tags.join(', '));
  const [rawYaml, setRawYaml] = useState(node.rawYaml);
  const [resolving, setResolving] = useState(false);
  const [resolvedIps, setResolvedIps] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const isDomain = !isIpLiteral(node.server);
  const canRestore = Boolean(node.originalDomain?.trim()) && !isDomain;

  const handleResolve = async () => {
    const dom = isDomain ? node.server : node.originalDomain || '';
    if (!dom.trim() || resolving) return;
    setResolving(true);
    setErr('');
    try {
      const ips = await api.resolveDomainIps(dom.trim());
      setResolvedIps(ips);
      if (ips.length === 0) setErr('未解析到可用 IP');
    } catch (e) {
      setErr(formatError(e));
    } finally {
      setResolving(false);
    }
  };

  const handleSubmit = async () => {
    if (saving) return;
    setErr('');
    setSaving(true);
    try {
      const cleanTags = Array.from(
        new Set(
          tagsText
            .split(/[,，\n]/)
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      );
      if (tab === 'basic') {
        const cleanPort = Number(port);
        if (!name.trim()) {
          setErr('节点名称不能为空');
          return;
        }
        if (!server.trim()) {
          setErr('服务器地址不能为空');
          return;
        }
        if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
          setErr('端口范围 1 - 65535');
          return;
        }
        const patched = await api.patchNodeRawYaml(
          node,
          name.trim(),
          server.trim(),
          cleanPort,
          udp,
          dialerProxy.trim() || null,
        );
        const ok = await onSave({ ...patched, id: node.id, tags: cleanTags });
        if (ok) onClose();
      } else {
        const parsed = await api.parseRawNodeYaml(rawYaml);
        if (parsed.length === 0) {
          setErr('未能解析出有效节点 YAML');
          return;
        }
        const first = parsed[0];
        const ok = await onSave({
          ...node,
          name: first.name,
          type: first.type,
          server: first.server,
          port: first.port,
          udp: first.udp,
          dialerProxy: first.dialerProxy,
          tags: cleanTags,
          rawYaml: first.rawYaml,
        });
        if (ok) onClose();
      }
    } catch (e) {
      setErr(formatError(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSwitchTab = async (next: 'basic' | 'yaml') => {
    if (next === tab) return;
    setErr('');
    if (next === 'yaml') {
      const cleanPort = Number(port);
      if (
        name.trim() &&
        server.trim() &&
        Number.isInteger(cleanPort) &&
        cleanPort >= 1 &&
        cleanPort <= 65535
      ) {
        try {
          const patched = await api.patchNodeRawYaml(
            { ...node, rawYaml },
            name.trim(),
            server.trim(),
            cleanPort,
            udp,
            dialerProxy.trim() || null,
          );
          setRawYaml(patched.rawYaml);
        } catch {
          // Keep current rawYaml if patch fails
        }
      }
      setTab('yaml');
    } else {
      try {
        const parsed = await api.parseRawNodeYaml(rawYaml);
        if (parsed.length > 0) {
          const first = parsed[0];
          setName(first.name);
          setServer(first.server);
          setPort(String(first.port));
          setUdp(first.udp);
          setDialerProxy(first.dialerProxy ?? '');
        }
      } catch {
        // Keep current basic state if YAML is temporarily invalid
      }
      setTab('basic');
    }
  };

  return (
    <ModalShell
      title={node.name}
      subtitle={`${node.type.toUpperCase()} · ${formatHostPort(node.server, node.port)}`}
      onClose={onClose}
      disabled={saving}
      maxWidthClass="max-w-xl"
      footer={
        <>
          <button
            type="button"
            onClick={onCopyUri}
            className="h-10 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5 mr-auto"
          >
            <Copy className="w-4 h-4" />
            <span>复制 URI</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="h-10 px-4 cb-btn-ghost text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSubmit()}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="p-1 rounded-xl bg-soft border border-line inline-flex">
            {(
              [
                ['basic', '基础设置'],
                ['yaml', 'YAML 源码'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => void handleSwitchTab(k)}
                className={`h-8 px-3.5 rounded-lg text-[13.5px] transition-colors ${
                  tab === k
                    ? 'bg-surface text-accentInk font-semibold shadow-sm'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <LatencyChip latency={latency} onClick={onTestLatency} />
            <SpeedChip latency={latency} onClick={onTestSpeed} />
          </div>
        </div>

        {tab === 'basic' ? (
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-[13px] font-medium text-muted mb-1.5">
                  节点名称
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-10 px-3.5 cb-input text-[14px]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-muted mb-1.5">
                  服务器地址
                </label>
                <input
                  type="text"
                  value={server}
                  onChange={(e) => setServer(e.target.value)}
                  className="w-full h-10 px-3.5 cb-input font-mono text-[13.5px]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-muted mb-1.5">
                  端口
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={port}
                  onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                  className="w-full h-10 px-3.5 cb-input font-mono text-[13.5px]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between px-3.5 py-2.5 cb-panel">
              <span className="text-[13.5px] text-ink">启用 UDP</span>
              <button
                type="button"
                role="switch"
                aria-checked={udp}
                onClick={() => setUdp((v) => !v)}
                className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors ${
                  udp ? 'bg-accent' : 'bg-lineStrong'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-surface shadow transition-transform ${
                    udp ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div>
              <label className="block text-[13px] font-medium text-muted mb-1.5">
                标签（逗号分隔）
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="例如：主力机场, 家宽"
                className="w-full h-10 px-3.5 cb-input text-[14px]"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-muted mb-1.5">
                前置中转（dialer-proxy）
              </label>
              <select
                value={dialerProxy}
                onChange={(e) => setDialerProxy(e.target.value)}
                className="w-full h-10 px-3.5 cb-input text-[14px]"
              >
                <option value="">直连（不设中转）</option>
                {entryCandidates
                  .filter((c) => c !== node.name)
                  .map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
              </select>
            </div>

            <div className="cb-panel p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[13px] font-medium text-muted">
                  域名解析与 IP 切换
                  {node.originalDomain ? `（原域名：${node.originalDomain}）` : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolve()}
                    className="h-8 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                  >
                    {resolving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>解析 IP</span>
                  </button>
                  {canRestore && (
                    <button
                      type="button"
                      onClick={() => void onRestoreToDomain()}
                      className="h-8 px-3 rounded-lg cb-badge-ice text-[13px] font-medium inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>恢复域名</span>
                    </button>
                  )}
                </div>
              </div>
              {resolvedIps.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {resolvedIps.map((ip) => (
                    <button
                      key={ip}
                      type="button"
                      onClick={() => void onConvertToIp(ip)}
                      className="px-2.5 py-1 rounded-lg cb-badge-jade font-mono text-[13px] hover:brightness-95"
                    >
                      切换为 {ip}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <textarea
            rows={12}
            spellCheck={false}
            value={rawYaml}
            onChange={(e) => setRawYaml(e.target.value)}
            onKeyDown={(e) => handleYamlTabKeyDown(e, rawYaml, setRawYaml)}
            className="w-full p-3.5 cb-input font-mono text-[13px] leading-relaxed resize-y"
          />
        )}

        {err && (
          <div className="px-3.5 py-2.5 rounded-lg cb-badge-rose text-[13px] font-medium">
            {err}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

export function BindRelayModal({
  selectedNodes,
  entryCandidates,
  onClose,
  onConfirm,
}: {
  selectedNodes: ProxyNode[];
  entryCandidates: string[];
  onClose: () => void;
  onConfirm: (entryProxy: string | null) => Promise<boolean>;
}) {
  const [entry, setEntry] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const selectedNames = useMemo(
    () => new Set(selectedNodes.map((n) => n.name)),
    [selectedNodes],
  );
  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entryCandidates.filter((c) => {
      if (selectedNames.has(c)) return false;
      if (!q) return true;
      return c.toLowerCase().includes(q);
    });
  }, [entryCandidates, selectedNames, search]);

  const submit = async (val: string | null) => {
    if (saving) return;
    setSaving(true);
    try {
      const ok = await onConfirm(val);
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="绑定前置中转"
      subtitle={`为 ${selectedNodes.length} 个落地节点设置 dialer-proxy`}
      onClose={onClose}
      disabled={saving}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={() => void submit(null)}
            className="h-10 px-3.5 rounded-xl cb-badge-rose text-[13.5px] font-medium mr-auto"
          >
            解除中转
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 cb-btn-ghost text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!entry || saving}
            onClick={() => void submit(entry)}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold inline-flex items-center gap-1.5"
          >
            <Link2 className="w-4 h-4" />
            <span>{saving ? '保存中...' : '绑定'}</span>
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="text-[13px] font-medium text-muted">
          选择入口节点或策略组
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索入口节点或策略组"
            className="w-full h-9 pl-9 pr-8 cb-input text-[13.5px]"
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
        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
          {filteredEntries.map((cand) => {
            const sel = entry === cand;
            return (
              <button
                key={cand}
                type="button"
                onClick={() => setEntry(cand)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-[14px] flex items-center justify-between transition-colors ${
                  sel
                    ? 'cb-badge-jade font-semibold'
                    : 'bg-panel border-line text-ink hover:border-lineStrong'
                }`}
              >
                <span className="truncate">{cand}</span>
                {sel && <Check className="w-4 h-4 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </ModalShell>
  );
}

export function BatchTagModal({
  count,
  existingTags,
  onClose,
  onConfirm,
}: {
  count: number;
  existingTags: string[];
  onClose: () => void;
  onConfirm: (tags: string[], mode: 'add' | 'replace' | 'remove') => Promise<boolean>;
}) {
  const [tagsInput, setTagsInput] = useState('');
  const [mode, setMode] = useState<'add' | 'replace' | 'remove'>('add');
  const [saving, setSaving] = useState(false);

  const parsedTags = useMemo(
    () =>
      Array.from(
        new Set(
          tagsInput
            .split(/[,，\n]/)
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ),
    [tagsInput],
  );

  const toggleQuickTag = (tag: string) => {
    const cur = new Set(parsedTags);
    if (cur.has(tag)) cur.delete(tag);
    else cur.add(tag);
    setTagsInput(Array.from(cur).join(', '));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const ok = await onConfirm(parsedTags, mode);
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="批量标签"
      subtitle={`已选 ${count} 个节点`}
      onClose={onClose}
      disabled={saving}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 cb-btn-ghost text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving || (mode !== 'replace' && parsedTags.length === 0)}
            onClick={(e) => void handleSubmit(e)}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
          >
            应用
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-soft border border-line">
          {(
            [
              ['add', '追加标签'],
              ['replace', '覆盖标签'],
              ['remove', '移除标签'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={`h-8 rounded-lg text-[13px] transition-colors ${
                mode === k
                  ? 'bg-surface text-accentInk font-semibold shadow-sm'
                  : 'text-muted hover:text-ink font-medium'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            标签（逗号分隔）
          </label>
          <input
            type="text"
            autoFocus
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="例如：香港, 家宽"
            className="w-full h-10 px-3.5 cb-input text-[14px]"
          />
        </div>

        {existingTags.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[13px] text-muted">已有标签</div>
            <div className="flex flex-wrap gap-1.5">
              {existingTags.map((t) => {
                const active = parsedTags.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleQuickTag(t)}
                    className={`px-3 py-1 rounded-lg text-[13px] border transition-colors ${
                      active
                        ? 'cb-badge-jade font-semibold'
                        : 'bg-panel border-line text-muted hover:text-ink'
                    }`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

export function BatchRenameModal({
  count,
  onClose,
  onConfirm,
}: {
  count: number;
  onClose: () => void;
  onConfirm: (prefix: string, findText: string, replaceText: string) => Promise<boolean>;
}) {
  const [prefix, setPrefix] = useState('');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || (!prefix.trim() && !findText)) return;
    setSaving(true);
    try {
      const ok = await onConfirm(prefix, findText, replaceText);
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title="批量改名"
      subtitle={`已选 ${count} 个节点`}
      onClose={onClose}
      disabled={saving}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 cb-btn-ghost text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="submit"
            form="batch-rename-form"
            disabled={saving || (!prefix.trim() && !findText)}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
          >
            {saving ? '应用中...' : '应用'}
          </button>
        </>
      }
    >
      <form id="batch-rename-form" onSubmit={submit} className="space-y-3.5">
        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            添加前缀
          </label>
          <input
            type="text"
            autoFocus
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="例如：[专线] "
            className="w-full h-10 px-3.5 cb-input text-[14px]"
          />
        </div>
        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            查找文本
          </label>
          <input
            type="text"
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
            placeholder="要替换的原字符"
            className="w-full h-10 px-3.5 cb-input text-[14px]"
          />
        </div>
        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            替换为
          </label>
          <input
            type="text"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            placeholder="留空即删除匹配文本"
            className="w-full h-10 px-3.5 cb-input text-[14px]"
          />
        </div>
      </form>
    </ModalShell>
  );
}

export function ExternalSubModal({
  initial,
  onClose,
  onSave,
}: {
  initial: ExternalSubscription | null;
  onClose: () => void;
  onSave: (sub: ExternalSubscription, fetchNow: boolean) => Promise<boolean>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [url, setUrl] = useState(initial?.url ?? '');
  const [tag, setTag] = useState(initial?.tag ?? '');
  const [namePrefix, setNamePrefix] = useState(initial?.namePrefix ?? '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || saving) return;
    setSaving(true);
    try {
      const ok = await onSave(
        {
          id: initial?.id ?? '',
          name: name.trim(),
          url: url.trim(),
          namePrefix,
          tag: tag.trim() || name.trim(),
          lastUpdatedAt: initial?.lastUpdatedAt ?? 0,
          nodeCount: initial?.nodeCount ?? 0,
          userinfo: initial?.userinfo ?? '',
        },
        true,
      );
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={initial ? '编辑外部订阅' : '添加外部订阅'}
      onClose={onClose}
      disabled={saving}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 cb-btn-ghost text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="submit"
            form="ext-sub-form"
            disabled={!url.trim() || saving}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
          >
            {saving ? '拉取中...' : '保存并拉取'}
          </button>
        </>
      }
    >
      <form id="ext-sub-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            名称
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：主力机场"
            className="w-full h-10 px-3.5 cb-input text-[14px]"
          />
        </div>
        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            订阅链接
          </label>
          <textarea
            rows={3}
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="w-full p-3.5 cb-input font-mono text-[13.5px] resize-none"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] font-medium text-muted mb-1.5">
              节点标签
            </label>
            <input
              type="text"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="默认同订阅名称"
              className="w-full h-10 px-3.5 cb-input text-[14px]"
            />
          </div>
          <div>
            <label className="block text-[13px] font-medium text-muted mb-1.5">
              节点名前缀
            </label>
            <input
              type="text"
              value={namePrefix}
              onChange={(e) => setNamePrefix(e.target.value)}
              placeholder="可选"
              className="w-full h-10 px-3.5 cb-input text-[14px]"
            />
          </div>
        </div>
      </form>
    </ModalShell>
  );
}
