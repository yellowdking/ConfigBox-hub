import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Save,
} from 'lucide-react';
import { api, formatError } from '../../api';
import {
  shortId,
  type ConfigTemplate,
  type LatencyState,
  type NodeSelectionMode,
  type OutputSubscription,
  type ProxyGroupEntry,
  type ProxyNode,
  type RuleEntry,
  type WorkspaceSnapshot,
} from '../../types';
import { getSubscriptionOrigin } from '../../platform';
import { copyToClipboard } from '../../utils/clipboard';
import { ModalShell } from '../common/ModalShell';
import { AnimatedSwitch, type MotionMode } from '../common/Motion';
import { GroupItemModal } from '../groups/GroupItemModal';
import {
  CustomRulesModal,
  CUSTOM_RULE_ID_PREFIX,
  ensureCustomRuleId,
} from './CustomRulesModal';
import { OutputQrModal } from './OutputModals';
import {
  BUILTIN_POLICIES,
  StepAssignBoard,
  dedupeProxies,
} from './StepAssignBoard';
import { StepFinalPanel } from './workbench/StepFinalPanel';
import { StepGroupsPanel } from './workbench/StepGroupsPanel';
import { StepNodesPanel } from './workbench/StepNodesPanel';

function matchRegexOrSubstr(pattern: string, text: string): boolean {
  const p = pattern.trim();
  if (!p) return true;
  try {
    return new RegExp(p, 'i').test(text);
  } catch {
    return text.toLowerCase().includes(p.toLowerCase());
  }
}

function resolveEligibleNodesFromDraft(
  mode: NodeSelectionMode,
  selectedTags: string[],
  selectedNodeIds: string[],
  allNodes: ProxyNode[],
): ProxyNode[] {
  if (mode === 'all') return [...allNodes];
  if (mode === 'tags') {
    const tagSet = new Set(selectedTags.map((t) => t.trim()).filter(Boolean));
    return tagSet.size === 0
      ? []
      : allNodes.filter((n) => n.tags.some((t) => tagSet.has(t.trim())));
  }
  const idSet = new Set(selectedNodeIds.map((s) => s.trim()).filter(Boolean));
  return allNodes.filter((n) => idSet.has(n.id) || idSet.has(n.name));
}

function expandInitialTemplateGroups(
  tpl: ConfigTemplate | undefined,
  eligibleNodes: ProxyNode[],
): ProxyGroupEntry[] {
  if (!tpl || tpl.proxyGroups.length === 0) return [];
  const eligibleNames = new Set(eligibleNodes.map((n) => n.name));
  const groupNames = new Set(tpl.proxyGroups.map((g) => g.name));

  return tpl.proxyGroups.map((g) => {
    const members: string[] = [];
    for (const m of g.proxies) {
      const clean = m.trim();
      if (!clean || clean === g.name) continue;
      if (
        BUILTIN_POLICIES.has(clean) ||
        groupNames.has(clean) ||
        eligibleNames.has(clean)
      ) {
        members.push(clean);
      }
    }
    const hasFilter = g.filterRegex.trim().length > 0;
    if (g.includeAllNodes || hasFilter) {
      for (const n of eligibleNodes) {
        if (hasFilter && !matchRegexOrSubstr(g.filterRegex, n.name)) continue;
        if (g.excludeRegex.trim() && matchRegexOrSubstr(g.excludeRegex, n.name)) {
          continue;
        }
        members.push(n.name);
      }
    }
    return {
      ...g,
      proxies: dedupeProxies(members, g.name),
    };
  });
}

function ruleDedupKey(r: RuleEntry): string {
  return `${r.type.trim().toUpperCase()},${r.payload.trim()},${r.target.trim()},${r.noResolve ? '1' : '0'}`;
}

function draftFingerprint(draft: {
  name: string;
  alias: string;
  templateId: string;
  nodeSelectionMode: NodeSelectionMode;
  selectedTags: string[];
  selectedNodeIds: string[];
  selectedGroups: ProxyGroupEntry[];
  extraRules: RuleEntry[];
  overrideBaseYaml: string;
  replaceBaseYaml: boolean;
}): string {
  return JSON.stringify({
    name: draft.name.trim(),
    alias: draft.alias.trim().replace(/\.(ya?ml)$/i, ''),
    templateId: draft.templateId,
    nodeSelectionMode: draft.nodeSelectionMode,
    selectedTags: draft.selectedTags,
    selectedNodeIds: draft.selectedNodeIds,
    selectedGroups: draft.selectedGroups.map((g) => ({
      ...g,
      proxies: dedupeProxies(g.proxies, g.name),
    })),
    extraRules: draft.extraRules,
    overrideBaseYaml: draft.overrideBaseYaml,
    replaceBaseYaml: draft.replaceBaseYaml,
  });
}

