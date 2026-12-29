import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { OutputSubscription } from '../../types';
import { ModalShell } from '../common/ModalShell';

export interface CloneOutputModalProps {
  source: OutputSubscription;
  onConfirm: (newName: string, clearNodes: boolean) => Promise<void>;
  onClose: () => void;
}

export const CloneOutputModal: React.FC<CloneOutputModalProps> = ({
  source,
  onConfirm,
  onClose,
}) => {
  const [name, setName] = useState(`${source.name} 副本`);
  const [clearNodes, setClearNodes] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !name.trim()) return;
    setSubmitting(true);
    try {
      await onConfirm(name.trim(), clearNodes);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="克隆配置"
      onClose={onClose}
      disabled={submitting}
      maxWidthClass="max-w-sm"
      footer={
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="h-8 px-3.5 cb-btn-secondary text-[13px] font-medium"
          >
            取消
          </button>
          <button
            type="submit"
            form="clone-output-form"
            disabled={submitting || !name.trim()}
            className="h-8 px-4 cb-btn-primary text-[13px] font-medium inline-flex items-center gap-1.5"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{clearNodes ? '克隆并选节点' : '克隆'}</span>
          </button>
        </>
      }
    >
      <form id="clone-output-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="block text-[12px] font-medium text-[#4C6366] mb-1">
            新名称
          </label>
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="输入配置名称"
            className="cb-input w-full h-9 px-3 text-[13px]"
          />
        </div>

        <label className="inline-flex items-center gap-2 text-[13px] text-[#1B2C2E] cursor-pointer">
          <input
            type="checkbox"
            checked={clearNodes}
            onChange={(e) => setClearNodes(e.target.checked)}
            className="w-4 h-4 accent-[#0F766E]"
          />
          <span>清空节点后重新选择</span>
        </label>
      </form>
    </ModalShell>
  );
};
