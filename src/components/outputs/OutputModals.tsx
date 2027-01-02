import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Loader2,
  RotateCcw,
  Save,
} from 'lucide-react';
import { api, formatError } from '../../api';
import { copyToClipboard } from '../../utils/clipboard';
import { extractYamlHeader, handleYamlTabKeyDown } from '../../utils/yamlHeader';
import type { OutputSubscription } from '../../types';
import { ModalShell } from '../common/ModalShell';
import { QrCodeSvg } from '../common/QrCodeSvg';

export interface OutputQrModalProps {
  outputName: string;
  subUrl: string;
  onOpenClash: () => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const OutputQrModal: React.FC<OutputQrModalProps> = ({
  outputName,
  subUrl,
  onOpenClash,
  onClose,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await copyToClipboard(subUrl);
      setCopied(true);
      onNotify('订阅链接已复制');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onNotify('复制失败', true);
    }
  };

  return (
    <ModalShell
      title={outputName}
      onClose={onClose}
      maxWidthClass="max-w-sm"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-4 cb-btn-secondary text-[13.5px] font-medium"
        >
          关闭
        </button>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <QrCodeSvg value={subUrl} size={216} />

        <div className="w-full cb-panel px-3.5 py-2.5 flex items-center gap-2">
          <span className="font-mono text-[13px] text-ink truncate flex-1 select-all">
            {subUrl}
          </span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-8 px-3 cb-btn-secondary text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0"
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
            <span>复制</span>
          </button>
        </div>

        <div className="w-full flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onOpenClash()}
            className="flex-1 h-10 cb-btn-primary text-[14px] font-semibold inline-flex items-center justify-center gap-2"
          >
            <ExternalLink className="w-4 h-4" />
            <span>导入 Clash</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export interface OutputYamlModalProps {
  output: OutputSubscription;
  onSaveOutput?: (updated: OutputSubscription) => Promise<boolean>;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const OutputYamlModal: React.FC<OutputYamlModalProps> = ({
  output,
  onSaveOutput,
  onClose,
  onNotify,
}) => {
  const [yamlText, setYamlText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [draftBaseYaml, setDraftBaseYaml] = useState(output.overrideBaseYaml ?? '');
  const [draftReplace, setDraftReplace] = useState(Boolean(output.replaceBaseYaml));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadPreview = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.compileOutputPreview(output.id);
      setYamlText(res);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .compileOutputPreview(output.id)
      .then((res) => {
        if (!cancelled) setYamlText(res);
      })
      .catch((err) => {
        if (!cancelled) setError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [output.id]);

  const extractedHeader = useMemo(() => extractYamlHeader(yamlText), [yamlText]);
  const editorValue = draftReplace ? draftBaseYaml : extractedHeader;
  const isCustomized = draftReplace || draftBaseYaml.trim().length > 0;

  const lineCount = yamlText ? yamlText.split('\n').length : 0;
  const byteSize = new Blob([yamlText]).size;
  const sizeLabel =
    byteSize >= 1024 ? `${(byteSize / 1024).toFixed(1)} KB` : `${byteSize} B`;

  const handleCopy = async () => {
    if (!yamlText) return;
    try {
      await copyToClipboard(yamlText);
      setCopied(true);
      onNotify('YAML 已复制');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onNotify('复制失败', true);
    }
  };

  const handleDownload = () => {
    if (!yamlText) return;
    const fileStem = (output.alias || output.name || 'configbox').trim();
    const blob = new Blob([yamlText], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileStem}.yaml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`已下载 ${fileStem}.yaml`);
  };

  const handleSaveHeader = async () => {
    if (!onSaveOutput || saving) return;
    setSaving(true);
    try {
      const ok = await onSaveOutput({
        ...output,
        overrideBaseYaml: draftReplace ? draftBaseYaml : '',
        replaceBaseYaml: draftReplace,
      });
      if (ok) {
        setDirty(false);
        onNotify('已保存');
        await loadPreview();
        setMode('preview');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={`${output.name} · YAML`}
      subtitle={loading ? undefined : `${lineCount} 行 · ${sizeLabel}`}
      onClose={onClose}
      disabled={saving}
      maxWidthClass="max-w-3xl"
      footer={
        mode === 'edit' || dirty ? (
          <>
            {isCustomized && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setDraftBaseYaml('');
                  setDraftReplace(false);
                  setDirty(true);
                  void api
                    .previewCompiledOutput({
                      ...output,
                      overrideBaseYaml: '',
                      replaceBaseYaml: false,
                    })
                    .then((res) => {
                      setError('');
                      setYamlText(res);
                    })
                    .catch((err) => setError(formatError(err)));
                }}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5 mr-auto"
              >
                <RotateCcw className="w-4 h-4" />
                <span>恢复默认</span>
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setDraftBaseYaml(output.overrideBaseYaml ?? '');
                setDraftReplace(Boolean(output.replaceBaseYaml));
                setDirty(false);
                void loadPreview();
                setMode('preview');
              }}
              className="h-9 px-4 cb-btn-ghost text-[13.5px] font-medium"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || !dirty}
              onClick={() => void handleSaveHeader()}
              className="h-9 px-4 cb-btn-primary text-[13.5px] font-semibold inline-flex items-center gap-1.5"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>{saving ? '保存中...' : '保存'}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!yamlText}
              onClick={handleDownload}
              className="h-9 px-4 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>下载 .yaml</span>
            </button>
            <button
              type="button"
              disabled={!yamlText}
              onClick={() => void handleCopy()}
              className="h-9 px-4 cb-btn-primary text-[13.5px] font-semibold inline-flex items-center gap-1.5"
            >
              {copied ? (
                <Check className="w-4 h-4" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copied ? '已复制' : '复制 YAML'}</span>
            </button>
          </>
        )
      }
    >
      <div className="space-y-3">
        {onSaveOutput && (
          <div className="flex items-center gap-2.5">
            <div className="inline-flex p-1 rounded-xl bg-soft border border-line">
              <button
                type="button"
                onClick={() => {
                  setMode('preview');
                  if (dirty) {
                    setLoading(true);
                    setError('');
                    void api
                      .previewCompiledOutput({
                        ...output,
                        overrideBaseYaml: draftReplace ? draftBaseYaml : '',
                        replaceBaseYaml: draftReplace,
                      })
                      .then((res) => setYamlText(res))
                      .catch((err) => setError(formatError(err)))
                      .finally(() => setLoading(false));
                  }
                }}
                className={`px-3.5 py-1.5 rounded-lg text-[13.5px] transition-colors ${
                  mode === 'preview'
                    ? 'bg-surface text-accentInk shadow-sm font-semibold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                完整预览
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMode('edit');
                }}
                className={`px-3.5 py-1.5 rounded-lg text-[13.5px] transition-colors ${
                  mode === 'edit'
                    ? 'bg-surface text-accentInk shadow-sm font-semibold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                编辑头部
              </button>
            </div>
            {dirty && (
              <span className="px-2 py-0.5 rounded-md cb-badge-amber text-[12px] font-medium">
                未保存
              </span>
            )}
          </div>
        )}

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-[14px] text-muted">
            <Loader2 className="w-5 h-5 animate-spin text-accent" />
            <span>编译中...</span>
          </div>
        ) : error ? (
          <div className="cb-panel p-4 text-[14px] text-danger">{error}</div>
        ) : mode === 'preview' ? (
          <pre className="cb-panel p-4 font-mono text-[13px] text-ink leading-relaxed overflow-auto max-h-[60dvh] sm:max-h-[58vh] select-all whitespace-pre">
            {yamlText}
          </pre>
        ) : (
          <textarea
            value={editorValue}
            spellCheck={false}
            onChange={(e) => {
              setDraftBaseYaml(e.target.value);
              setDraftReplace(true);
              setDirty(true);
            }}
            onKeyDown={(e) =>
              handleYamlTabKeyDown(e, editorValue, (next) => {
                setDraftBaseYaml(next);
                setDraftReplace(true);
                setDirty(true);
              })
            }
            placeholder={'mixed-port: 7890\nallow-lan: true'}
            className="cb-input w-full h-[58dvh] sm:h-[54vh] p-4 font-mono text-[13px] text-ink leading-relaxed resize-none whitespace-pre overflow-auto"
          />
        )}
      </div>
    </ModalShell>
  );
};

export interface ImportClashModalProps {
  onImportUrl: (
    url: string,
    name: string | undefined,
    alsoCreateTemplate: boolean,
    alsoCreateOutput: boolean,
  ) => Promise<boolean>;
  onImportYaml: (
    name: string,
    rawYaml: string,
    alsoImportNodes: boolean,
    nodeTag?: string,
    alsoCreateOutput?: boolean,
  ) => Promise<boolean>;
  onClose: () => void;
}

export const ImportClashModal: React.FC<ImportClashModalProps> = ({
  onImportUrl,
  onImportYaml,
  onClose,
}) => {
  const [tab, setTab] = useState<'url' | 'file' | 'yaml'>('url');
  const [url, setUrl] = useState('');
  const [urlName, setUrlName] = useState('');
  const [alsoTpl, setAlsoTpl] = useState(true);
  const [alsoOutput, setAlsoOutput] = useState(true);

  const [yamlName, setYamlName] = useState('');
  const [rawYaml, setRawYaml] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [alsoNodes, setAlsoNodes] = useState(true);
  const [alsoYamlOutput, setAlsoYamlOutput] = useState(true);
  const [nodeTag, setNodeTag] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const loadSelectedFile = async (file: File | undefined | null) => {
    if (!file) return;
    const text = await file.text();
    setFileName(file.name);
    setFileSize(file.size);
    setRawYaml(text);
    const stem = file.name.replace(/\.(ya?ml|conf|txt)$/i, '').trim();
    if (stem && !yamlName.trim()) {
      setYamlName(stem);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      if (tab === 'url') {
        if (!url.trim()) return;
        const ok = await onImportUrl(
          url.trim(),
          urlName.trim() || undefined,
          alsoTpl,
          alsoOutput,
        );
        if (ok) onClose();
      } else {
        if (!rawYaml.trim()) return;
        const ok = await onImportYaml(
          yamlName.trim() || fileName.replace(/\.(ya?ml|conf|txt)$/i, '') || '导入配置',
          rawYaml,
          alsoNodes,
          nodeTag.trim() || undefined,
          alsoYamlOutput,
        );
        if (ok) onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    tab === 'url' ? url.trim().length > 0 : rawYaml.trim().length > 0;

  return (
    <ModalShell
      title="导入配置"
      onClose={onClose}
      disabled={submitting}
      maxWidthClass="max-w-lg"
      footer={
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="h-10 px-4 cb-btn-secondary text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="submit"
            form="import-clash-form"
            disabled={submitting || !canSubmit}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold inline-flex items-center gap-1.5"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{submitting ? '导入中...' : '导入'}</span>
          </button>
        </>
      }
    >
      <form id="import-clash-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="inline-flex p-1 rounded-xl bg-soft border border-line">
          <button
            type="button"
            onClick={() => setTab('url')}
            className={`px-3.5 py-1.5 rounded-lg text-[13.5px] font-medium transition-colors ${
              tab === 'url'
                ? 'bg-surface text-accentInk shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            订阅链接
          </button>
          <button
            type="button"
            onClick={() => setTab('file')}
            className={`px-3.5 py-1.5 rounded-lg text-[13.5px] font-medium transition-colors ${
              tab === 'file'
                ? 'bg-surface text-accentInk shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            YAML 文件
          </button>
          <button
            type="button"
            onClick={() => setTab('yaml')}
            className={`px-3.5 py-1.5 rounded-lg text-[13.5px] font-medium transition-colors ${
              tab === 'yaml'
                ? 'bg-surface text-accentInk shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            粘贴 YAML
          </button>
        </div>

        {tab === 'url' ? (
          <div className="space-y-3.5">
            <div>
              <label className="block text-[13px] font-medium text-muted mb-1.5">
                Clash 订阅链接
              </label>
              <input
                type="url"
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className="cb-input w-full h-10 px-3.5 font-mono text-[13.5px]"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-muted mb-1.5">
                名称
              </label>
              <input
                type="text"
                value={urlName}
                onChange={(e) => setUrlName(e.target.value)}
                placeholder="可选"
                className="cb-input w-full h-10 px-3.5 text-[14px]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1">
              <label className="inline-flex items-center gap-2 text-[14px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoTpl}
                  onChange={(e) => setAlsoTpl(e.target.checked)}
                  className="w-[18px] h-[18px] accent-accent"
                />
                <span>提取为模板</span>
              </label>
              <label className="inline-flex items-center gap-2 text-[14px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoOutput}
                  onChange={(e) => setAlsoOutput(e.target.checked)}
                  className="w-[18px] h-[18px] accent-accent"
                />
                <span>创建输出订阅</span>
              </label>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[13px] font-medium text-muted mb-1.5">
                  名称
                </label>
                <input
                  type="text"
                  autoFocus={tab === 'yaml'}
                  value={yamlName}
                  onChange={(e) => setYamlName(e.target.value)}
                  placeholder="可选，默认随文件名"
                  className="cb-input w-full h-10 px-3.5 text-[14px]"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-muted mb-1.5">
                  节点标签
                </label>
                <input
                  type="text"
                  value={nodeTag}
                  disabled={!alsoNodes}
                  onChange={(e) => setNodeTag(e.target.value)}
                  placeholder="可选，默认随名称"
                  className="cb-input w-full h-10 px-3.5 text-[14px] disabled:opacity-50"
                />
              </div>
            </div>

            {tab === 'file' ? (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".yaml,.yml,.conf,.txt,text/yaml,application/x-yaml,text/plain"
                  onChange={(e) => {
                    void loadSelectedFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void loadSelectedFile(e.dataTransfer.files?.[0]);
                  }}
                  className="w-full py-8 px-4 rounded-xl border border-dashed border-accent/40 bg-panel hover:border-accent hover:bg-accentSoft/40 transition-colors flex flex-col items-center justify-center gap-2 text-center"
                >
                  <FileUp className="w-7 h-7 text-accent" />
                  {fileName ? (
                    <>
                      <span className="text-[14px] font-semibold text-ink break-all">
                        {fileName}
                      </span>
                      <span className="text-[13px] text-muted">
                        {fileSize >= 1024
                          ? `${(fileSize / 1024).toFixed(1)} KB`
                          : `${fileSize} B`}{' '}
                        · 点击更换文件
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[14px] font-medium text-ink">
                        选择或拖拽配置文件
                      </span>
                      <span className="text-[13px] text-subtle">
                        .yaml / .yml / .conf / .txt
                      </span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div>
                <label className="block text-[13px] font-medium text-muted mb-1.5">
                  YAML 内容
                </label>
                <textarea
                  rows={8}
                  value={rawYaml}
                  onChange={(e) => setRawYaml(e.target.value)}
                  placeholder="proxies: ..."
                  className="cb-input w-full p-3 font-mono text-[13px] leading-relaxed"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-5 pt-1">
              <label className="inline-flex items-center gap-2 text-[14px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoNodes}
                  onChange={(e) => setAlsoNodes(e.target.checked)}
                  className="w-[18px] h-[18px] accent-accent"
                />
                <span>提取节点到节点库</span>
              </label>
              <label className="inline-flex items-center gap-2 text-[14px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoYamlOutput}
                  onChange={(e) => setAlsoYamlOutput(e.target.checked)}
                  className="w-[18px] h-[18px] accent-accent"
                />
                <span>创建输出订阅</span>
              </label>
            </div>
          </div>
        )}
      </form>
    </ModalShell>
  );
};
