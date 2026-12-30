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
import { ConfigWorkbench } from './ConfigWorkbench';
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

  if (workbenchState) {
    return (
      <>
        <ConfigWorkbench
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
      </>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Subscription Service Bar */}
      <div className="cb-card p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => void onToggleSub(!snapshot.subEnabled)}
            className={`h-10 px-3.5 rounded-xl border text-[13.5px] font-semibold inline-flex items-center gap-2 shrink-0 transition-colors ${
              snapshot.subEnabled
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-[#6F8588]'
            }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                snapshot.subEnabled ? 'bg-[#136643]' : 'bg-[#6F8588]'
              }`}
            />
            <span>{snapshot.subEnabled ? '订阅已开启' : '订阅已关闭'}</span>
          </button>

          {snapshot.subEnabled && activeUrl && (
            <div className="cb-panel h-10 px-3 inline-flex items-center gap-2 min-w-0 flex-1 sm:flex-initial sm:max-w-[520px]">
              <span className="font-mono text-[13.5px] text-[#4C6366] truncate select-all min-w-0 flex-1">
                {activeUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyUrl(activeUrl, 'active')}
                title="复制当前订阅链接"
                className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#DCE5E4] shrink-0"
              >
                {copiedKey === 'active' ? (
                  <Check className="w-4 h-4 text-[#136643]" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  setQrTarget({ name: '当前订阅', url: activeUrl })
                }
                title="当前订阅二维码"
                className="h-8 w-8 -mr-1 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#0F766E] hover:bg-[#DCE5E4] shrink-0"
              >
                <QrCode className="w-4 h-4" />
              </button>
            </div>
          )}

          {confirmResetToken ? (
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmResetToken(false);
                  void onResetSubToken();
                }}
                className="h-10 px-3.5 rounded-xl bg-[#AA303B] text-white text-[13.5px] font-medium"
              >
                确认重置
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetToken(false)}
                className="h-10 px-3.5 cb-btn-secondary text-[13.5px]"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmResetToken(true)}
              className="h-10 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
            >
              <RefreshCw className="w-4 h-4 text-[#4C6366]" />
              <span>重置链接</span>
            </button>
          )}

          {snapshot.subEnabled && (
            <button
              type="button"
              onClick={() => void onOpenClashImport(activeUrl)}
              className="h-10 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
            >
              <ExternalLink className="w-4 h-4 text-[#0F766E]" />
              <span>导入 Clash</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="flex-1 sm:flex-initial h-10 px-4 cb-btn-secondary text-[14px] font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Download className="w-4 h-4 text-[#0F766E] shrink-0" />
            <span>导入配置</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkbenchState({ output: null, step: 0 })}
            className="flex-1 sm:flex-initial h-10 px-4 cb-btn-primary text-[14px] font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>新建配置</span>
          </button>
        </div>
      </div>

      {/* Spacious Config Cards (Unified for Desktop & Mobile) */}
      <div className="space-y-3.5">
        {snapshot.outputs.map((out) => {
          const isActive = out.id === snapshot.activeOutputId;
          const subUrl = buildOutputUrl(out);
          const groupNames = getEffectiveGroupNames(out);
          const isConfirmDelete = confirmDeleteId === out.id;

          return (
            <div
              key={out.id}
              className={`cb-card p-4 md:p-5 space-y-4 transition-colors ${
                isActive ? 'border-[#0F766E] ring-1 ring-[#0F766E]/25' : ''
              }`}
            >
              {/* Card Header */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-3 h-3 rounded-full shrink-0 transition-colors ${
                      isActive
                        ? 'bg-[#0F766E] ring-4 ring-[#D4E8E5]'
                        : 'bg-[#C4D2D0]'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[16.5px] font-bold text-[#1B2C2E] truncate">
                        {out.name}
                      </span>
                      {isActive && (
                        <span className="px-2 py-0.5 rounded-md cb-badge-jade text-[12px] font-semibold shrink-0">
                          当前激活
                        </span>
                      )}
                    </div>
                    <div className="text-[13px] font-mono text-[#6F8588] truncate mt-0.5">
                      /sub/{out.alias || out.id}.yaml
                    </div>
                  </div>
                </div>

                {!isActive && (
                  <button
                    type="button"
                    onClick={() => void onSelectOutput(out.id)}
                    className="self-start sm:self-center h-8 px-3 cb-btn-secondary text-[13px] font-medium shrink-0"
                  >
                    设为当前
                  </button>
                )}
              </div>

              {/* Quick Jump Chips: Strategy Groups & Nodes */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => setWorkbenchState({ output: out, step: 0 })}
                  className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#E8EEED] border border-[#C4D2D0] hover:border-[#0F766E] text-left transition-colors"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12.5px] text-[#6F8588] shrink-0">
                      策略组
                    </span>
                    <span className="px-2 py-0.5 rounded-md cb-badge-jade text-[12.5px] font-semibold tabular-nums shrink-0">
                      {groupNames.length} 组
                    </span>
                    {groupNames.slice(0, 5).map((gn) => (
                      <span
                        key={gn}
                        className="px-2 py-0.5 rounded-md bg-[#F3F6F6] border border-[#C4D2D0] text-[13px] text-[#4C6366] truncate max-w-[160px]"
                      >
                        {gn}
                      </span>
                    ))}
                    {groupNames.length > 5 && (
                      <span className="text-[12.5px] font-mono text-[#6F8588]">
                        +{groupNames.length - 5}
                      </span>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setWorkbenchState({ output: out, step: 1 })}
                  className="sm:w-[220px] shrink-0 px-3.5 py-2.5 rounded-xl bg-[#E8EEED] border border-[#C4D2D0] hover:border-[#0F766E] text-left flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="text-[12.5px] text-[#6F8588] shrink-0">
                    节点
                  </span>
                  <span className="text-[13.5px] font-semibold text-[#1B2C2E] truncate">
                    {describeNodeScope(out)}
                  </span>
                </button>
              </div>

              {/* Action Bar */}
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                {isConfirmDelete ? (
                  <div className="w-full flex items-center justify-between gap-3">
                    <span className="text-[13.5px] font-medium text-[#AA303B]">
                      确认删除「{out.name}」？
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void onDeleteOutput(out.id);
                        }}
                        className="h-9 px-3.5 rounded-xl bg-[#AA303B] text-white text-[13px] font-semibold"
                      >
                        确认删除
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setWorkbenchState({
                            output: out,
                            step: groupNames.length > 0 ? 2 : 0,
                          })
                        }
                        className="h-9 px-4 cb-btn-primary text-[13.5px] font-semibold inline-flex items-center gap-1.5"
                      >
                        <Layers className="w-4 h-4" />
                        <span>编排配置</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(subUrl, out.id)}
                        className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        {copiedKey === out.id ? (
                          <Check className="w-4 h-4 text-[#136643]" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        <span>{copiedKey === out.id ? '已复制' : '复制链接'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setQrTarget({ name: out.name, url: subUrl })}
                        className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <QrCode className="w-4 h-4" />
                        <span>二维码</span>
                      </button>

                      {snapshot.subEnabled && (
                        <button
                          type="button"
                          onClick={() => void onOpenClashImport(subUrl)}
                          className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-4 h-4 text-[#0F766E]" />
                          <span>导入 Clash</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setYamlOutput(out)}
                        className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <FileCode2 className="w-4 h-4" />
                        <span>YAML</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setCloneSource(out)}
                        className="h-9 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <CopyPlus className="w-4 h-4" />
                        <span>克隆</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={snapshot.outputs.length <= 1}
                      onClick={() => setConfirmDeleteId(out.id)}
                      title={
                        snapshot.outputs.length <= 1
                          ? '至少保留一个配置'
                          : '删除配置'
                      }
                      className="h-9 px-3 rounded-xl text-[13px] font-medium text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0] disabled:opacity-35 disabled:pointer-events-none inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>删除</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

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
          onOpenClash={() => onOpenClashImport(qrTarget.url)}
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
