import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  Save,
} from 'lucide-react';

export interface StepFinalPanelProps {
  name: string;
  alias: string;
  draftId: string;
  groupCount: number;
  nodeCount: number;
  effectiveRuleCount: number;
  customRuleCount: number;
  overrideBaseYaml: string;
  previewYaml: string;
  previewLoading: boolean;
  previewError: string;
  saving: boolean;
  onChangeName: (v: string) => void;
  onChangeAlias: (v: string) => void;
  onChangeOverrideBaseYaml: (v: string) => void;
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
  previewYaml,
  previewLoading,
  previewError,
  saving,
  onChangeName,
  onChangeAlias,
  onChangeOverrideBaseYaml,
  onOpenCustomRules,
  onSave,
  onCopySubUrl,
  onOpenQr,
  onOpenClash,
  onDownloadYaml,
  onRefreshPreview,
  onCopyYaml,
}) => {
  const [overrideOpen, setOverrideOpen] = useState(
    Boolean(overrideBaseYaml.trim()),
  );

  const previewLines = previewYaml ? previewYaml.split('\n').length : 0;
  const previewBytes = new Blob([previewYaml]).size;
  const previewSizeLabel =
    previewBytes >= 1024
      ? `${(previewBytes / 1024).toFixed(1)} KB`
      : `${previewBytes} B`;

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden overscroll-y-contain p-3.5 md:p-5 gap-4 bg-[#E3EAE9]">
      <div className="w-full md:w-[380px] shrink-0 cb-card p-5 flex flex-col gap-4 md:overflow-y-auto">
        <div>
          <label className="block text-[13px] font-medium text-[#4C6366] mb-1.5">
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
          <label className="block text-[13px] font-medium text-[#4C6366] mb-1.5">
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

        <div className="cb-panel p-4 text-[14px] text-[#4C6366] space-y-2">
          <div className="flex justify-between">
            <span>已选策略组</span>
            <span className="font-mono font-semibold text-[#1B2C2E]">
              {groupCount}
            </span>
          </div>
          <div className="flex justify-between">
            <span>已选节点</span>
            <span className="font-mono font-semibold text-[#1B2C2E]">
              {nodeCount}
            </span>
          </div>
          <div className="flex justify-between">
            <span>分流规则</span>
            <span className="font-mono font-semibold text-[#1B2C2E]">
              {effectiveRuleCount}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenCustomRules}
            className="w-full flex justify-between items-center text-left hover:text-[#0F766E] transition-colors pt-0.5"
          >
            <span>自定义规则</span>
            <span className="font-mono font-semibold text-[#0F766E]">
              {customRuleCount} ›
            </span>
          </button>
        </div>

        <div className="cb-panel p-3.5 space-y-2.5">
          <button
            type="button"
            onClick={() => setOverrideOpen((v) => !v)}
            className="w-full flex items-center justify-between text-[13.5px] font-medium text-[#4C6366] hover:text-[#1B2C2E]"
          >
            <span>覆盖基础 YAML</span>
            {overrideOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
          {overrideOpen && (
            <textarea
              rows={6}
              value={overrideBaseYaml}
              onChange={(e) => onChangeOverrideBaseYaml(e.target.value)}
              placeholder={'mixed-port: 7890\nallow-lan: true'}
              className="cb-input w-full p-2.5 font-mono text-[13px] leading-relaxed"
            />
          )}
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
              <ExternalLink className="w-4 h-4 text-[#0F766E]" />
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

      {/* Right: Live Compiled YAML */}
      <div className="flex-1 min-w-0 min-h-[340px] md:min-h-0 cb-card p-4 md:p-5 flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[#C4D2D0] shrink-0">
          <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[#1B2C2E]">
            <span>YAML 预览</span>
            {!previewLoading && previewYaml && (
              <span className="font-mono text-[13px] font-normal text-[#6F8588]">
                {previewLines} 行 · {previewSizeLabel}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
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
          </div>
        </div>

        <div className="flex-1 min-h-0 mt-3.5 overflow-auto">
          {previewLoading ? (
            <div className="h-full min-h-[180px] flex items-center justify-center gap-2 text-[14px] text-[#4C6366]">
              <Loader2 className="w-5 h-5 animate-spin text-[#0F766E]" />
              <span>生成中...</span>
            </div>
          ) : previewError ? (
            <div className="cb-panel p-4 text-[14px] text-[#AA303B]">
              {previewError}
            </div>
          ) : (
            <pre className="cb-panel p-4 font-mono text-[13px] text-[#1B2C2E] leading-relaxed select-all whitespace-pre overflow-x-auto">
              {previewYaml}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
