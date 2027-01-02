import React, { useMemo, useState } from 'react';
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
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  GripVertical,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { shortId, type RuleEntry } from '../../types';
import { ModalShell } from '../common/ModalShell';

export const CUSTOM_RULE_ID_PREFIX = 'custom_';

export function ensureCustomRuleId(id?: string): string {
  return id && id.startsWith(CUSTOM_RULE_ID_PREFIX)
    ? id
    : `${CUSTOM_RULE_ID_PREFIX}${shortId()}`;
}

export const RULE_TYPES = [
  'DOMAIN-SUFFIX',
  'DOMAIN',
  'DOMAIN-KEYWORD',
  'IP-CIDR',
  'IP-CIDR6',
  'GEOIP',
  'GEOSITE',
  'PROCESS-NAME',
  'DST-PORT',
  'RULE-SET',
  'MATCH',
] as const;

const RULE_TYPE_SET = new Set<string>(RULE_TYPES);
const NO_RESOLVE_TYPES = new Set(['IP-CIDR', 'IP-CIDR6', 'GEOIP', 'RULE-SET']);
const BUILTIN_TARGETS = ['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'];

function payloadPlaceholder(ruleType: string): string {
  switch (ruleType) {
    case 'IP-CIDR':
      return '192.168.1.0/24';
    case 'IP-CIDR6':
      return 'fc00::/7';
    case 'GEOIP':
      return 'CN';
    case 'GEOSITE':
      return 'cn';
    case 'PROCESS-NAME':
      return 'chrome.exe';
    case 'DST-PORT':
      return '443';
    case 'RULE-SET':
      return 'ruleset';
    default:
      return 'example.com';
  }
}

