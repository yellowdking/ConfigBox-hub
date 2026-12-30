import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FileCode2,
  Layers,
  Plus,
  QrCode,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  LatencyState,
  OutputSubscription,
  WorkspaceSnapshot,
} from '../../types';
import { getSubscriptionOrigin } from '../../platform';
import { copyToClipboard } from '../../utils/clipboard';
import { CloneOutputModal } from './CloneOutputModal';
import { ConfigWorkbenchModal } from './ConfigWorkbenchModal';
import {
  ImportClashModal,
  OutputQrModal,
  OutputYamlModal,
} from './OutputModals';

export interface OutputsViewProps {
  snapshot: WorkspaceSnapshot;
  latencies: Record<string, LatencyState>;
  onSelectOutput: (outputId: string) => Promise<boolean>;
  onCreateOutput: (output: OutputSubscription) => Promise<boolean>;
  onUpdateOutput: (output: OutputSubscription) => Promise<boolean>;
  onDeleteOutput: (outputId: string) => Promise<boolean>;
  onCloneOutput: (
    outputId: string,
    newName: string,
    clearNodes: boolean,
  ) => Promise<OutputSubscription | null>;
  onToggleSub: (enabled: boolean) => Promise<void>;
  onResetSubToken: () => Promise<void>;
  onImportFullClashUrl: (
    url: string,
    name: string | undefined,
    alsoCreateTemplate: boolean,
    alsoCreateOutput: boolean,
  ) => Promise<boolean>;
  onImportTemplateYaml: (
    name: string,
    rawYaml: string,
    alsoImportNodes: boolean,
    nodeTag?: string,
    alsoCreateOutput?: boolean,
  ) => Promise<boolean>;
  onOpenClashImport: (subUrl: string) => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const OutputsView: React.FC<OutputsViewProps> = ({
  snapshot,
  latencies,
  onSelectOutput,
  onCreateOutput,
  onUpdateOutput,
  onDeleteOutput,
  onCloneOutput,
  onToggleSub,
  onResetSubToken,
  onImportFullClashUrl,
  onImportTemplateYaml,
  onOpenClashImport,
  onNotify,
}) => {
  const effectivePort = snapshot.subPort || snapshot.settings.subPort || 17890;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [cloneSource, setCloneSource] = useState<OutputSubscription | null>(null);
  const [confirmResetToken, setConfirmResetToken] = useState(false);
  const [workbenchState, setWorkbenchState] = useState<{
    output: OutputSubscription | null;
    step: 0 | 1 | 2 | 3;
  } | null>(null);
  const [yamlOutput, setYamlOutput] = useState<OutputSubscription | null>(null);
  const [qrTarget, setQrTarget] = useState<{
    name: string;
    url: string;
  } | null>(null);

  const templateById = useMemo(
    () => new Map(snapshot.templates.map((t) => [t.id, t] as const)),
    [snapshot.templates],
  );

  const subOrigin = getSubscriptionOrigin(effectivePort);
  const subToken = snapshot.subToken || '';
  const activeUrl = subToken
    ? `${subOrigin}/sub/${encodeURIComponent(subToken)}/active.yaml`
    : '';

  const buildOutputUrl = (out: OutputSubscription): string => {
    if (!subToken) return '';
    const key = (out.alias || out.id).trim();
    return `${subOrigin}/sub/${encodeURIComponent(subToken)}/${encodeURIComponent(key)}.yaml`;
  };

  const handleCopyUrl = async (url: string, key: string) => {
    try {
      await copyToClipboard(url);
      setCopiedKey(key);
      onNotify('订阅链接已复制');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      onNotify('复制失败', true);
    }
  };

  const handleClashImportForUrl = async (url: string) => {
    await onOpenClashImport(url);
  };

  const getEffectiveGroupNames = (out: OutputSubscription): string[] => {
    if (out.groupMode === 'board' && out.customGroups.length > 0) {
      return out.customGroups.filter((g) => g.enabled).map((g) => g.name);
    }
    const tpl = templateById.get(out.templateId);
    return tpl
      ? tpl.proxyGroups.filter((g) => g.enabled).map((g) => g.name)
      : [];
  };

  const describeNodeScope = (out: OutputSubscription): string => {
    const count = snapshot.compiledNodeCounts[out.id] ?? 0;
    if (out.nodeSelectionMode === 'tags') {
      const label =
        out.selectedTags.length > 0 ? out.selectedTags.join(', ') : '未选标签';
      return `${count} 个 (${label})`;
    }
    if (out.nodeSelectionMode === 'manual') {
      return `${count} 个`;
    }
    return `全部 (${count})`;
  };

  return (
    <div className="space-y-3 md:space-y-4">
      {/* Top Subscription Service Bar */}
      <div className="cb-card px-3 py-3 md:px-4 flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2.5 md:gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => void onToggleSub(!snapshot.subEnabled)}
            className={`h-8 px-2.5 md:px-3 rounded-lg border text-[12px] md:text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0 ${
              snapshot.subEnabled ? 'cb-badge-emerald' : 'cb-btn-secondary text-[#6F8588]'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                snapshot.subEnabled ? 'bg-[#136643]' : 'bg-[#6F8588]'
              }`}
            />
            <span>{snapshot.subEnabled ? '订阅已开启' : '订阅已关闭'}</span>
          </button>

          {snapshot.subEnabled ? (
            <div className="cb-panel h-8 px-2.5 inline-flex items-center gap-2 min-w-0 flex-1 md:flex-initial md:max-w-[340px]">
              <span className="font-mono text-[12px] text-[#4C6366] truncate select-all min-w-0 flex-1">
                {activeUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyUrl(activeUrl, 'active')}
                title="复制当前激活订阅链接"
                className="h-7 w-7 -mr-1 rounded inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] shrink-0"
              >
                {copiedKey === 'active' ? (
                  <Check className="w-3.5 h-3.5 text-[#136643]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          ) : null}

          {confirmResetToken ? (
            <div className="inline-flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmResetToken(false);
                  void onResetSubToken();
                }}
                className="h-8 px-2.5 rounded-lg bg-[#AA303B] text-white text-[12px] font-medium"
              >
                确认重置
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetToken(false)}
                className="h-8 px-2.5 cb-btn-secondary text-[12px]"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmResetToken(true)}
              title="重置链接"
              className="h-8 px-2.5 cb-btn-secondary text-[12px] font-medium inline-flex items-center gap-1 shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#4C6366]" />
              <span>重置链接</span>
            </button>
          )}

          {snapshot.subEnabled && (
            <button
              type="button"
              onClick={() => void handleClashImportForUrl(activeUrl)}
              className="hidden md:inline-flex h-8 px-3 cb-btn-secondary text-[12.5px] font-medium items-center gap-1 shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#0F766E]" />
              <span>导入 Clash</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 md:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleClashImportForUrl(activeUrl)}
            className="md:hidden h-9 px-2 cb-btn-secondary text-[12.5px] font-medium inline-flex items-center justify-center gap-1"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
            <span className="truncate">导入 Clash</span>
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="h-9 md:h-8 px-2.5 md:px-3 cb-btn-secondary text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
            <span className="truncate">导入配置</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkbenchState({ output: null, step: 0 })}
            className="h-9 md:h-8 px-2.5 md:px-3.5 cb-btn-primary text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">新建配置</span>
          </button>
        </div>
      </div>

      {/* Mobile Config Cards */}
      <div className="md:hidden space-y-2.5">
        {snapshot.outputs.map((out) => {
          const isActive = out.id === snapshot.activeOutputId;
          const subUrl = buildOutputUrl(out);
          const groupNames = getEffectiveGroupNames(out);
          const isConfirmDelete = confirmDeleteId === out.id;

          return (
            <div
              key={out.id}
              className={`cb-card p-3.5 space-y-3 transition-colors ${
                isActive ? 'border-[#0F766E] ring-1 ring-[#0F766E]/20' : ''
              }`}
            >
              {/* Card Header: Name + Path + Active Toggle */}
              <button
                type="button"
                onClick={() => {
                  if (!isActive) void onSelectOutput(out.id);
                }}
                className="w-full flex items-start gap-2.5 text-left min-w-0"
              >
                <span
                  className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 transition-colors ${
                    isActive
                      ? 'bg-[#0F766E] ring-4 ring-[#D4E8E5]'
                      : 'bg-[#C4D2D0]'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[14.5px] font-semibold text-[#1B2C2E] truncate">
                      {out.name}
                    </span>
                    {isActive && (
                      <span className="px-1.5 py-[1px] rounded cb-badge-jade text-[10.5px] font-medium shrink-0">
                        当前
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] font-mono text-[#6F8588] truncate mt-0.5">
                    /sub/{out.alias || out.id}.yaml
                  </div>
                </div>
              </button>

              {/* Quick Jump Chips: Strategy Groups & Nodes */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setWorkbenchState({ output: out, step: 0 })}
                  className="px-2.5 py-2 rounded-xl bg-[#E8EEED] border border-[#C4D2D0] active:border-[#0F766E] text-left min-w-0"
                >
                  <div className="text-[11px] text-[#6F8588]">策略组</div>
                  <div className="text-[12.5px] font-semibold text-[#0B5A54] truncate mt-0.5">
                    {groupNames.length} 组
                    {groupNames[0] ? ` · ${groupNames[0]}` : ''}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkbenchState({ output: out, step: 1 })}
                  className="px-2.5 py-2 rounded-xl bg-[#E8EEED] border border-[#C4D2D0] active:border-[#0F766E] text-left min-w-0"
                >
                  <div className="text-[11px] text-[#6F8588]">节点</div>
                  <div className="text-[12.5px] font-semibold text-[#1B2C2E] truncate mt-0.5">
                    {describeNodeScope(out)}
                  </div>
                </button>
              </div>

              {/* Card Actions */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                {isConfirmDelete ? (
                  <div className="w-full flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-[#AA303B]">
                      确认删除此配置？
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-8 px-3 cb-btn-secondary text-[12px] font-medium"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void onDeleteOutput(out.id);
                        }}
                        className="h-8 px-3 rounded-lg bg-[#AA303B] text-white text-[12px] font-medium"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setWorkbenchState({
                          output: out,
                          step: groupNames.length > 0 ? 2 : 0,
                        })
                      }
                      className="h-9 px-3 rounded-lg cb-badge-jade text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>编排配置</span>
                    </button>

                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setCloneSource(out)}
                        title="克隆配置"
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#D4E8E5] active:text-[#0F766E]"
                      >
                        <CopyPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(subUrl, out.id)}
                        title="复制链接"
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#D4E8E5] active:text-[#0F766E]"
                      >
                        {copiedKey === out.id ? (
                          <Check className="w-4 h-4 text-[#136643]" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setQrTarget({ name: out.name, url: subUrl })}
                        title="二维码"
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#D4E8E5] active:text-[#0F766E]"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleClashImportForUrl(subUrl)}
                        title="导入 Clash"
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#D4E8E5] active:text-[#0F766E]"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setYamlOutput(out)}
                        title="预览 YAML"
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#D4E8E5] active:text-[#0F766E]"
                      >
                        <FileCode2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={snapshot.outputs.length <= 1}
                        onClick={() => setConfirmDeleteId(out.id)}
                        title={
                          snapshot.outputs.length <= 1
                            ? '至少保留一个配置'
                            : '删除配置'
                        }
                        className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#6F8588] active:text-[#AA303B] active:bg-[#F4DFE0] disabled:opacity-35 disabled:pointer-events-none"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Config List Table */}
      <div className="hidden md:block cb-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#C4D2D0] bg-[#E8EEED] text-[12px] font-semibold text-[#4C6366]">
                <th className="py-2.5 px-4">配置</th>
                <th className="py-2.5 px-3">已选策略组</th>
                <th className="py-2.5 px-3 w-[160px]">已选节点</th>
                <th className="py-2.5 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C4D2D0]/80">
              {snapshot.outputs.map((out) => {
                const isActive = out.id === snapshot.activeOutputId;
                const subUrl = buildOutputUrl(out);
                const groupNames = getEffectiveGroupNames(out);
                const isConfirmDelete = confirmDeleteId === out.id;

                return (
                  <tr
                    key={out.id}
                    className={`transition-colors ${
                      isActive
                        ? 'border-l-2 border-l-[#0F766E] bg-[#E8EEED]/75'
                        : 'hover:bg-[#E8EEED]/60'
                    }`}
                  >
                    {/* Name + URL path */}
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          if (!isActive) void onSelectOutput(out.id);
                        }}
                        className="flex items-center gap-2.5 text-left group min-w-0"
                        title={isActive ? '当前激活配置' : '设为当前配置'}
                      >
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 transition-colors ${
                            isActive
                              ? 'bg-[#0F766E] ring-4 ring-[#D4E8E5]'
                              : 'bg-[#C4D2D0] group-hover:bg-[#0F766E]/60'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13.5px] font-semibold text-[#1B2C2E] truncate">
                              {out.name}
                            </span>
                            {isActive && (
                              <span className="px-1.5 py-[1px] rounded cb-badge-jade text-[10.5px] font-medium">
                                当前
                              </span>
                            )}
                          </div>
                          <div className="text-[11.5px] font-mono text-[#6F8588] truncate">
                            /sub/{out.alias || out.id}.yaml
                          </div>
                        </div>
                      </button>
                    </td>

                    {/* Selected Strategy Groups */}
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() =>
                          setWorkbenchState({ output: out, step: 0 })
                        }
                        className="inline-flex items-center gap-1.5 flex-wrap text-left hover:opacity-85"
                      >
                        <span className="px-2 py-0.5 rounded-md cb-badge-jade text-[11.5px] font-semibold tabular-nums">
                          {groupNames.length} 组
                        </span>
                        {groupNames.slice(0, 3).map((gn) => (
                          <span
                            key={gn}
                            className="px-2 py-0.5 rounded-md bg-[#E8EEED] border border-[#C4D2D0] text-[11.5px] text-[#4C6366] truncate max-w-[120px]"
                          >
                            {gn}
                          </span>
                        ))}
                        {groupNames.length > 3 && (
                          <span className="text-[11px] font-mono text-[#6F8588]">
                            +{groupNames.length - 3}
                          </span>
                        )}
                      </button>
                    </td>

                    {/* Selected Nodes */}
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() =>
                          setWorkbenchState({ output: out, step: 1 })
                        }
                        className="h-7 px-2.5 rounded-lg bg-[#E8EEED] border border-[#C4D2D0] hover:border-[#0F766E] text-[12px] font-medium text-[#1B2C2E] inline-flex items-center max-w-[160px] transition-colors"
                      >
                        <span className="truncate">{describeNodeScope(out)}</span>
                      </button>
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setWorkbenchState({
                              output: out,
                              step: groupNames.length > 0 ? 2 : 0,
                            })
                          }
                          className="h-7 px-2.5 rounded-lg cb-badge-jade text-[12px] font-semibold inline-flex items-center gap-1 mr-1 hover:brightness-95 transition-all"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>编排配置</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setCloneSource(out)}
                          title="克隆配置"
                          className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#D4E8E5] transition-colors"
                        >
                          <CopyPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyUrl(subUrl, out.id)}
                          title="复制链接"
                          className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#D4E8E5] transition-colors"
                        >
                          {copiedKey === out.id ? (
                            <Check className="w-3.5 h-3.5 text-[#136643]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setQrTarget({ name: out.name, url: subUrl })
                          }
                          title="二维码"
                          className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#D4E8E5] transition-colors"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClashImportForUrl(subUrl)}
                          title="导入 Clash"
                          className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#D4E8E5] transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setYamlOutput(out)}
                          title="预览 YAML"
                          className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#D4E8E5] transition-colors"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                        </button>

                        {isConfirmDelete ? (
                          <div className="inline-flex items-center gap-1 ml-1">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteOutput(out.id);
                              }}
                              className="h-7 px-2 rounded-lg bg-[#AA303B] text-white text-[11.5px] font-medium"
                            >
                              确认
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-7 px-2 cb-btn-secondary text-[11.5px]"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={snapshot.outputs.length <= 1}
                            onClick={() => setConfirmDeleteId(out.id)}
                            title={
                              snapshot.outputs.length <= 1
                                ? '至少保留一个配置'
                                : '删除配置'
                            }
                            className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0] disabled:opacity-35 disabled:pointer-events-none transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4-Step Guided Workbench */}
      {workbenchState && (
        <ConfigWorkbenchModal
          initial={workbenchState.output}
          initialStep={workbenchState.step}
          snapshot={snapshot}
          latencies={latencies}
          onSave={(out, isCreate) =>
            isCreate ? onCreateOutput(out) : onUpdateOutput(out)
          }
          onOpenClashImport={onOpenClashImport}
          onClose={() => setWorkbenchState(null)}
          onNotify={onNotify}
        />
      )}

      {yamlOutput && (
        <OutputYamlModal
          output={yamlOutput}
          onClose={() => setYamlOutput(null)}
          onNotify={onNotify}
        />
      )}

      {qrTarget && (
        <OutputQrModal
          outputName={qrTarget.name}
          subUrl={qrTarget.url}
          onOpenClash={() => handleClashImportForUrl(qrTarget.url)}
          onClose={() => setQrTarget(null)}
          onNotify={onNotify}
        />
      )}

      {cloneSource && (
        <CloneOutputModal
          source={cloneSource}
          onConfirm={async (newName, clearNodes) => {
            const cloned = await onCloneOutput(
              cloneSource.id,
              newName,
              clearNodes,
            );
            if (cloned && clearNodes) {
              setWorkbenchState({ output: cloned, step: 1 });
            }
          }}
          onClose={() => setCloneSource(null)}
        />
      )}

      {importOpen && (
        <ImportClashModal
          onImportUrl={onImportFullClashUrl}
          onImportYaml={onImportTemplateYaml}
          onClose={() => setImportOpen(false)}
        />
      )}
    </div>
  );
};
