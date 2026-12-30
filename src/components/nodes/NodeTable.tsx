import React, { useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Edit3,
  Globe,
  GripVertical,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatHostPort,
  isIpLiteral,
  type LatencyState,
  type ProxyNode,
} from '../../types';
import { EgressIpChip, LatencyChip, SpeedChip } from '../common/SpeedtestBar';

function protocolBadgeClass(type: string): string {
  const t = type.toLowerCase();
  if (t === 'ss' || t === 'shadowsocks') return 'cb-badge-emerald';
  if (t === 'vless' || t === 'vmess') return 'cb-badge-jade';
  if (t === 'trojan' || t === 'hysteria2' || t === 'hysteria') return 'cb-badge-ice';
  if (t === 'tuic' || t === 'anytls' || t === 'mieru') return 'cb-badge-amber';
  return 'bg-[#DCE5E4] text-[#4C6366] border border-[#C4D2D0]';
}

interface SortableNodeRowProps {
  node: ProxyNode;
  canReorder: boolean;
  isSelected: boolean;
  latency?: LatencyState;
  isRenaming: boolean;
  renameDraft: string;
  onChangeRenameDraft: (val: string) => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onToggleSelect: (shiftKey: boolean) => void;
  onTestNode: (mode?: 'full') => void;
  onCopyIp: (ip: string) => void;
  onConvertToIp: () => void;
  onRestoreDomain: () => void;
  onBindRelay: () => void;
  onInspectEdit: () => void;
  onCopyUri: () => void;
  onDelete: () => void;
}

