import React, { useMemo, useState } from 'react';
import {
  Copy,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
} from 'lucide-react';
import { extractYamlHeader, handleYamlTabKeyDown } from '../../../utils/yamlHeader';

export interface StepFinalPanelProps {
  name: string;
  alias: string;
  draftId: string;
  groupCount: number;
  nodeCount: number;
  effectiveRuleCount: number;
  customRuleCount: number;
  overrideBaseYaml: string;
  replaceBaseYaml: boolean;
  previewYaml: string;
  previewLoading: boolean;
  previewError: string;
  saving: boolean;
  onChangeName: (v: string) => void;
  onChangeAlias: (v: string) => void;
  onChangeBaseYaml: (yaml: string, replace: boolean) => void;
  onOpenCustomRules: () => void;
  onSave: () => void;
  onCopySubUrl: () => void;
  onOpenQr: () => void;
  onOpenClash: () => void;
  onDownloadYaml: () => void;
  onRefreshPreview: () => void;
  onCopyYaml: () => void;
}

export const StepFinalPanel: React.FC<StepFinalPanelProps> = ({
  name,
  alias,
  draftId,
  groupCount,
  nodeCount,
  effectiveRuleCount,
  customRuleCount,
  overrideBaseYaml,
  replaceBaseYaml,
  previewYaml,
  previewLoading,
  previewError,
  saving,
  onChangeName,
  onChangeAlias,
  onChangeBaseYaml,
  onOpenCustomRules,
  onSave,
  onCopySubUrl,
  onOpenQr,
  onOpenClash,
  onDownloadYaml,
  onRefreshPreview,
  onCopyYaml,
}) => {
  const [paneMode, setPaneMode] = useState<'preview' | 'edit'>('preview');

  const isCustomized = replaceBaseYaml || overrideBaseYaml.trim().length > 0;
  const extractedHeader = useMemo(
    () => extractYamlHeader(previewYaml),
    [previewYaml],
  );
  const editorValue = replaceBaseYaml ? overrideBaseYaml : extractedHeader;
  const editorLines = editorValue ? editorValue.split('\n').length : 0;

  const previewLines = previewYaml ? previewYaml.split('\n').length : 0;
  const previewBytes = new Blob([previewYaml]).size;
  const previewSizeLabel =
    previewBytes >= 1024
      ? `${(previewBytes / 1024).toFixed(1)} KB`
      : `${previewBytes} B`;

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row md:overflow-hidden p-3.5 md:p-5 gap-4 bg-transparent">
      <div className="w-full md:w-[380px] shrink-0 cb-card p-5 flex flex-col gap-4 md:overflow-y-auto">
        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            配置名称
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => onChangeName(e.target.value)}
            className="cb-input w-full h-10 px-3.5 text-[14px]"
          />
        </div>

        <div>
          <label className="block text-[13px] font-medium text-muted mb-1.5">
            路径别名
          </label>
          <input
            type="text"
            value={alias}
            onChange={(e) => onChangeAlias(e.target.value)}
            placeholder={`默认 ${draftId}`}
            className="cb-input w-full h-10 px-3.5 font-mono text-[13.5px]"
          />
        </div>

        <div className="cb-panel p-4 text-[14px] text-muted space-y-2">
          <div className="flex justify-between">
            <span>已选策略组</span>
            <span className="font-mono font-semibold text-ink">
              {groupCount}
            </span>
          </div>
          <div className="flex justify-between">
            <span>已选节点</span>
            <span className="font-mono font-semibold text-ink">
              {nodeCount}
            </span>
          </div>
          <div className="flex justify-between">
            <span>分流规则</span>
            <span className="font-mono font-semibold text-ink">
              {effectiveRuleCount}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenCustomRules}
            className="w-full flex justify-between items-center text-left hover:text-accent transition-colors pt-0.5"
          >
            <span>自定义规则</span>
            <span className="font-mono font-semibold text-accent">
              {customRuleCount} ›
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPaneMode('edit')}
            className="w-full flex justify-between items-center text-left hover:text-accent transition-colors pt-0.5"
          >
            <span>YAML 头部</span>
            <span className="font-medium text-accent">
              {isCustomized ? '已自定义' : '默认'} ›
            </span>
          </button>
        </div>

        <div className="mt-auto space-y-2.5 pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="w-full h-10 cb-btn-primary text-[14px] font-semibold inline-flex items-center justify-center gap-2"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? '保存中...' : '保存配置'}</span>
          </button>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onCopySubUrl}
              className="h-10 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Copy className="w-4 h-4" />
              <span>复制链接</span>
            </button>
            <button
              type="button"
              onClick={onOpenQr}
              className="h-10 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <QrCode className="w-4 h-4" />
              <span>二维码</span>
            </button>
            <button
              type="button"
              onClick={onOpenClash}
              className="h-10 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-4 h-4 text-accent" />
              <span>导入 Clash</span>
            </button>
            <button
              type="button"
              disabled={!previewYaml}
              onClick={onDownloadYaml}
              className="h-10 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>下载 .yaml</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right: Live Compiled YAML Preview / Base Header Editor */}
      <div className="flex-1 min-w-0 min-h-[380px] md:min-h-0 cb-card p-4 md:p-5 flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-line shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="inline-flex p-1 rounded-xl bg-soft border border-line">
              <button
                type="button"
                onClick={() => setPaneMode('preview')}
                className={`px-3 py-1 rounded-lg text-[13.5px] transition-colors ${
                  paneMode === 'preview'
                    ? 'bg-surface text-accentInk font-semibold shadow-sm'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                YAML 预览
              </button>
              <button
                type="button"
                onClick={() => setPaneMode('edit')}
                className={`px-3 py-1 rounded-lg text-[13.5px] transition-colors ${
                  paneMode === 'edit'
                    ? 'bg-surface text-accentInk font-semibold shadow-sm'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                编辑头部
              </button>
            </div>

            {paneMode === 'preview' ? (
              !previewLoading && previewYaml ? (
                <span className="font-mono text-[13px] font-normal text-subtle">
                  {previewLines} 行 · {previewSizeLabel}
                </span>
              ) : null
            ) : (
              <span className="font-mono text-[13px] font-normal text-subtle">
                {editorLines} 行
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {paneMode === 'preview' ? (
              <>
                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={onRefreshPreview}
                  className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${previewLoading ? 'animate-spin' : ''}`}
                  />
                  <span>刷新</span>
                </button>
                <button
                  type="button"
                  disabled={!previewYaml}
                  onClick={onCopyYaml}
                  className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
                >
                  <Copy className="w-4 h-4" />
                  <span>复制 YAML</span>
                </button>
              </>
            ) : (
              isCustomized && (
                <button
                  type="button"
                  onClick={() => onChangeBaseYaml('', false)}
                  className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>恢复默认</span>
                </button>
              )
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 mt-3.5 flex flex-col overflow-hidden">
          {paneMode === 'preview' ? (
            <div className="flex-1 min-h-0 overflow-auto">
              {previewLoading ? (
                <div className="h-full min-h-[180px] flex items-center justify-center gap-2 text-[14px] text-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>生成中...</span>
                </div>
              ) : previewError ? (
                <div className="cb-panel p-4 text-[14px] text-danger">
                  {previewError}
                </div>
              ) : (
                <pre className="cb-panel p-4 font-mono text-[13px] text-ink leading-relaxed select-all whitespace-pre overflow-x-auto">
                  {previewYaml}
                </pre>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
              {previewError && (
                <div className="px-3.5 py-2.5 rounded-xl cb-badge-rose text-[13px] font-medium shrink-0">
                  {previewError}
                </div>
              )}
              {previewLoading && !replaceBaseYaml && !previewYaml ? (
                <div className="flex-1 flex items-center justify-center gap-2 text-[14px] text-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>加载中...</span>
                </div>
              ) : (
                <textarea
                  value={editorValue}
                  spellCheck={false}
                  onChange={(e) => onChangeBaseYaml(e.target.value, true)}
                  onKeyDown={(e) =>
                    handleYamlTabKeyDown(e, editorValue, (next) =>
                      onChangeBaseYaml(next, true),
                    )
                  }
                  placeholder={'mixed-port: 7890\nallow-lan: true'}
                  className="cb-input flex-1 min-h-[280px] w-full p-4 font-mono text-[13px] text-ink leading-relaxed resize-none whitespace-pre overflow-auto"
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