function nextUniqueDefaultName(existingNames: string[], base = '新配置'): string {
  const taken = new Set(existingNames.map((n) => n.trim()));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base} ${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

export interface ConfigWorkbenchProps {
  initial?: OutputSubscription | null;
  initialStep?: 0 | 1 | 2 | 3;
  snapshot: WorkspaceSnapshot;
  latencies: Record<string, LatencyState>;
  onSave: (output: OutputSubscription, isCreate: boolean) => Promise<boolean>;
  onDeleteTemplate?: (templateId: string) => Promise<boolean>;
  onOpenClashImport: (subUrl: string) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const ConfigWorkbench: React.FC<ConfigWorkbenchProps> = ({
  initial,
  initialStep = 0,
  snapshot,
  latencies,
  onSave,
  onDeleteTemplate,
  onOpenClashImport,
  onDirtyChange,
  onClose,
  onNotify,
}) => {
  const isCreate = !initial;
  const [step, setStep] = useState<0 | 1 | 2 | 3>(initialStep);
  const [stepMode, setStepMode] = useState<MotionMode>('fade');
  const stepBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [stepPill, setStepPill] = useState<{ left: number; width: number } | null>(null);
  const goToStep = (next: 0 | 1 | 2 | 3) => {
    setStep((cur) => {
      if (next !== cur) {
        setStepMode(next > cur ? 'forward' : 'backward');
      }
      return next;
    });
  };
  const [draftId] = useState(() => initial?.id ?? shortId());
  const [createdSaved, setCreatedSaved] = useState(!isCreate);

  const [name, setName] = useState(
    () =>
      initial?.name ??
      nextUniqueDefaultName(snapshot.outputs.map((o) => o.name)),
  );
  const [alias, setAlias] = useState(initial?.alias ?? '');
  const [templateId, setTemplateId] = useState(initial?.templateId || '');
  const [nodeSelectionMode, setNodeSelectionMode] = useState<NodeSelectionMode>(
    initial?.nodeSelectionMode ?? 'manual',
  );
  const [selectedTags, setSelectedTags] = useState<string[]>(
    initial?.selectedTags ?? [],
  );
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>(
    initial?.selectedNodeIds ?? [],
  );

  const initialEligible = useMemo(
    () =>
      resolveEligibleNodesFromDraft(
        initial?.nodeSelectionMode ?? 'manual',
        initial?.selectedTags ?? [],
        initial?.selectedNodeIds ?? [],
        snapshot.nodes,
      ),
    [initial, snapshot.nodes],
  );

  const [selectedGroups, setSelectedGroups] = useState<ProxyGroupEntry[]>(() => {
    if (!initial) return [];
    if (initial.groupMode === 'board' && initial.customGroups.length > 0) {
      return initial.customGroups.map((g) => ({
        ...g,
        proxies: dedupeProxies(g.proxies, g.name),
      }));
    }
    const tpl = initial.templateId
      ? snapshot.templates.find((t) => t.id === initial.templateId)
      : undefined;
    return expandInitialTemplateGroups(tpl, initialEligible);
  });

  const [groupSourceByName, setGroupSourceByName] = useState<
    Record<string, string>
  >(() => {
    if (!initial) return {};
    const primary = initial.templateId
      ? snapshot.templates.find((t) => t.id === initial.templateId)
      : undefined;
    const initGroups =
      initial.groupMode === 'board' && initial.customGroups.length > 0
        ? initial.customGroups
        : primary?.proxyGroups ?? [];
    const map: Record<string, string> = {};
    for (const g of initGroups) {
      if (primary?.proxyGroups.some((pg) => pg.name === g.name)) {
        map[g.name] = primary.id;
      } else {
        const owner = snapshot.templates.find((t) =>
          t.proxyGroups.some((pg) => pg.name === g.name),
        );
        if (owner) map[g.name] = owner.id;
      }
    }
    return map;
  });

  const [extraRules, setExtraRules] = useState<RuleEntry[]>(
    initial?.extraRules ?? [],
  );
  const [overrideBaseYaml, setOverrideBaseYaml] = useState(
    initial?.overrideBaseYaml ?? '',
  );
  const [replaceBaseYaml, setReplaceBaseYaml] = useState(
    Boolean(initial?.replaceBaseYaml),
  );

  const currentFingerprint = useMemo(
    () =>
      draftFingerprint({
        name,
        alias,
        templateId,
        nodeSelectionMode,
        selectedTags,
        selectedNodeIds,
        selectedGroups,
        extraRules,
        overrideBaseYaml,
        replaceBaseYaml,
      }),
    [
      name,
      alias,
      templateId,
      nodeSelectionMode,
      selectedTags,
      selectedNodeIds,
      selectedGroups,
      extraRules,
      overrideBaseYaml,
      replaceBaseYaml,
    ],
  );

  const savedFingerprintRef = useRef(currentFingerprint);
  const [savedFingerprint, setSavedFingerprint] = useState(
    savedFingerprintRef.current,
  );
  const isDirty = currentFingerprint !== savedFingerprint;

  const [groupSourceFilter, setGroupSourceFilter] = useState('ALL');
  const [groupSearch, setGroupSearch] = useState('');
  const [step0MobilePane, setStep0MobilePane] = useState<'pool' | 'selected'>('pool');

  const [editingGroup, setEditingGroup] = useState<{
    group: ProxyGroupEntry | null;
    isNew: boolean;
  } | null>(null);
  const [customRulesOpen, setCustomRulesOpen] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);

  const [previewYaml, setPreviewYaml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [qrOpen, setQrOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const eligibleNodes = useMemo(
    () =>
      resolveEligibleNodesFromDraft(
        nodeSelectionMode,
        selectedTags,
        selectedNodeIds,
        snapshot.nodes,
      ),
    [nodeSelectionMode, selectedTags, selectedNodeIds, snapshot.nodes],
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const buildDraftOutput = (): OutputSubscription => {
    const now = Date.now();
    const allNodeNames = new Set(snapshot.nodes.map((n) => n.name));
    const eligibleNames = new Set(eligibleNodes.map((n) => n.name));
    const groupNames = new Set(selectedGroups.map((g) => g.name));
    return {
      id: draftId,
      name: name.trim() || '新配置',
      alias: alias.trim().replace(/\.(ya?ml)$/i, ''),
      templateId,
      nodeSelectionMode,
      selectedTags,
      selectedNodeIds,
      groupMode: 'board',
      customGroups: selectedGroups.map((g) => {
        const kept = g.proxies.filter((m) => {
          if (BUILTIN_POLICIES.has(m) || groupNames.has(m)) return true;
          if (allNodeNames.has(m)) return eligibleNames.has(m);
          return true;
        });
        return {
          ...g,
          proxies: dedupeProxies(kept, g.name),
        };
      }),
      overrideBaseYaml,
      replaceBaseYaml,
      extraRules,
      createdAt: initial?.createdAt ?? now,
      updatedAt: now,
    };
  };

  const persistDraft = async (closeAfter: boolean): Promise<boolean> => {
    if (saving) return false;
    if (!name.trim()) {
      onNotify('请填写配置名称', true);
      return false;
    }
    setSaving(true);
    try {
      const draft = buildDraftOutput();
      const fp = currentFingerprint;
      const ok = await onSave(draft, !createdSaved);
      if (ok) {
        setCreatedSaved(true);
        savedFingerprintRef.current = fp;
        setSavedFingerprint(fp);
        onNotify('配置已保存');
        if (closeAfter) onClose();
      }
      return ok;
    } finally {
      setSaving(false);
    }
  };

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmExitOpen(true);
    } else {
      onClose();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (editingGroup || customRulesOpen || confirmExitOpen || qrOpen) return;
        e.preventDefault();
        void persistDraft(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const refreshLivePreview = async () => {
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const yaml = await api.previewCompiledOutput(buildDraftOutput());
      setPreviewYaml(yaml);
    } catch (err) {
      setPreviewError(formatError(err));
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (step !== 3) return;
    const timer = window.setTimeout(() => {
      void refreshLivePreview();
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, name, alias, overrideBaseYaml, replaceBaseYaml]);

  const allTemplateRuleKeys = useMemo(() => {
    const set = new Set<string>();
    for (const tpl of snapshot.templates) {
      for (const r of tpl.rules) set.add(ruleDedupKey(r));
    }
    return set;
  }, [snapshot.templates]);

  const isCustomRule = (r: RuleEntry) =>
    r.id.startsWith(CUSTOM_RULE_ID_PREFIX) ||
    !allTemplateRuleKeys.has(ruleDedupKey(r));

  const customRules = useMemo(
    () => extraRules.filter(isCustomRule),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extraRules, allTemplateRuleKeys],
  );

  const handleChangeCustomRules = (nextCustom: RuleEntry[]) => {
    const normalized = nextCustom.map((r) => ({
      ...r,
      id: ensureCustomRuleId(r.id),
    }));
    setExtraRules((prev) => {
      const donorOnly = prev.filter((r) => !isCustomRule(r));
      return [...normalized, ...donorOnly];
    });
  };

  const selectedGroupNames = useMemo(
    () => new Set(selectedGroups.map((g) => g.name)),
    [selectedGroups],
  );

  const customOnlyGroups = useMemo(() => {
    const tplGroupNames = new Set<string>();
    for (const tpl of snapshot.templates) {
      for (const g of tpl.proxyGroups) tplGroupNames.add(g.name);
    }
    return selectedGroups.filter((g) => !tplGroupNames.has(g.name));
  }, [snapshot.templates, selectedGroups]);

  useEffect(() => {
    if (groupSourceFilter === '__CUSTOM__' && customOnlyGroups.length === 0) {
      setGroupSourceFilter('ALL');
    }
  }, [groupSourceFilter, customOnlyGroups.length]);

  const poolGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    const list: Array<{
      key: string;
      tpl: ConfigTemplate | null;
      group: ProxyGroupEntry;
      ruleCount: number;
      isCustom?: boolean;
    }> = [];
    if (groupSourceFilter === 'ALL' || groupSourceFilter === '__CUSTOM__') {
      for (const group of customOnlyGroups) {
        if (q) {
          const hay = `${group.name} ${group.type} 自定义`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        const ruleCount = extraRules.filter(
          (r) => r.enabled && r.target === group.name,
        ).length;
        list.push({
          key: `custom::${group.id}`,
          tpl: null,
          group,
          ruleCount,
          isCustom: true,
        });
      }
    }
    if (groupSourceFilter !== '__CUSTOM__') {
      for (const tpl of snapshot.templates) {
        if (groupSourceFilter !== 'ALL' && tpl.id !== groupSourceFilter) continue;
        for (const group of tpl.proxyGroups) {
          if (q) {
            const hay = `${group.name} ${group.type} ${tpl.name}`.toLowerCase();
            if (!hay.includes(q)) continue;
          }
          const ruleCount = tpl.rules.filter(
            (r) => r.enabled && r.target === group.name,
          ).length;
          list.push({
            key: `${tpl.id}::${group.id}`,
            tpl,
            group,
            ruleCount,
          });
        }
      }
    }
    return list;
  }, [snapshot.templates, customOnlyGroups, extraRules, groupSourceFilter, groupSearch]);

  const allPoolGroupNames = useMemo(() => {
    const set = new Set<string>();
    for (const tpl of snapshot.templates) {
      for (const g of tpl.proxyGroups) set.add(g.name);
    }
    for (const g of selectedGroups) set.add(g.name);
    return set;
  }, [snapshot.templates, selectedGroups]);

  const buildGroupMembersFromPool = (poolGroup: ProxyGroupEntry): string[] => {
    const eligibleNames = new Set(eligibleNodes.map((n) => n.name));
    const members: string[] = [];
    for (const m of poolGroup.proxies) {
      const clean = m.trim();
      if (!clean || clean === poolGroup.name) continue;
      if (
        BUILTIN_POLICIES.has(clean) ||
        allPoolGroupNames.has(clean) ||
        eligibleNames.has(clean)
      ) {
        members.push(clean);
      }
    }
    if (poolGroup.includeAllNodes || poolGroup.filterRegex.trim()) {
      for (const n of eligibleNodes) {
        if (
          poolGroup.filterRegex.trim() &&
          !matchRegexOrSubstr(poolGroup.filterRegex, n.name)
        ) {
          continue;
        }
        if (
          poolGroup.excludeRegex.trim() &&
          matchRegexOrSubstr(poolGroup.excludeRegex, n.name)
        ) {
          continue;
        }
        members.push(n.name);
      }
    }
    return dedupeProxies(members, poolGroup.name);
  };

  const applyTemplateRulesForGroup = (
    tpl: ConfigTemplate,
    groupName: string,
    replaceExisting: boolean,
  ) => {
    const matchingRules = tpl.rules.filter(
      (r) => r.enabled && r.target === groupName,
    );
    setExtraRules((prev) => {
      const base = replaceExisting
        ? prev.filter((r) => isCustomRule(r) || r.target !== groupName)
        : prev;
      if (matchingRules.length === 0) return base;
      const seen = new Set(base.map(ruleDedupKey));
      const next = [...base];
      for (const r of matchingRules) {
        const k = ruleDedupKey(r);
        if (!seen.has(k)) {
          seen.add(k);
          next.push({ ...r, id: shortId() });
        }
      }
      return next;
    });
  };

  const addPoolGroup = (tpl: ConfigTemplate, poolGroup: ProxyGroupEntry) => {
    if (selectedGroupNames.has(poolGroup.name)) return;
    const cloned: ProxyGroupEntry = {
      ...poolGroup,
      id: shortId(),
      proxies: buildGroupMembersFromPool(poolGroup),
    };
    setSelectedGroups((prev) => [...prev, cloned]);
    setGroupSourceByName((prev) => ({ ...prev, [poolGroup.name]: tpl.id }));
    applyTemplateRulesForGroup(tpl, poolGroup.name, false);
  };

  const switchPoolGroupSource = (
    existing: ProxyGroupEntry,
    tpl: ConfigTemplate,
    poolGroup: ProxyGroupEntry,
  ) => {
    const replacement: ProxyGroupEntry = {
      ...poolGroup,
      id: existing.id,
      proxies:
        existing.proxies.length > 0
          ? existing.proxies
          : buildGroupMembersFromPool(poolGroup),
    };
    setSelectedGroups((prev) =>
      prev.map((g) => (g.id === existing.id ? replacement : g)),
    );
    setGroupSourceByName((prev) => ({ ...prev, [poolGroup.name]: tpl.id }));
    applyTemplateRulesForGroup(tpl, poolGroup.name, true);
  };

  const removeSelectedGroup = (group: ProxyGroupEntry) => {
    setSelectedGroups((prev) =>
      prev
        .filter((g) => g.id !== group.id)
        .map((g) => ({
          ...g,
          proxies: g.proxies.filter((m) => m !== group.name),
          dialerProxyGroup:
            g.dialerProxyGroup === group.name ? null : g.dialerProxyGroup,
        })),
    );
    setGroupSourceByName((prev) => {
      if (!(group.name in prev)) return prev;
      const next = { ...prev };
      delete next[group.name];
      return next;
    });
    setExtraRules((prev) =>
      prev.filter((r) => isCustomRule(r) || r.target !== group.name),
    );
  };

  const togglePoolGroup = (tpl: ConfigTemplate | null, group: ProxyGroupEntry) => {
    const existing = selectedGroups.find((g) => g.name === group.name);
    if (!tpl) {
      if (existing) removeSelectedGroup(existing);
      return;
    }
    if (existing) {
      if (groupSourceByName[group.name] === tpl.id) {
        removeSelectedGroup(existing);
      } else {
        switchPoolGroupSource(existing, tpl, group);
      }
    } else {
      addPoolGroup(tpl, group);
    }
  };

  const handleSelectAllFromFilter = () => {
    const claimed = new Set(selectedGroupNames);
    for (const item of poolGroups) {
      if (item.tpl && !claimed.has(item.group.name)) {
        claimed.add(item.group.name);
        addPoolGroup(item.tpl, item.group);
      }
    }
  };

  const handleDeleteTemplateSource = async (tplId: string) => {
    if (!onDeleteTemplate) return;
    const ok = await onDeleteTemplate(tplId);
    if (ok) {
      if (groupSourceFilter === tplId) setGroupSourceFilter('ALL');
      if (templateId === tplId) setTemplateId('');
      setGroupSourceByName((prev) => {
        const next: Record<string, string> = {};
        for (const [gName, srcId] of Object.entries(prev)) {
          if (srcId !== tplId) next[gName] = srcId;
        }
        return next;
      });
    }
  };

  const handleSaveGroupModal = (saved: ProxyGroupEntry): boolean => {
    if (!editingGroup) return false;
    if (editingGroup.isNew) {
      if (selectedGroups.some((g) => g.name === saved.name)) {
        onNotify('已存在同名策略组', true);
        return false;
      }
      setSelectedGroups((prev) => [...prev, saved]);
      if (groupSourceFilter !== 'ALL' && groupSourceFilter !== '__CUSTOM__') {
        setGroupSourceFilter('ALL');
      }
      if (groupSearch.trim() && !saved.name.toLowerCase().includes(groupSearch.trim().toLowerCase())) {
        setGroupSearch('');
      }
      onNotify(`已添加策略组「${saved.name}」`);
      return true;
    }
    const orig = editingGroup.group!;
    if (
      selectedGroups.some((g) => g.id !== orig.id && g.name === saved.name)
    ) {
      onNotify('已存在同名策略组', true);
      return false;
    }
    const renamed = orig.name !== saved.name;
    setSelectedGroups((prev) =>
      prev.map((g) => {
        if (g.id === orig.id) return saved;
        if (!renamed) return g;
        return {
          ...g,
          proxies: dedupeProxies(
            g.proxies.map((m) => (m === orig.name ? saved.name : m)),
            g.name,
          ),
          dialerProxyGroup:
            g.dialerProxyGroup === orig.name ? saved.name : g.dialerProxyGroup,
        };
      }),
    );
    if (renamed) {
      setGroupSourceByName((prev) => {
        if (!(orig.name in prev)) return prev;
        const next = { ...prev };
        next[saved.name] = next[orig.name];
        delete next[orig.name];
        return next;
      });
      setExtraRules((prev) =>
        prev.map((r) =>
          r.target === orig.name ? { ...r, target: saved.name } : r,
        ),
      );
    }
    return true;
  };

  const effectivePort = snapshot.subPort || snapshot.settings.subPort || 17890;
  const subUrl = snapshot.subToken
    ? `${getSubscriptionOrigin(effectivePort)}/sub/${encodeURIComponent(
        snapshot.subToken,
      )}/${encodeURIComponent((alias || draftId).trim())}.yaml`
    : '';

  const primaryTpl = snapshot.templates.find((t) => t.id === templateId);
  const effectiveRuleCount = useMemo(() => {
    const seen = new Set<string>();
    const overridePayloads = new Set<string>();
    let nonMatchCount = 0;
    let hasMatch = false;

    for (const r of extraRules) {
      if (!r.enabled) continue;
      const t = r.type.trim().toUpperCase();
      if (t === 'MATCH') {
        hasMatch = true;
        continue;
      }
      const p = r.payload.trim();
      if (p) overridePayloads.add(`${t}::${p}`);
      if (seen.add(ruleDedupKey(r)).size > nonMatchCount) {
        nonMatchCount = seen.size;
      }
    }

    for (const r of primaryTpl?.rules ?? []) {
      if (!r.enabled) continue;
      const t = r.type.trim().toUpperCase();
      if (t === 'MATCH') {
        hasMatch = true;
        continue;
      }
      const p = r.payload.trim();
      if (p && overridePayloads.has(`${t}::${p}`)) continue;
      if (seen.add(ruleDedupKey(r)).size > nonMatchCount) {
        nonMatchCount = seen.size;
      }
    }

    return nonMatchCount + (hasMatch || nonMatchCount === 0 ? 1 : 0);
  }, [extraRules, primaryTpl]);

  const handleCopySubUrl = async () => {
    if (!createdSaved || isDirty) {
      const ok = await persistDraft(false);
      if (!ok) return;
    }
    try {
      await copyToClipboard(subUrl);
      onNotify('订阅链接已复制');
    } catch {
      onNotify('复制失败', true);
    }
  };

  const handleOpenClash = async () => {
    if (!createdSaved || isDirty) {
      const ok = await persistDraft(false);
      if (!ok) return;
    }
    await onOpenClashImport(subUrl);
  };

  const handleDownloadYaml = () => {
    if (!previewYaml) return;
    const stem = (alias || name || 'configbox').trim();
    const blob = new Blob([previewYaml], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${stem}.yaml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`已下载 ${stem}.yaml`);
  };

  useLayoutEffect(() => {
    const updateStepPill = () => {
      const btn = stepBtnRefs.current[step];
      if (!btn) return;
      setStepPill({ left: btn.offsetLeft, width: btn.offsetWidth });
    };
    updateStepPill();
    window.addEventListener('resize', updateStepPill);
    return () => window.removeEventListener('resize', updateStepPill);
  }, [step, selectedGroups.length, eligibleNodes.length]);

  return (
    <div className="cb-card cb-card-glow flex flex-col overflow-hidden h-[calc(100dvh-132px)] md:h-[calc(100dvh-100px)]">
      {/* Top Bar */}
      <div className="shrink-0 px-3.5 py-3 md:px-5 bg-surface border-b border-line flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5">
        <div className="flex items-center justify-between gap-2.5 min-w-0 xl:flex-1">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={requestClose}
              className="h-[42px] sm:h-9 px-3 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1 shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>返回</span>
            </button>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="配置名称"
              placeholder="配置名称"
              className="cb-input h-9 px-3 text-[15px] font-semibold min-w-0 flex-1 sm:max-w-[260px]"
            />
          </div>

          <div className="hidden xl:inline-flex relative cb-pill-group shrink-0">
            {stepPill && (
              <span
                aria-hidden="true"
                className="cb-glide-pill pointer-events-none absolute top-1 bottom-1 left-0 rounded-full z-0"
                style={{
                  transform: `translate3d(${stepPill.left}px, 0, 0)`,
                  width: `${stepPill.width}px`,
                }}
              />
            )}
            {(
              [
                { idx: 0 as const, label: `1. 选策略组 (${selectedGroups.length})` },
                { idx: 1 as const, label: `2. 选节点 (${eligibleNodes.length})` },
                { idx: 2 as const, label: '3. 配节点' },
                { idx: 3 as const, label: '4. 最终配置' },
              ]
            ).map((item) => {
              const active = step === item.idx;
              return (
                <button
                  key={item.idx}
                  ref={(el) => {
                    stepBtnRefs.current[item.idx] = el;
                  }}
                  type="button"
                  onClick={() => goToStep(item.idx)}
                  className={`relative z-10 rounded-full px-3.5 py-1.5 text-[13.5px] whitespace-nowrap transition-colors duration-200 ${
                    active
                      ? 'text-ink font-semibold'
                      : 'text-muted hover:text-ink font-medium'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void persistDraft(false)}
            className="h-[42px] sm:h-9 px-4 cb-btn-primary text-[13.5px] font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            {isDirty && (
              <span className="w-2 h-2 rounded-full bg-accent shrink-0" />
            )}
            <Save className="w-4 h-4" />
            <span>{saving ? '保存中...' : '保存'}</span>
          </button>
        </div>

        {/* Tablet / Mobile Step Bar */}
        <div className="xl:hidden cb-pill-group grid grid-cols-4 w-full">
          {(
            [
              { idx: 0 as const, short: '1.策略组', count: selectedGroups.length },
              { idx: 1 as const, short: '2.节点', count: eligibleNodes.length },
              { idx: 2 as const, short: '3.分配' },
              { idx: 3 as const, short: '4.导出' },
            ]
          ).map((item) => {
            const active = step === item.idx;
            return (
              <button
                key={item.idx}
                type="button"
                onClick={() => goToStep(item.idx)}
                className={`cb-pill-tab h-8 px-1 text-[12.5px] inline-flex items-center justify-center gap-1 min-w-0 ${
                  active ? 'cb-pill-tab-active' : ''
                }`}
              >
                <span className="truncate">{item.short}</span>
                {typeof item.count === 'number' && (
                  <span className="font-mono text-[11.5px] opacity-75 shrink-0">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Step Body */}
      <AnimatedSwitch
        viewKey={step}
        mode={stepMode}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        {step === 0 && (
          <StepGroupsPanel
            templates={snapshot.templates}
            outputs={snapshot.outputs}
            poolGroups={poolGroups}
            customGroupCount={customOnlyGroups.length}
            selectedGroups={selectedGroups}
            selectedGroupNames={selectedGroupNames}
            groupSourceByName={groupSourceByName}
            groupSourceFilter={groupSourceFilter}
            groupSearch={groupSearch}
            customRuleCount={customRules.length}
            mobilePane={step0MobilePane}
            onChangeMobilePane={setStep0MobilePane}
            onChangeSourceFilter={setGroupSourceFilter}
            onChangeSearch={setGroupSearch}
            onSelectAllFromFilter={handleSelectAllFromFilter}
            onOpenCustomRules={() => setCustomRulesOpen(true)}
            onAddGroup={() => setEditingGroup({ group: null, isNew: true })}
            onEditGroup={(g) => setEditingGroup({ group: g, isNew: false })}
            onTogglePoolGroup={togglePoolGroup}
            onRemoveGroup={removeSelectedGroup}
            onDeleteTemplate={
              onDeleteTemplate ? handleDeleteTemplateSource : undefined
            }
            onClearSelected={() => {
              setSelectedGroups([]);
              setGroupSourceByName({});
              setExtraRules((prev) => prev.filter((r) => isCustomRule(r)));
            }}
            onReorderSelected={setSelectedGroups}
          />
        )}

        {step === 1 && (
          <StepNodesPanel
            allNodes={snapshot.nodes}
            eligibleNodes={eligibleNodes}
            latencies={latencies}
            mode={nodeSelectionMode}
            selectedTags={selectedTags}
            selectedNodeIds={selectedNodeIds}
            onChangeMode={setNodeSelectionMode}
            onChangeSelectedTags={setSelectedTags}
            onChangeSelectedNodeIds={setSelectedNodeIds}
          />
        )}

        {step === 2 && (
          <StepAssignBoard
            selectedGroups={selectedGroups}
            selectedNodes={eligibleNodes}
            latencies={latencies}
            onChangeGroups={setSelectedGroups}
            onRemoveGroup={removeSelectedGroup}
            onEditGroup={(g) => setEditingGroup({ group: g, isNew: false })}
            onAddGroup={() => setEditingGroup({ group: null, isNew: true })}
            onNotify={onNotify}
          />
        )}

        {step === 3 && (
          <StepFinalPanel
            name={name}
            alias={alias}
            draftId={draftId}
            groupCount={selectedGroups.length}
            nodeCount={eligibleNodes.length}
            effectiveRuleCount={effectiveRuleCount}
            customRuleCount={customRules.length}
            overrideBaseYaml={overrideBaseYaml}
            replaceBaseYaml={replaceBaseYaml}
            previewYaml={previewYaml}
            previewLoading={previewLoading}
            previewError={previewError}
            saving={saving}
            onChangeName={setName}
            onChangeAlias={setAlias}
            onChangeBaseYaml={(yaml, replace) => {
              setOverrideBaseYaml(yaml);
              setReplaceBaseYaml(replace);
            }}
            onOpenCustomRules={() => setCustomRulesOpen(true)}
            onSave={() => void persistDraft(false)}
            onCopySubUrl={() => void handleCopySubUrl()}
            onOpenQr={() => {
              void (async () => {
                if (!createdSaved || isDirty) {
                  const ok = await persistDraft(false);
                  if (!ok) return;
                }
                setQrOpen(true);
              })();
            }}
            onOpenClash={() => void handleOpenClash()}
            onDownloadYaml={handleDownloadYaml}
            onRefreshPreview={() => void refreshLivePreview()}
            onCopyYaml={() => {
              void copyToClipboard(previewYaml)
                .then(() => onNotify('YAML 已复制'))
                .catch(() => onNotify('复制失败', true));
            }}
          />
        )}
      </AnimatedSwitch>

      {/* Footer Step Navigation */}
      <div className="min-h-[58px] shrink-0 px-4 md:px-5 py-2.5 bg-surface border-t border-line flex items-center justify-between gap-3 safe-pb">
        <button
          type="button"
          disabled={step === 0}
          onClick={() => {
            if (step > 0) goToStep((step - 1) as 0 | 1 | 2 | 3);
          }}
          className="h-10 px-4 cb-btn-secondary text-[14px] font-medium inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>上一步</span>
        </button>

        <div className="flex items-center gap-2.5">
          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                if (step < 3) goToStep((step + 1) as 0 | 1 | 2 | 3);
              }}
              className="h-10 px-5 cb-btn-primary text-[14px] font-semibold inline-flex items-center gap-1.5"
            >
              <span>下一步</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => void persistDraft(true)}
              className="h-10 px-5 cb-btn-primary text-[14px] font-semibold inline-flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>保存并返回</span>
            </button>
          )}
        </div>
      </div>

      {/* Group Editor Modal */}
      {editingGroup && (
        <GroupItemModal
          initial={editingGroup.group}
          otherGroupNames={selectedGroups
            .filter(
              (g) => editingGroup.isNew || g.id !== editingGroup.group?.id,
            )
            .map((g) => g.name)}
          nodeNames={eligibleNodes.map((n) => n.name)}
          onSave={handleSaveGroupModal}
          onClose={() => setEditingGroup(null)}
        />
      )}

      {/* Custom Rules Modal */}
      {customRulesOpen && (
        <CustomRulesModal
          rules={customRules}
          groupNames={selectedGroups.map((g) => g.name)}
          onChange={handleChangeCustomRules}
          onClose={() => {
            setCustomRulesOpen(false);
            if (step === 3) void refreshLivePreview();
          }}
          onNotify={onNotify}
        />
      )}

      {/* QR Modal */}
      {qrOpen && (
        <OutputQrModal
          outputName={name.trim() || '新配置'}
          subUrl={subUrl}
          onOpenClash={() => handleOpenClash()}
          onClose={() => setQrOpen(false)}
          onNotify={onNotify}
        />
      )}

      {/* Unsaved Changes Confirm */}
      {confirmExitOpen && (
        <ModalShell
          title="未保存改动"
          onClose={() => setConfirmExitOpen(false)}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <button
                type="button"
                onClick={() => setConfirmExitOpen(false)}
                className="h-9 px-3.5 cb-btn-ghost text-[13.5px] font-medium"
              >
                继续编辑
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitOpen(false);
                  onClose();
                }}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium text-danger"
              >
                不保存离开
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitOpen(false);
                  void persistDraft(true);
                }}
                className="h-9 px-4 cb-btn-primary text-[13.5px] font-semibold"
              >
                保存并返回
              </button>
            </>
          }
        >
          <div className="text-[14.5px] text-ink">
            当前配置尚未保存，离开前是否保存？
          </div>
        </ModalShell>
      )}
    </div>
  );
};
