import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FileCode2,
  Layers,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  LatencyState,
  OutputSubscription,
  WorkspaceSnapshot,
} from '../../types';
import { getSubscriptionOrigin } from '../../platform';
import { copyToClipboard } from '../../utils/clipboard';
import { AnimatedSwitch, SpotlightCard } from '../common/Motion';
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
  onDeleteTemplate: (templateId: string) => Promise<boolean>;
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
  onWorkbenchDirtyChange?: (dirty: boolean) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const OutputsView: React.FC<OutputsViewProps> = ({
  snapshot,
  latencies,
  onSelectOutput,
  onCreateOutput,
  onUpdateOutput,
  onDeleteOutput,
  onDeleteTemplate,
  onCloneOutput,
  onToggleSub,
  onResetSubToken,
  onImportFullClashUrl,
  onImportTemplateYaml,
  onOpenClashImport,
  onWorkbenchDirtyChange,
  onNotify,
}) => {
  const effectivePort = snapshot.subPort || snapshot.settings.subPort || 17890;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renamingBusy, setRenamingBusy] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [cloneSource, setCloneSource] = useState<OutputSubscription | null>(null);
  const [confirmResetToken, setConfirmResetToken] = useState(false);
  const [workbenchState, setWorkbenchState] = useState<{
    output: OutputSubscription | null;
    step: 0 | 1 | 2 | 3;
  } | null>(null);
  const [yamlOutputId, setYamlOutputId] = useState<string | null>(null);
  const yamlOutput = useMemo(
    () =>
      yamlOutputId
        ? snapshot.outputs.find((o) => o.id === yamlOutputId) ?? null
        : null,
    [yamlOutputId, snapshot.outputs],
  );
  const [qrTarget, setQrTarget] = useState<{
    name: string;
    url: string;
  } | null>(null);

  const templateById = useMemo(
    () => new Map(snapshot.templates.map((t) => [t.id, t] as const)),
    [snapshot.templates],
  );

  const existingOutputNames = useMemo(
    () => snapshot.outputs.map((o) => o.name),
    [snapshot.outputs],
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

  const startRename = (out: OutputSubscription) => {
    setRenamingId(out.id);
    setRenameDraft(out.name);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft('');
  };

  const commitRename = async (out: OutputSubscription) => {
    if (renamingBusy) return;
    const clean = renameDraft.trim();
    if (!clean || clean === out.name) {
      cancelRename();
      return;
    }
    setRenamingBusy(true);
    try {
      const ok = await onUpdateOutput({ ...out, name: clean });
      if (ok) onNotify('已重命名');
    } finally {
      setRenamingBusy(false);
      setRenamingId(null);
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

  return (
    <AnimatedSwitch
      viewKey={workbenchState ? `wb-${workbenchState.output?.id ?? 'new'}` : 'list'}
      mode="zoom"
    >
      {workbenchState ? (
        <ConfigWorkbench
          initial={workbenchState.output}
          initialStep={workbenchState.step}
          snapshot={snapshot}
          latencies={latencies}
          onSave={(out, isCreate) =>
            isCreate ? onCreateOutput(out) : onUpdateOutput(out)
          }
          onDeleteTemplate={onDeleteTemplate}
          onOpenClashImport={onOpenClashImport}
          onDirtyChange={onWorkbenchDirtyChange}
          onClose={() => {
            onWorkbenchDirtyChange?.(false);
            setWorkbenchState(null);
          }}
          onNotify={onNotify}
        />
      ) : (
        <div className="space-y-4">
      {/* Top Subscription Service Bar */}
      <div className="cb-card p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => void onToggleSub(!snapshot.subEnabled)}
            className={`h-10 px-4 rounded-full border text-[13.5px] font-semibold inline-flex items-center gap-2 shrink-0 transition-colors ${
              snapshot.subEnabled
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-subtle'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                snapshot.subEnabled
                  ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                  : 'bg-subtle'
              }`}
            />
            <span>{snapshot.subEnabled ? '订阅已开启' : '订阅已关闭'}</span>
          </button>

          {snapshot.subEnabled && activeUrl && (
            <div className="cb-panel h-10 px-3.5 flex items-center gap-2 min-w-0 w-full sm:w-auto sm:flex-1 sm:max-w-[500px] order-last sm:order-none">
              <span className="font-mono text-[13px] text-muted truncate select-all min-w-0 flex-1">
                {activeUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyUrl(activeUrl, 'active')}
                title="复制当前订阅链接"
                className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-muted hover:text-accent hover:bg-hover shrink-0 transition-colors"
              >
                {copiedKey === 'active' ? (
                  <Check className="w-4 h-4 text-emerald-500" />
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
                className="h-7 w-7 -mr-1 rounded-lg inline-flex items-center justify-center text-muted hover:text-accent hover:bg-hover shrink-0 transition-colors"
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
                className="h-10 px-3.5 rounded-xl bg-rose-600 text-white text-[13.5px] font-medium hover:bg-rose-700"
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
              <RefreshCw className="w-4 h-4 text-muted" />
              <span>重置链接</span>
            </button>
          )}

          {snapshot.subEnabled && (
            <button
              type="button"
              onClick={() => void onOpenClashImport(activeUrl)}
              className="h-10 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
            >
              <ExternalLink className="w-4 h-4 text-accent" />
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
            <Download className="w-4 h-4 text-accent shrink-0" />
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

      {/* Architectural Liquid Glass Config Cards */}
      <div className="space-y-4">
        {snapshot.outputs.map((out, idx) => {
          const isActive = out.id === snapshot.activeOutputId;
          const isRenaming = renamingId === out.id;
          const subUrl = buildOutputUrl(out);
          const groupNames = getEffectiveGroupNames(out);
          const isConfirmDelete = confirmDeleteId === out.id;
          const editorialIndex = String(idx + 1).padStart(2, '0');

          return (
            <SpotlightCard
              key={out.id}
              staggerIndex={idx}
              className={`cb-card p-5 space-y-4 transition-all ${
                isActive
                  ? 'cb-card-glow ring-1 ring-accent/30'
                  : 'hover:border-lineStrong'
              }`}
            >
              {/* Card Header */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-mono text-[12px] font-semibold tracking-[0.08em] text-subtle/85 select-none">
                      {editorialIndex}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!isActive) void onSelectOutput(out.id);
                      }}
                      title={isActive ? '当前激活配置' : '设为当前配置'}
                      className={`w-3 h-3 rounded-full shrink-0 transition-all ${
                        isActive
                          ? 'bg-accent ring-4 ring-accentSoft shadow-[0_0_10px_rgba(238,140,86,0.48)]'
                          : 'bg-lineStrong hover:bg-accent/70 cursor-pointer'
                      }`}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      {isRenaming ? (
                        <div className="flex items-center gap-1.5 max-w-sm flex-1 min-w-[200px]">
                          <input
                            type="text"
                            autoFocus
                            disabled={renamingBusy}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitRename(out);
                              } else if (e.key === 'Escape') {
                                cancelRename();
                              }
                            }}
                            className="cb-input h-9 px-3 text-[15.5px] font-semibold flex-1 min-w-0"
                          />
                          <button
                            type="button"
                            disabled={renamingBusy}
                            onClick={() => void commitRename(out)}
                            title="保存名称"
                            className="h-9 w-9 rounded-xl cb-badge-jade inline-flex items-center justify-center shrink-0"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={renamingBusy}
                            onClick={cancelRename}
                            title="取消"
                            className="h-9 w-9 rounded-xl cb-btn-secondary text-muted inline-flex items-center justify-center shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startRename(out)}
                          title="点击修改配置名称"
                          className="group/name inline-flex items-center gap-1.5 min-w-0 max-w-full rounded-lg px-1 -mx-1 py-0.5 hover:bg-hover transition-colors text-left"
                        >
                          <span className="text-[18.5px] font-bold tracking-[-0.02em] text-ink truncate">
                            {out.name}
                          </span>
                          <Pencil className="w-3.5 h-3.5 text-subtle opacity-0 group-hover/name:opacity-100 shrink-0 transition-opacity" />
                        </button>
                      )}

                      {isActive && (
                        <span className="px-2.5 py-0.5 rounded-full cb-badge-jade text-[12px] font-semibold shrink-0">
                          当前激活
                        </span>
                      )}
                    </div>
                    <div className="text-[13px] font-mono text-subtle truncate mt-0.5">
                      /sub/{out.alias || out.id}.yaml
                    </div>
                  </div>
                </div>

                {!isActive && (
                  <button
                    type="button"
                    onClick={() => void onSelectOutput(out.id)}
                    className="self-start sm:self-center h-8 px-3.5 rounded-full cb-btn-secondary text-[13px] font-medium shrink-0"
                  >
                    设为当前
                  </button>
                )}
              </div>

              {/* Clean Borderless Metadata Strip */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 border-y border-line">
                <button
                  type="button"
                  onClick={() => setWorkbenchState({ output: out, step: 0 })}
                  className="flex items-center gap-2 flex-wrap text-left min-w-0 group/grp"
                >
                  <span className="text-[12.5px] font-medium text-subtle shrink-0">
                    策略组
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full cb-badge-jade text-[12.5px] font-semibold tabular-nums shrink-0">
                    {groupNames.length} 组
                  </span>
                  {groupNames.slice(0, 5).map((gn) => (
                    <span
                      key={gn}
                      className="px-2.5 py-0.5 rounded-full bg-soft border border-line text-[13px] text-muted group-hover/grp:border-accent/40 truncate max-w-[160px] transition-colors"
                    >
                      {gn}
                    </span>
                  ))}
                  {groupNames.length > 5 && (
                    <span className="text-[12.5px] font-mono text-subtle">
                      +{groupNames.length - 5}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setWorkbenchState({ output: out, step: 1 })}
                  className="self-start sm:self-center px-3 py-1 rounded-full bg-soft border border-line hover:border-accent/50 inline-flex items-center gap-2 text-[13px] shrink-0 transition-colors"
                >
                  <span className="text-subtle">节点</span>
                  <span className="font-semibold text-ink">
                    {describeNodeScope(out)}
                  </span>
                </button>
              </div>

              {/* Frosted Action Row (vps-jsq Dock style) */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                {isConfirmDelete ? (
                  <div className="w-full flex items-center justify-between gap-3">
                    <span className="text-[14px] font-medium text-danger">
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
                        className="h-9 px-3.5 rounded-xl bg-rose-600 text-white text-[13px] font-semibold hover:bg-rose-700"
                      >
                        确认删除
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
                      className="order-1 h-10 px-4 cb-btn-primary text-[14px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <Layers className="w-4 h-4" />
                      <span>编排配置</span>
                    </button>

                    <div className="order-3 sm:order-2 cb-action-dock w-full sm:w-auto gap-1 sm:gap-0.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(subUrl, out.id)}
                        className="cb-dock-btn h-8 px-2.5 sm:px-3 text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        {copiedKey === out.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedKey === out.id ? '已复制' : '复制链接'}</span>
                      </button>
                      <span className="hidden sm:inline-block h-4 w-px bg-line shrink-0" />
                      <button
                        type="button"
                        onClick={() => setQrTarget({ name: out.name, url: subUrl })}
                        className="cb-dock-btn h-8 px-2.5 sm:px-3 text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>二维码</span>
                      </button>
                      {snapshot.subEnabled && (
                        <>
                          <span className="hidden sm:inline-block h-4 w-px bg-line shrink-0" />
                          <button
                            type="button"
                            onClick={() => void onOpenClashImport(subUrl)}
                            className="cb-dock-btn h-8 px-2.5 sm:px-3 text-[13px] font-medium inline-flex items-center gap-1.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5 text-accent" />
                            <span>导入 Clash</span>
                          </button>
                        </>
                      )}
                      <span className="hidden sm:inline-block h-4 w-px bg-line shrink-0" />
                      <button
                        type="button"
                        onClick={() => setYamlOutputId(out.id)}
                        className="cb-dock-btn h-8 px-2.5 sm:px-3 text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        <span>YAML</span>
                      </button>
                      <span className="hidden sm:inline-block h-4 w-px bg-line shrink-0" />
                      <button
                        type="button"
                        onClick={() => setCloneSource(out)}
                        className="cb-dock-btn h-8 px-2.5 sm:px-3 text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <CopyPlus className="w-3.5 h-3.5" />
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
                      className="order-2 sm:order-3 sm:ml-auto h-9 px-3 rounded-xl text-[13px] font-medium text-subtle hover:text-danger hover:bg-dangerSoft disabled:opacity-35 disabled:pointer-events-none inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>删除</span>
                    </button>
                  </>
                )}
              </div>
            </SpotlightCard>
          );
        })}
      </div>

      {yamlOutput && (
        <OutputYamlModal
          output={yamlOutput}
          onSaveOutput={onUpdateOutput}
          onClose={() => setYamlOutputId(null)}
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
          existingNames={existingOutputNames}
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
      )}
    </AnimatedSwitch>
  );
};