const SortableNodeRow: React.FC<SortableNodeRowProps> = ({
  node,
  canReorder,
  isSelected,
  latency,
  isRenaming,
  renameDraft,
  onChangeRenameDraft,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onToggleSelect,
  onTestNode,
  onCopyIp,
  onConvertToIp,
  onRestoreDomain,
  onBindRelay,
  onInspectEdit,
  onCopyUri,
  onDelete,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: node.id,
    disabled: !canReorder,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  const isDomain = !isIpLiteral(node.server);
  const canRestore = Boolean(node.originalDomain?.trim()) && !isDomain;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group rounded-2xl border transition-colors ${
        isSelected
          ? 'bg-[#D4E8E5]/65 border-[#0F766E]'
          : 'bg-[#F3F6F6] border-[#C4D2D0] hover:border-[#A6B9B6]'
      }`}
    >
      {/* Mobile Node Card */}
      <div className="md:hidden p-3.5 space-y-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <button
            type="button"
            onClick={(e) => onToggleSelect(e.shiftKey)}
            aria-label="选择节点"
            className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-colors ${
              isSelected
                ? 'bg-[#0F766E] border-[#0F766E] text-white'
                : 'bg-[#F3F6F6] border-[#A6B9B6]'
            }`}
          >
            {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
          </button>

          <span
            className={`mt-0.5 px-2 py-0.5 rounded-md font-mono text-[11.5px] font-semibold uppercase shrink-0 ${protocolBadgeClass(
              node.type,
            )}`}
          >
            {node.type}
          </span>

          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => onChangeRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCommitRename();
                    if (e.key === 'Escape') onCancelRename();
                  }}
                  className="h-9 flex-1 min-w-0 px-2.5 cb-input text-[14px]"
                />
                <button
                  type="button"
                  onClick={onCommitRename}
                  className="w-9 h-9 rounded-lg cb-badge-jade inline-flex items-center justify-center shrink-0"
                >
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onCancelRename}
                  className="w-9 h-9 rounded-lg bg-[#DCE5E4] text-[#4C6366] inline-flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onInspectEdit}
                className="w-full text-[15px] font-semibold text-[#1B2C2E] text-left truncate leading-snug"
              >
                {node.name}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <LatencyChip latency={latency} onClick={() => onTestNode()} />
            <SpeedChip latency={latency} onClick={() => onTestNode('full')} />
          </div>
        </div>

        <div className="pl-7 flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="font-mono text-[#4C6366] truncate max-w-full">
            {formatHostPort(node.server, node.port)}
          </span>
          {node.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded-md bg-[#DCE5E4] border border-[#C4D2D0] text-[#4C6366] text-[12px] truncate max-w-[120px]"
            >
              {tag}
            </span>
          ))}
          {node.dialerProxy && (
            <span className="px-2 py-0.5 rounded-md cb-badge-amber text-[12px] font-medium truncate max-w-[140px]">
              ⛓ {node.dialerProxy}
            </span>
          )}
          <EgressIpChip egressIp={latency?.egressIp} onCopy={onCopyIp} />
        </div>

        <div className="pl-7 pt-1.5 flex items-center justify-between gap-1 border-t border-[#C4D2D0]/60">
          <div className="flex items-center gap-1.5">
            {isDomain ? (
              <button
                type="button"
                onClick={onConvertToIp}
                title="解析域名为 IP"
                className="h-9 px-2.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1 text-[#4C6366] active:bg-[#D4E8E5] active:text-[#0F766E]"
              >
                <Globe className="w-4 h-4" />
                <span>转IP</span>
              </button>
            ) : canRestore ? (
              <button
                type="button"
                onClick={onRestoreDomain}
                title={`恢复域名: ${node.originalDomain}`}
                className="h-9 px-2.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1 text-[#215878] bg-[#DCE9F2]"
              >
                <RotateCcw className="w-4 h-4" />
                <span>恢复域名</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onStartRename}
              title="重命名"
              className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#DCE5E4]"
            >
              <Pencil className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onBindRelay}
              title="链式代理"
              className={`h-9 w-9 rounded-lg inline-flex items-center justify-center transition-colors ${
                node.dialerProxy
                  ? 'text-[#8F4C07] bg-[#F2E7D3]'
                  : 'text-[#4C6366] active:bg-[#DCE5E4]'
              }`}
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onInspectEdit}
              title="查看 / 编辑"
              className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#DCE5E4]"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onCopyUri}
              title="复制 URI"
              className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] active:bg-[#DCE5E4]"
            >
              <Copy className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              title="删除节点"
              className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-[#6F8588] active:text-[#AA303B] active:bg-[#F4DFE0]"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Desktop Spacious 2-Line Row */}
      <div className="hidden md:flex items-center gap-3.5 px-4 py-3">
        {/* Drag Handle */}
        <button
          type="button"
          {...attributes}
          {...listeners}
          disabled={!canReorder}
          title={canReorder ? '拖拽排序' : '仅在默认全部视图下可拖拽排序'}
          className={`w-7 h-8 flex items-center justify-center rounded-lg text-[#6F8588] shrink-0 touch-none ${
            canReorder
              ? 'cursor-grab active:cursor-grabbing hover:text-[#1B2C2E] hover:bg-[#DCE5E4]'
              : 'opacity-25 cursor-not-allowed'
          }`}
        >
          <GripVertical className="w-4 h-4" />
        </button>

        {/* Checkbox */}
        <button
          type="button"
          onClick={(e) => onToggleSelect(e.shiftKey)}
          aria-label="选择节点"
          className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-colors ${
            isSelected
              ? 'bg-[#0F766E] border-[#0F766E] text-white'
              : 'bg-[#F3F6F6] border-[#A6B9B6] hover:border-[#0F766E]'
          }`}
        >
          {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
        </button>

        {/* Protocol Badge */}
        <span
          className={`w-[76px] text-center px-2 py-1 rounded-lg font-mono text-[12px] font-semibold uppercase truncate shrink-0 ${protocolBadgeClass(
            node.type,
          )}`}
        >
          {node.type}
        </span>

        {/* 2-Line Flexible Center */}
        <div className="min-w-0 flex-1 space-y-1">
          {/* Line 1: Name + Tags + Relay */}
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {isRenaming ? (
              <div className="flex items-center gap-1.5 flex-1 min-w-[200px] max-w-[440px]">
                <input
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => onChangeRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCommitRename();
                    if (e.key === 'Escape') onCancelRename();
                  }}
                  className="h-8 flex-1 min-w-0 px-2.5 cb-input text-[14px]"
                />
                <button
                  type="button"
                  onClick={onCommitRename}
                  className="w-8 h-8 rounded-lg cb-badge-jade inline-flex items-center justify-center shrink-0"
                >
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onCancelRename}
                  className="w-8 h-8 rounded-lg bg-[#DCE5E4] text-[#4C6366] inline-flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={onInspectEdit}
                  className="text-[15px] font-semibold text-[#1B2C2E] hover:text-[#0F766E] truncate text-left"
                  title={node.name}
                >
                  {node.name}
                </button>
                <button
                  type="button"
                  onClick={onStartRename}
                  title="重命名"
                  className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#1B2C2E] hover:bg-[#DCE5E4] shrink-0 transition-opacity"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {node.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="px-2 py-0.5 rounded-md bg-[#DCE5E4] border border-[#C4D2D0] text-[#4C6366] text-[12px] shrink-0 max-w-[140px] truncate"
              >
                {tag}
              </span>
            ))}
            {node.tags.length > 3 && (
              <span className="text-[12px] font-mono text-[#6F8588] shrink-0">
                +{node.tags.length - 3}
              </span>
            )}
            {node.dialerProxy && (
              <span
                title={`中转: ${node.dialerProxy}`}
                className="px-2 py-0.5 rounded-md cb-badge-amber text-[12px] font-medium max-w-[160px] truncate shrink-0"
              >
                ⛓ {node.dialerProxy}
              </span>
            )}
          </div>

          {/* Line 2: Address + Domain/IP + Egress IP */}
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              className="font-mono text-[13px] text-[#4C6366] truncate max-w-[420px]"
              title={formatHostPort(node.server, node.port)}
            >
              {formatHostPort(node.server, node.port)}
            </span>
            {isDomain ? (
              <button
                type="button"
                onClick={onConvertToIp}
                title="解析域名为 IP"
                className="h-6 px-2 rounded-md border border-[#C4D2D0] bg-[#E8EEED] hover:bg-[#D4E8E5] hover:border-[#9AC4BD] hover:text-[#0B5A54] text-[12px] font-medium text-[#4C6366] inline-flex items-center gap-1 shrink-0 transition-colors"
              >
                <Globe className="w-3 h-3" />
                <span>转IP</span>
              </button>
            ) : canRestore ? (
              <button
                type="button"
                onClick={onRestoreDomain}
                title={`恢复域名: ${node.originalDomain}`}
                className="h-6 px-2 rounded-md cb-badge-ice hover:brightness-95 text-[12px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复域名</span>
              </button>
            ) : null}
            <EgressIpChip egressIp={latency?.egressIp} onCopy={onCopyIp} />
          </div>
        </div>

        {/* Speedtest Chips */}
        <div className="flex items-center justify-end gap-2 shrink-0">
          <LatencyChip latency={latency} onClick={() => onTestNode()} />
          <SpeedChip latency={latency} onClick={() => onTestNode('full')} />
        </div>

        {/* Row Actions */}
        <div className="flex items-center justify-end gap-1 shrink-0">
          <button
            type="button"
            onClick={onBindRelay}
            title="链式代理"
            className={`w-9 h-9 rounded-lg inline-flex items-center justify-center transition-colors ${
              node.dialerProxy
                ? 'text-[#8F4C07] bg-[#F2E7D3]'
                : 'text-[#4C6366] hover:text-[#1B2C2E] hover:bg-[#DCE5E4]'
            }`}
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onInspectEdit}
            title="查看 / 编辑"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#1B2C2E] hover:bg-[#DCE5E4] transition-colors"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCopyUri}
            title="复制 URI"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#4C6366] hover:text-[#1B2C2E] hover:bg-[#DCE5E4] transition-colors"
          >
            <Copy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            title="删除节点"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0] transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

export interface NodeTableProps {
  nodes: ProxyNode[];
  canReorder: boolean;
  selectedIds: Set<string>;
  latencies: Record<string, LatencyState>;
  onToggleSelect: (nodeId: string, shiftKey: boolean) => void;
  onReorderNodes: (orderedIds: string[]) => Promise<void>;
  onRenameNode: (nodeId: string, newName: string) => Promise<boolean>;
  onTestNodes: (nodes: ProxyNode[], mode?: 'full') => Promise<void>;
  onCopyIp: (ip: string) => void;
  onConvertToIp: (nodeIds: string[]) => Promise<void>;
  onRestoreDomain: (nodeIds: string[]) => Promise<void>;
  onBindRelay: (node: ProxyNode) => void;
  onEditNode: (node: ProxyNode) => void;
  onCopyUri: (node: ProxyNode) => Promise<void>;
  onDeleteNode: (nodeId: string) => Promise<void>;
}

export const NodeTable: React.FC<NodeTableProps> = ({
  nodes,
  canReorder,
  selectedIds,
  latencies,
  onToggleSelect,
  onReorderNodes,
  onRenameNode,
  onTestNodes,
  onCopyIp,
  onConvertToIp,
  onRestoreDomain,
  onBindRelay,
  onEditNode,
  onCopyUri,
  onDeleteNode,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = nodes.findIndex((n) => n.id === active.id);
    const newIndex = nodes.findIndex((n) => n.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const reordered = arrayMove(nodes, oldIndex, newIndex).map((n) => n.id);
    void onReorderNodes(reordered);
  };

  const commitRename = async (node: ProxyNode) => {
    const next = renameDraft.trim();
    setRenamingId(null);
    if (next && next !== node.name) {
      await onRenameNode(node.id, next);
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={nodes.map((n) => n.id)}
        strategy={verticalListSortingStrategy}
      >
        <div className="space-y-2.5">
          {nodes.map((node) => (
            <SortableNodeRow
              key={node.id}
              node={node}
              canReorder={canReorder}
              isSelected={selectedIds.has(node.id)}
              latency={latencies[node.id]}
              isRenaming={renamingId === node.id}
              renameDraft={renameDraft}
              onChangeRenameDraft={setRenameDraft}
              onStartRename={() => {
                setRenamingId(node.id);
                setRenameDraft(node.name);
              }}
              onCommitRename={() => void commitRename(node)}
              onCancelRename={() => setRenamingId(null)}
              onToggleSelect={(shift) => onToggleSelect(node.id, shift)}
              onTestNode={(mode) => void onTestNodes([node], mode)}
              onCopyIp={onCopyIp}
              onConvertToIp={() => void onConvertToIp([node.id])}
              onRestoreDomain={() => void onRestoreDomain([node.id])}
              onBindRelay={() => onBindRelay(node)}
              onInspectEdit={() => onEditNode(node)}
              onCopyUri={() => void onCopyUri(node)}
              onDelete={() => void onDeleteNode(node.id)}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
};