export function parseBatchCustomRules(
  text: string,
  fallbackTarget: string,
): RuleEntry[] {
  const results: RuleEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let clean = rawLine.trim();
    if (!clean || clean.startsWith('#') || /^rules\s*:$/i.test(clean)) {
      continue;
    }
    clean = clean.replace(/^-\s*/, '').trim().replace(/^['"]|['"]$/g, '').trim();
    if (!clean) continue;

    const parts = clean.split(',').map((s) => s.trim());
    let type = 'DOMAIN-SUFFIX';
    let payload = '';
    let target = fallbackTarget;
    let noResolve = false;

    if (parts.length >= 4) {
      type = parts[0].toUpperCase();
      payload = parts[1];
      target = parts[2] || fallbackTarget;
      noResolve = parts.slice(3).some((p) => p.toLowerCase() === 'no-resolve');
    } else if (parts.length === 3) {
      type = parts[0].toUpperCase();
      payload = parts[1];
      target = parts[2] || fallbackTarget;
    } else if (parts.length === 2) {
      const firstUpper = parts[0].toUpperCase();
      if (firstUpper === 'MATCH') {
        type = 'MATCH';
        payload = '';
        target = parts[1] || fallbackTarget;
      } else if (RULE_TYPE_SET.has(firstUpper)) {
        type = firstUpper;
        payload = parts[1];
        target = fallbackTarget;
      } else {
        type = 'DOMAIN-SUFFIX';
        payload = parts[0];
        target = parts[1] || fallbackTarget;
      }
    } else {
      const single = parts[0];
      if (/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(single)) {
        type = 'IP-CIDR';
        payload = single;
        noResolve = true;
      } else if (single.includes(':') && /\/\d{1,3}$/.test(single)) {
        type = 'IP-CIDR6';
        payload = single;
        noResolve = true;
      } else {
        type = 'DOMAIN-SUFFIX';
        payload = single;
      }
    }

    if (type !== 'MATCH' && !payload.trim()) continue;
    results.push({
      id: ensureCustomRuleId(),
      type,
      payload: type === 'MATCH' ? '' : payload.trim(),
      target: target.trim() || fallbackTarget,
      noResolve,
      enabled: true,
    });
  }
  return results;
}

function ruleIdentityKey(r: Pick<RuleEntry, 'type' | 'payload'>): string {
  const t = r.type.trim().toUpperCase();
  return t === 'MATCH' ? 'MATCH' : `${t}::${r.payload.trim()}`;
}

function mergeCustomRulesOnTop(
  existing: RuleEntry[],
  incoming: RuleEntry[],
): RuleEntry[] {
  const incomingKeys = new Set(incoming.map(ruleIdentityKey));
  const kept = existing.filter((r) => !incomingKeys.has(ruleIdentityKey(r)));
  const incomingMatch = incoming.filter(
    (r) => r.type.trim().toUpperCase() === 'MATCH',
  );
  const incomingNonMatch = incoming.filter(
    (r) => r.type.trim().toUpperCase() !== 'MATCH',
  );
  const keptMatch = kept.filter(
    (r) => r.type.trim().toUpperCase() === 'MATCH',
  );
  const keptNonMatch = kept.filter(
    (r) => r.type.trim().toUpperCase() !== 'MATCH',
  );
  const finalMatch =
    incomingMatch.length > 0
      ? [incomingMatch[incomingMatch.length - 1]]
      : keptMatch;
  return [...incomingNonMatch, ...keptNonMatch, ...finalMatch];
}

interface SortableCustomRuleRowProps {
  rule: RuleEntry;
  canDrag: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  targetOptions: string[];
  isValidTarget: boolean;
  isEditing: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleEnabled: () => void;
  onChangeTarget: (nextTarget: string) => void;
  onStartEdit: () => void;
  onSaveEdit: (next: RuleEntry) => void;
  onCancelEdit: () => void;
  onDelete: () => void;
}

const SortableCustomRuleRow: React.FC<SortableCustomRuleRowProps> = ({
  rule,
  canDrag,
  canMoveUp,
  canMoveDown,
  targetOptions,
  isValidTarget,
  isEditing,
  onMoveUp,
  onMoveDown,
  onToggleEnabled,
  onChangeTarget,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onDelete,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: rule.id, disabled: !canDrag || isEditing });

  const [editType, setEditType] = useState(rule.type);
  const [editPayload, setEditPayload] = useState(rule.payload);
  const [editNoResolve, setEditNoResolve] = useState(rule.noResolve);

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  const handleOpenEdit = () => {
    setEditType(rule.type);
    setEditPayload(rule.payload);
    setEditNoResolve(rule.noResolve);
    onStartEdit();
  };

  const handleConfirmEdit = () => {
    const cleanType = editType.trim().toUpperCase();
    const cleanPayload = cleanType === 'MATCH' ? '' : editPayload.trim();
    if (cleanType !== 'MATCH' && !cleanPayload) return;
    onSaveEdit({
      ...rule,
      type: cleanType,
      payload: cleanPayload,
      noResolve: NO_RESOLVE_TYPES.has(cleanType) ? editNoResolve : false,
    });
  };

  if (isEditing) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className="flex flex-wrap items-center gap-2 px-3 py-2.5 rounded-xl bg-surface border border-accent"
      >
        <select
          value={editType}
          onChange={(e) => setEditType(e.target.value)}
          className="cb-input h-9 px-2 text-[13px] font-mono shrink-0"
        >
          {RULE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {editType !== 'MATCH' && (
          <input
            type="text"
            autoFocus
            value={editPayload}
            onChange={(e) => setEditPayload(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirmEdit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCancelEdit();
              }
            }}
            placeholder={payloadPlaceholder(editType)}
            className="cb-input flex-1 min-w-[160px] h-9 px-3 font-mono text-[13px]"
          />
        )}
        {NO_RESOLVE_TYPES.has(editType) && (
          <label className="inline-flex items-center gap-1.5 text-[13px] text-muted shrink-0 select-none">
            <input
              type="checkbox"
              checked={editNoResolve}
              onChange={(e) => setEditNoResolve(e.target.checked)}
              className="w-4 h-4 accent-accent"
            />
            <span>no-resolve</span>
          </label>
        )}
        <div className="flex items-center gap-1 ml-auto shrink-0">
          <button
            type="button"
            onClick={handleConfirmEdit}
            title="保存"
            className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-accent hover:bg-accentSoft"
          >
            <Check className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCancelEdit}
            title="取消"
            className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-ink hover:bg-soft"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex flex-col sm:flex-row sm:items-center gap-2.5 px-3 py-2.5 rounded-xl bg-surface border border-line hover:border-lineStrong"
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <span
          {...(canDrag ? attributes : {})}
          {...(canDrag ? listeners : {})}
          className={
            canDrag
              ? 'hidden sm:inline-flex cursor-grab active:cursor-grabbing text-subtle hover:text-ink shrink-0 touch-none'
              : 'hidden sm:inline-flex text-subtle/50 shrink-0'
          }
        >
          <GripVertical className="w-4 h-4" />
        </span>

        <input
          type="checkbox"
          checked={rule.enabled}
          onChange={onToggleEnabled}
          className="w-[18px] h-[18px] sm:w-4 sm:h-4 accent-accent shrink-0"
        />

        <span className="px-2 py-0.5 rounded-md bg-soft text-[11.5px] font-mono text-muted shrink-0">
          {rule.type}
        </span>

        <span
          className={`flex-1 min-w-0 font-mono text-[13px] truncate ${
            rule.enabled ? 'text-ink' : 'text-subtle line-through'
          }`}
          title={rule.payload || '*'}
        >
          {rule.type.toUpperCase() === 'MATCH' ? '*' : rule.payload}
        </span>
      </div>

      <div className="flex items-center gap-1.5 pl-7 sm:pl-0 shrink-0">
        {rule.noResolve && (
          <span className="px-2 py-0.5 rounded-md bg-panel border border-line text-[11px] font-mono text-muted shrink-0">
            no-resolve
          </span>
        )}

        <select
          value={rule.target}
          onChange={(e) => onChangeTarget(e.target.value)}
          className={`h-9 sm:h-8 px-2.5 rounded-lg border text-[13px] flex-1 sm:flex-initial sm:max-w-[175px] min-w-0 outline-none ${
            isValidTarget
              ? 'bg-panel border-line text-ink focus:border-accent'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
          }`}
        >
          {!targetOptions.includes(rule.target) && (
            <option value={rule.target}>{rule.target}</option>
          )}
          {targetOptions.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        {canDrag && (
          <div className="flex sm:hidden items-center shrink-0">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={onMoveUp}
              title="上移"
              className="h-8 w-7 rounded inline-flex items-center justify-center text-subtle active:bg-soft disabled:opacity-30"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={onMoveDown}
              title="下移"
              className="h-8 w-7 rounded inline-flex items-center justify-center text-subtle active:bg-soft disabled:opacity-30"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleOpenEdit}
          title="编辑"
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-accent hover:bg-accentSoft shrink-0"
        >
          <Edit3 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onDelete}
          title="移除"
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export interface CustomRulesModalProps {
  rules: RuleEntry[];
  groupNames: string[];
  onChange: (nextRules: RuleEntry[]) => void;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const CustomRulesModal: React.FC<CustomRulesModalProps> = ({
  rules,
  groupNames,
  onChange,
  onClose,
  onNotify,
}) => {
  const targetOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of [...groupNames, ...BUILTIN_TARGETS]) {
      const clean = name.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }, [groupNames]);

  const validTargetSet = useMemo(() => new Set(targetOptions), [targetOptions]);

  const [addMode, setAddMode] = useState<'single' | 'batch'>('single');
  const [ruleType, setRuleType] = useState<string>('DOMAIN-SUFFIX');
  const [payload, setPayload] = useState('');
  const [target, setTarget] = useState<string>(
    () => groupNames[0] || 'DIRECT',
  );
  const [noResolve, setNoResolve] = useState(false);
  const [batchText, setBatchText] = useState('');
  const [search, setSearch] = useState('');
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const effectiveTarget = validTargetSet.has(target)
    ? target
    : targetOptions[0] || 'DIRECT';

  const handleAddSingle = () => {
    const cleanType = ruleType.trim().toUpperCase();
    const cleanPayload = cleanType === 'MATCH' ? '' : payload.trim();
    if (cleanType !== 'MATCH' && !cleanPayload) {
      onNotify('请填写匹配内容', true);
      return;
    }
    const nextRule: RuleEntry = {
      id: ensureCustomRuleId(),
      type: cleanType,
      payload: cleanPayload,
      target: effectiveTarget,
      noResolve: NO_RESOLVE_TYPES.has(cleanType) ? noResolve : false,
      enabled: true,
    };
    onChange(mergeCustomRulesOnTop(rules, [nextRule]));
    setPayload('');
  };

  const handleAddBatch = () => {
    const parsed = parseBatchCustomRules(batchText, effectiveTarget);
    if (parsed.length === 0) {
      onNotify('未识别到有效规则', true);
      return;
    }
    onChange(mergeCustomRulesOnTop(rules, parsed));
    setBatchText('');
    onNotify(`已添加 ${parsed.length} 条规则`);
  };

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter((r) =>
      `${r.type} ${r.payload} ${r.target}`.toLowerCase().includes(q),
    );
  }, [rules, search]);

  const canDrag = search.trim().length === 0;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = rules.findIndex((r) => r.id === active.id);
    const newIdx = rules.findIndex((r) => r.id === over.id);
    if (oldIdx >= 0 && newIdx >= 0) {
      onChange(arrayMove(rules, oldIdx, newIdx));
    }
  };

  return (
    <ModalShell
      title="自定义规则"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
        >
          完成
        </button>
      }
    >
      <div className="space-y-4">
        {/* Add panel */}
        <div className="cb-panel p-3.5 space-y-3">
          <div className="inline-flex p-1 rounded-xl bg-soft border border-line gap-0.5">
            {(
              [
                { key: 'single' as const, label: '单条' },
                { key: 'batch' as const, label: '批量' },
              ]
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setAddMode(tab.key)}
                className={`px-3.5 py-1 rounded-lg text-[13px] font-medium transition-colors ${
                  addMode === tab.key
                    ? 'bg-surface text-accentInk font-semibold shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {addMode === 'single' ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={ruleType}
                onChange={(e) => {
                  const next = e.target.value;
                  setRuleType(next);
                  setNoResolve(next === 'IP-CIDR' || next === 'IP-CIDR6' || next === 'GEOIP');
                }}
                className="cb-input h-10 px-2.5 text-[13px] font-mono shrink-0"
              >
                {RULE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              {ruleType !== 'MATCH' && (
                <input
                  type="text"
                  value={payload}
                  onChange={(e) => setPayload(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSingle();
                    }
                  }}
                  placeholder={payloadPlaceholder(ruleType)}
                  className="cb-input flex-1 min-w-[170px] h-10 px-3 font-mono text-[13.5px]"
                />
              )}

              <select
                value={effectiveTarget}
                onChange={(e) => setTarget(e.target.value)}
                className="cb-input h-10 px-2.5 text-[13px] max-w-[180px] shrink-0"
              >
                {targetOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              {NO_RESOLVE_TYPES.has(ruleType) && (
                <label className="inline-flex items-center gap-1.5 text-[13px] text-muted shrink-0 select-none">
                  <input
                    type="checkbox"
                    checked={noResolve}
                    onChange={(e) => setNoResolve(e.target.checked)}
                    className="w-4 h-4 accent-accent"
                  />
                  <span>no-resolve</span>
                </label>
              )}

              <button
                type="button"
                onClick={handleAddSingle}
                className="h-10 px-4 cb-btn-primary text-[13.5px] font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>添加</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <textarea
                rows={4}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={
                  'DOMAIN-SUFFIX,example.com,DIRECT\nIP-CIDR,192.168.5.0/24,DIRECT,no-resolve\nexample.org'
                }
                className="cb-input w-full p-3 font-mono text-[13px] leading-relaxed"
              />
              <div className="flex items-center justify-end gap-2">
                <select
                  value={effectiveTarget}
                  onChange={(e) => setTarget(e.target.value)}
                  className="cb-input h-9 px-2.5 text-[13px] max-w-[190px]"
                >
                  {targetOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddBatch}
                  className="h-9 px-4 cb-btn-primary text-[13.5px] font-semibold shrink-0"
                >
                  批量添加
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Rule list */}
        <div className="space-y-2.5">
          {rules.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <div className="relative flex-1 sm:flex-initial sm:w-60">
                <Search className="w-4 h-4 text-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索规则"
                  className="cb-input w-full h-9 pl-8 pr-7 text-[13px]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-subtle hover:text-ink"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 text-[13px]">
                <span className="text-subtle tabular-nums">
                  {rules.length} 条
                </span>
                {confirmClearAll ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearAll(false);
                        onChange([]);
                      }}
                      className="h-7 px-2.5 rounded-lg bg-rose-600 text-white text-[12px] font-semibold"
                    >
                      确认清空
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="h-7 px-2 rounded-lg text-[12px] text-muted hover:bg-soft"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="text-subtle hover:text-danger"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="max-h-[42vh] overflow-y-auto space-y-2 pr-0.5">
            {filteredRules.length === 0 ? (
              <div className="py-8 text-center text-[13.5px] text-subtle">
                {rules.length === 0 ? '暂无自定义规则' : '无匹配规则'}
              </div>
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={filteredRules.map((r) => r.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {filteredRules.map((rule, idx) => (
                    <SortableCustomRuleRow
                      key={rule.id}
                      rule={rule}
                      canDrag={canDrag}
                      canMoveUp={idx > 0}
                      canMoveDown={idx < filteredRules.length - 1}
                      targetOptions={targetOptions}
                      isValidTarget={validTargetSet.has(rule.target)}
                      isEditing={editingRuleId === rule.id}
                      onMoveUp={() => {
                        if (canDrag && idx > 0) {
                          onChange(arrayMove(rules, idx, idx - 1));
                        }
                      }}
                      onMoveDown={() => {
                        if (canDrag && idx < rules.length - 1) {
                          onChange(arrayMove(rules, idx, idx + 1));
                        }
                      }}
                      onToggleEnabled={() =>
                        onChange(
                          rules.map((r) =>
                            r.id === rule.id ? { ...r, enabled: !r.enabled } : r,
                          ),
                        )
                      }
                      onChangeTarget={(nextTarget) =>
                        onChange(
                          rules.map((r) =>
                            r.id === rule.id ? { ...r, target: nextTarget } : r,
                          ),
                        )
                      }
                      onStartEdit={() => setEditingRuleId(rule.id)}
                      onSaveEdit={(next) => {
                        onChange(
                          rules.map((r) => (r.id === next.id ? next : r)),
                        );
                        setEditingRuleId(null);
                      }}
                      onCancelEdit={() => setEditingRuleId(null)}
                      onDelete={() =>
                        onChange(rules.filter((r) => r.id !== rule.id))
                      }
                    />
                  ))}
                </SortableContext>
              </DndContext>
            )}
          </div>
        </div>
      </div>
    </ModalShell>
  );
};
