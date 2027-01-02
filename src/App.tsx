import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  closeEventSource,
  listenEvent as listen,
  setUnauthorizedHandler,
} from './platform';
import {
  FileCode2,
  Globe,
  Inbox,
  Moon,
  Shield,
  Share2,
  Sun,
  User,
  type LucideIcon,
} from 'lucide-react';
import { api, formatError } from './api';
import { authApi } from './authApi';
import type {
  AppModule,
  AuthStatus,
  LatencyState,
  ProxyGroupEntry,
  ProxyNode,
  PushInboxItem,
  SpeedtestMode,
  SpeedtestProgressEvent,
  SpeedtestProgressSummary,
  SpeedtestSettings,
  WorkspaceSnapshot,
} from './types';
import { ModalShell } from './components/common/ModalShell';
import { AmbientCanvas } from './components/common/AmbientCanvas';
import { AnimatedSwitch } from './components/common/Motion';
import { OutputsView } from './components/outputs/OutputsView';
import { NodesView } from './components/nodes/NodesView';
import { AuthView } from './components/auth/AuthView';
import { PushView } from './components/push/PushView';
import { AccountView } from './components/account/AccountView';
import { AdminView } from './components/admin/AdminView';

const IceJadeLogo: React.FC = () => (
  <svg
    viewBox="0 0 28 28"
    className="w-8 h-8 shrink-0"
    aria-hidden="true"
  >
    <polygon
      points="14,2 25,8.2 14,14.4 3,8.2"
      fill="#FFF5EA"
      stroke="#E38652"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
    <polygon
      points="3,8.2 14,14.4 14,26 3,19.8"
      fill="#F0945E"
      stroke="#DC7B46"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
    <polygon
      points="25,8.2 14,14.4 14,26 25,19.8"
      fill="#292524"
      stroke="#44403C"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
  </svg>
);

const SPEEDTEST_MODE_KEY = 'cb_speedtest_mode';
const SPEEDTEST_SETTINGS_KEY = 'cb_speedtest_settings';

const DEFAULT_SPEEDTEST_SETTINGS: SpeedtestSettings = {
  latencyUrl: 'https://cp.cloudflare.com/generate_204',
  downloadUrl: 'https://speed.cloudflare.com/__down?bytes=50000000',
  timeoutMs: 5000,
  durationMs: 6000,
  threads: 8,
};

function loadInitialSpeedtestMode(): SpeedtestMode {
  try {
    const raw = localStorage.getItem(SPEEDTEST_MODE_KEY);
    if (raw === 'latency' || raw === 'full' || raw === 'tcping') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'latency';
}

function loadInitialSpeedtestSettings(): SpeedtestSettings {
  try {
    const raw = localStorage.getItem(SPEEDTEST_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SpeedtestSettings>;
      return {
        latencyUrl:
          typeof parsed.latencyUrl === 'string' && parsed.latencyUrl.trim()
            ? parsed.latencyUrl.trim()
            : DEFAULT_SPEEDTEST_SETTINGS.latencyUrl,
        downloadUrl:
          typeof parsed.downloadUrl === 'string' && parsed.downloadUrl.trim()
            ? parsed.downloadUrl.trim()
            : DEFAULT_SPEEDTEST_SETTINGS.downloadUrl,
        timeoutMs:
          typeof parsed.timeoutMs === 'number' && parsed.timeoutMs >= 1000
            ? parsed.timeoutMs
            : DEFAULT_SPEEDTEST_SETTINGS.timeoutMs,
        durationMs:
          typeof parsed.durationMs === 'number' && parsed.durationMs >= 2000
            ? parsed.durationMs
            : DEFAULT_SPEEDTEST_SETTINGS.durationMs,
        threads: parsed.threads === 1 ? 1 : 8,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_SPEEDTEST_SETTINGS;
}

function settleCancelledMap(
  prev: Record<string, LatencyState>,
  keysToSettle: Iterable<string>,
): Record<string, LatencyState> {
  const next = { ...prev };
  for (const k of keysToSettle) {
    const cur = next[k];
    if (!cur?.testing) continue;
    if (typeof cur.latencyMs === 'number') {
      next[k] = { ...cur, testing: false, phase: 'done' };
    } else {
      delete next[k];
    }
  }
  return next;
}

interface ActiveSpeedtestRun {
  requestId: string;
  total: number;
  targetKeys: Set<string>;
  doneKeys: Set<string>;
  streamFinal: Map<string, LatencyState>;
  cancelled: boolean;
}

const DesktopNavRail: React.FC<{
  items: Array<{
    key: AppModule;
    label: string;
    icon: LucideIcon;
    count?: number;
  }>;
  activeTab: AppModule;
  onSelect: (tab: AppModule) => void;
}> = ({ items, activeTab, onSelect }) => {
  const navBtnRefs = useRef<Partial<Record<AppModule, HTMLButtonElement | null>>>({});
  const [navPill, setNavPill] = useState<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const updatePill = () => {
      const btn = navBtnRefs.current[activeTab];
      if (!btn) return;
      setNavPill({ top: btn.offsetTop, height: btn.offsetHeight });
    };
    updatePill();
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [activeTab, items.length]);

  return (
    <aside className="hidden md:flex w-[212px] shrink-0 cb-sidebar px-3 py-4 flex-col select-none">
      <div className="relative flex flex-col gap-1.5">
        {navPill && (
          <div
            aria-hidden="true"
            className="cb-glide-pill pointer-events-none absolute left-0 right-0 rounded-2xl z-0"
            style={{
              transform: `translate3d(0, ${navPill.top}px, 0)`,
              height: `${navPill.height}px`,
            }}
          >
            <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-accent" />
          </div>
        )}
        {items.map((item) => {
          const Icon = item.icon;
          const isSelected = activeTab === item.key;
          return (
            <button
              key={item.key}
              ref={(el) => {
                navBtnRefs.current[item.key] = el;
              }}
              type="button"
              onClick={() => onSelect(item.key)}
              className={`relative z-10 w-full h-11 px-3.5 rounded-2xl flex items-center justify-between text-[15px] transition-colors duration-200 ${
                isSelected
                  ? 'text-ink font-semibold'
                  : 'text-muted hover:text-ink hover:bg-hover font-medium'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Icon
                  className={`w-[18px] h-[18px] transition-colors duration-200 ${
                    isSelected ? 'text-accent' : 'text-subtle'
                  }`}
                />
                <span>{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span
                  className={`font-mono text-[12px] font-semibold tabular-nums px-2 py-0.5 rounded-full transition-colors duration-200 ${
                    isSelected
                      ? 'bg-accentSoft text-accentInk'
                      : 'bg-soft text-muted'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </aside>
  );
};

export function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [inbox, setInbox] = useState<PushInboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AppModule>('outputs');
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark'),
  );

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      try {
        localStorage.setItem('cb_theme', next ? 'dark' : 'light');
      } catch {
        // ignore
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', next ? '#0e0d0c' : '#faf8f4');
      return next;
    });
  }, []);

  const [latencies, setLatencies] = useState<Record<string, LatencyState>>({});
  const [testingLatency, setTestingLatency] = useState(false);
  const [latencyProgress, setLatencyProgress] =
    useState<SpeedtestProgressSummary | null>(null);

  const [speedtestMode, setSpeedtestMode] = useState<SpeedtestMode>(
    loadInitialSpeedtestMode,
  );
  const [speedtestSettings, setSpeedtestSettings] = useState<SpeedtestSettings>(
    loadInitialSpeedtestSettings,
  );

  const activeRunRef = useRef<ActiveSpeedtestRun | null>(null);
  const snapshotSeqRef = useRef(0);
  const [workbenchDirty, setWorkbenchDirty] = useState(false);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<AppModule | null>(null);
  const [fileDragActive, setFileDragActive] = useState(false);
  const [droppedFile, setDroppedFile] = useState<{
    name: string;
    content: string;
  } | null>(null);
  const [importingDrop, setImportingDrop] = useState(false);

  const [toast, setToast] = useState<{
    id: number;
    text: string;
    isError?: boolean;
  } | null>(null);

  const notify = useCallback((text: string, isError = false) => {
    setToast({ id: Date.now(), text, isError });
  }, []);

  const resetSessionClientState = useCallback(() => {
    closeEventSource();
    activeRunRef.current = null;
    setSnapshot(null);
    setInbox([]);
    setLatencies({});
    setTestingLatency(false);
    setLatencyProgress(null);
    setDroppedFile(null);
    setFileDragActive(false);
    setWorkbenchDirty(false);
    setPendingTabSwitch(null);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((cur) => (cur?.id === toast.id ? null : cur));
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const st = await authApi.status();
      setAuthStatus(st);
      if (!st.authenticated) {
        resetSessionClientState();
      }
      return st;
    } catch (err) {
      notify(formatError(err), true);
      return null;
    }
  }, [notify, resetSessionClientState]);

  const refreshInbox = useCallback(async () => {
    try {
      const res = await authApi.listInbox();
      setInbox(res.items);
    } catch {
      // ignore
    }
  }, []);

  const refreshSnapshot = useCallback(async () => {
    const seq = ++snapshotSeqRef.current;
    try {
      const snap = await api.getSnapshot();
      if (seq === snapshotSeqRef.current) {
        setSnapshot(snap);
      }
    } catch (err) {
      notify(formatError(err), true);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const handleAuthenticated = useCallback(async () => {
    const seq = ++snapshotSeqRef.current;
    try {
      const st = await authApi.status();
      if (st.authenticated && st.user) {
        const [snap, inboxRes] = await Promise.all([
          api.getSnapshot(),
          authApi.listInbox().catch(() => ({ items: [] as PushInboxItem[] })),
        ]);
        if (seq === snapshotSeqRef.current) {
          setSnapshot(snap);
        }
        setInbox(inboxRes.items);
        setAuthStatus(st);
        setLoading(false);
      } else {
        resetSessionClientState();
        setAuthStatus(st);
        setLoading(false);
      }
    } catch (err) {
      notify(formatError(err), true);
      setLoading(false);
    }
  }, [notify, resetSessionClientState]);

  const handleLogout = useCallback(async () => {
    await authApi.logout().catch(() => undefined);
    resetSessionClientState();
    try {
      const st = await authApi.status();
      setAuthStatus(st);
    } catch {
      setAuthStatus((prev) =>
        prev
          ? { ...prev, authenticated: false, state: 'logged_out', user: null }
          : prev,
      );
    }
    setActiveTab('outputs');
  }, [resetSessionClientState]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetSessionClientState();
      void refreshAuthStatus();
    });
    return () => setUnauthorizedHandler(null);
  }, [refreshAuthStatus, resetSessionClientState]);

  useEffect(() => {
    void (async () => {
      const st = await refreshAuthStatus();
      if (st?.authenticated) {
        await Promise.all([refreshSnapshot(), refreshInbox()]);
      } else {
        setLoading(false);
      }
    })();
  }, [refreshAuthStatus, refreshInbox, refreshSnapshot]);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    let unlistenPush: (() => void) | undefined;
    listen('push-inbox-updated', () => {
      void refreshInbox();
      notify('收到新推送');
    })
      .then((fn) => {
        unlistenPush = fn;
      })
      .catch(() => undefined);

    return () => {
      unlistenPush?.();
    };
  }, [authStatus?.authenticated, notify, refreshInbox]);

  const runSnapshotAction = useCallback(
    async (
      fn: () => Promise<WorkspaceSnapshot>,
      successMsg?: string,
    ): Promise<boolean> => {
      const seq = ++snapshotSeqRef.current;
      try {
        const next = await fn();
        if (seq === snapshotSeqRef.current) {
          setSnapshot(next);
        }
        if (successMsg) notify(successMsg);
        return true;
      } catch (err) {
        notify(formatError(err), true);
        return false;
      }
    },
    [notify],
  );

  const requestTabSwitch = useCallback(
    (next: AppModule) => {
      if (next === activeTab) return;
      if (activeTab === 'outputs' && workbenchDirty) {
        setPendingTabSwitch(next);
        return;
      }
      setActiveTab(next);
    },
    [activeTab, workbenchDirty],
  );

  const handleExportUris = useCallback(
    async (nodes: ProxyNode[]): Promise<string[]> => {
      try {
        return await api.exportNodesUris(nodes);
      } catch (err) {
        notify(formatError(err), true);
        return [];
      }
    },
    [notify],
  );

  useEffect(() => {
    try {
      localStorage.setItem(SPEEDTEST_MODE_KEY, speedtestMode);
    } catch {
      // Ignore storage errors
    }
  }, [speedtestMode]);

  useEffect(() => {
    try {
      localStorage.setItem(
        SPEEDTEST_SETTINGS_KEY,
        JSON.stringify(speedtestSettings),
      );
    } catch {
      // Ignore storage errors
    }
  }, [speedtestSettings]);

  const handleChangeSpeedtestSettings = useCallback(
    (patch: Partial<SpeedtestSettings>) => {
      setSpeedtestSettings((prev) => ({ ...prev, ...patch }));
    },
    [],
  );

  // Live streaming listener for speedtest-progress events
  useEffect(() => {
    if (!authStatus?.authenticated) return;
    let unlistenProgress: (() => void) | undefined;
    listen<SpeedtestProgressEvent>('speedtest-progress', (event) => {
      const ev = event.payload;
      const run = activeRunRef.current;
      if (!ev || !run || run.cancelled || ev.requestId !== run.requestId) {
        return;
      }

      const rawObj = ev as unknown as Record<string, unknown>;
      const rawSpeedMBps =
        typeof ev.speedMBps === 'number'
          ? ev.speedMBps
          : typeof rawObj.speedMbps === 'number'
            ? rawObj.speedMbps
            : null;
      const downMbps =
        typeof ev.downMbps === 'number'
          ? ev.downMbps
          : rawSpeedMBps !== null
            ? rawSpeedMBps * 8
            : null;
      const speedMBps =
        rawSpeedMBps !== null
          ? rawSpeedMBps
          : downMbps !== null
            ? downMbps / 8
            : null;
      const latencyMs =
        typeof ev.latencyMs === 'number' && ev.latencyMs >= 0
          ? ev.latencyMs
          : null;
      const egressIp =
        typeof ev.egressIp === 'string' && ev.egressIp.trim().length > 0
          ? ev.egressIp.trim()
          : null;
      const errText =
        typeof ev.error === 'string' && ev.error.trim().length > 0
          ? ev.error.trim()
          : null;
      const isDone = Boolean(ev.done || ev.phase === 'done');

      const buildNextState = (prev?: LatencyState): LatencyState => {
        if (!isDone) {
          return {
            testing: true,
            phase: ev.phase === 'speed' ? 'speed' : 'latency',
            latencyMs: latencyMs ?? prev?.latencyMs ?? null,
            speedMBps: speedMBps ?? prev?.speedMBps ?? null,
            downMbps: downMbps ?? prev?.downMbps ?? null,
            egressIp: egressIp ?? prev?.egressIp ?? null,
            error: null,
          };
        }
        const finalLatency = latencyMs ?? prev?.latencyMs ?? null;
        return {
          testing: false,
          phase: 'done',
          latencyMs: finalLatency,
          speedMBps: speedMBps ?? prev?.speedMBps ?? null,
          downMbps: downMbps ?? prev?.downMbps ?? null,
          egressIp: egressIp ?? prev?.egressIp ?? null,
          error: errText ?? (finalLatency === null ? '超时' : null),
        };
      };

      const key = ev.id;
      if (isDone && run.targetKeys.has(key)) {
        run.doneKeys.add(key);
        setLatencyProgress({ done: run.doneKeys.size, total: run.total });
      }

      setLatencies((prev) => {
        const nextState = buildNextState(prev[key]);
        if (isDone) run.streamFinal.set(key, nextState);
        return { ...prev, [key]: nextState };
      });
    })
      .then((fn) => {
        unlistenProgress = fn;
      })
      .catch(() => {
        // Ignore listener setup failures
      });

    return () => {
      unlistenProgress?.();
    };
  }, [authStatus?.authenticated]);

  const cancelPreviousRunState = useCallback(() => {
    const prevRun = activeRunRef.current;
    if (!prevRun) return;
    prevRun.cancelled = true;
    activeRunRef.current = null;
    setTestingLatency(false);
    setLatencyProgress(null);
    setLatencies((prev) => settleCancelledMap(prev, prevRun.targetKeys));
  }, []);

  const handleCancelSpeedtest = useCallback(async () => {
    const hadRun = activeRunRef.current !== null;
    cancelPreviousRunState();
    try {
      await api.cancelNodesSpeedtest();
    } catch {
      // Ignore cancellation errors
    }
    if (hadRun) notify('已停止测速');
  }, [cancelPreviousRunState, notify]);

  const activeOutput = useMemo(
    () =>
      snapshot?.outputs.find((o) => o.id === snapshot.activeOutputId) ??
      snapshot?.outputs[0],
    [snapshot],
  );

  const activeOutputTemplate = useMemo(
    () =>
      snapshot?.templates.find((t) => t.id === activeOutput?.templateId) ??
      snapshot?.templates[0],
    [snapshot, activeOutput],
  );

  const handleTestNodes = useCallback(
    async (nodes: ProxyNode[], modeOverride?: SpeedtestMode) => {
      if (nodes.length === 0) return;
      cancelPreviousRunState();

      const mode = modeOverride ?? speedtestMode;
      const requestId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const targetKeys = new Set(nodes.map((n) => n.id));

      const run: ActiveSpeedtestRun = {
        requestId,
        total: nodes.length,
        targetKeys,
        doneKeys: new Set(),
        streamFinal: new Map(),
        cancelled: false,
      };
      activeRunRef.current = run;

      setTestingLatency(true);
      setLatencyProgress({ done: 0, total: nodes.length });
      setLatencies((prev) => {
        const next = { ...prev };
        for (const n of nodes) {
          next[n.id] = { testing: true, phase: 'latency' };
        }
        return next;
      });

      const concurrency =
        mode === 'full' ? 1 : mode === 'tcping' ? 24 : 20;
      const contextGroups: ProxyGroupEntry[] =
        activeOutput?.groupMode === 'board'
          ? activeOutput.customGroups
          : activeOutputTemplate?.proxyGroups ?? [];

      try {
        const map = await api.runNodesSpeedtest({
          requestId,
          mode,
          nodes,
          contextProxies: snapshot?.nodes ?? nodes,
          contextGroups,
          latencyUrl: speedtestSettings.latencyUrl,
          downloadUrl: speedtestSettings.downloadUrl,
          timeoutMs: speedtestSettings.timeoutMs,
          durationMs: speedtestSettings.durationMs,
          threads: speedtestSettings.threads,
          concurrency,
        });

        if (run.cancelled || activeRunRef.current?.requestId !== requestId) {
          return;
        }

        let okCount = 0;
        setLatencies((prev) => {
          const next = { ...prev };
          for (const n of nodes) {
            const st =
              map[n.id] ??
              run.streamFinal.get(n.id) ?? {
                testing: false,
                phase: 'done',
                latencyMs: null,
                error: '超时',
              };
            if (typeof st.latencyMs === 'number') okCount++;
            next[n.id] = st;
          }
          return next;
        });

        if (nodes.length > 1) {
          notify(`已连通 ${okCount}/${nodes.length}`);
        }
      } catch (err) {
        if (run.cancelled || activeRunRef.current?.requestId !== requestId) {
          return;
        }
        setLatencies((prev) => {
          const next = { ...prev };
          for (const n of nodes) {
            next[n.id] = {
              testing: false,
              phase: 'done',
              latencyMs: null,
              error: '失败',
            };
          }
          return next;
        });
        notify(formatError(err), true);
      } finally {
        if (activeRunRef.current?.requestId === requestId) {
          activeRunRef.current = null;
          setTestingLatency(false);
          setLatencyProgress(null);
        }
      }
    },
    [
      activeOutput,
      activeOutputTemplate,
      cancelPreviousRunState,
      notify,
      snapshot?.nodes,
      speedtestMode,
      speedtestSettings,
    ],
  );

  // Global drag-and-drop YAML import
  const isWorkspaceReady = Boolean(
    authStatus?.authenticated && authStatus?.user && snapshot,
  );

  useEffect(() => {
    if (!isWorkspaceReady) return;
    const isFileDrag = (e: DragEvent): boolean =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'));

    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setFileDragActive(true);
    };

    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setFileDragActive(false);
    };

    const onDrop = async (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setFileDragActive(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const target = files.find((f) => /\.(ya?ml|txt|conf)$/i.test(f.name));
      if (!target) return;
      const content = await target.text();
      const name = target.name.replace(/\.(ya?ml|txt|conf)$/i, '') || '导入配置';
      setDroppedFile({ name, content });
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [isWorkspaceReady]);

  const screenKey: 'boot' | 'auth' | 'workspace' =
    !authStatus || (authStatus.authenticated && !snapshot && loading)
      ? 'boot'
      : authStatus.authenticated && authStatus.user && snapshot
        ? 'workspace'
        : 'auth';

  const currentUser = screenKey === 'workspace' ? authStatus?.user ?? null : null;

  const navItems: Array<{
    key: AppModule;
    label: string;
    icon: LucideIcon;
    count?: number;
  }> =
    currentUser && snapshot
      ? [
          {
            key: 'outputs',
            label: '配置',
            icon: Share2,
            count: snapshot.outputs.length,
          },
          {
            key: 'nodes',
            label: '节点池',
            icon: Globe,
            count: snapshot.nodes.length,
          },
          {
            key: 'push',
            label: '推送',
            icon: Inbox,
            count: inbox.length > 0 ? inbox.length : undefined,
          },
          {
            key: 'account',
            label: '账号',
            icon: User,
          },
          ...(currentUser.role === 'admin'
            ? [
                {
                  key: 'admin' as AppModule,
                  label: '管理',
                  icon: Shield,
                },
              ]
            : []),
        ]
      : [];

  return (
    <div className="h-[100dvh] w-screen overflow-hidden relative text-ink">
      <AmbientCanvas />
      <AnimatedSwitch
        viewKey={screenKey}
        mode="zoom"
        className="h-[100dvh] w-screen relative z-10"
      >
        {screenKey === 'boot' && (
          <div className="h-[100dvh] w-screen flex items-center justify-center text-muted text-[15px] font-medium">
            加载中...
          </div>
        )}

        {screenKey === 'auth' && authStatus && (
          <div className="relative h-[100dvh] w-screen overflow-y-auto">
            <div className="absolute top-4 right-4 z-40">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="切换深色/浅色模式"
                title="切换深色/浅色模式"
                className={`relative inline-flex h-7 w-12 items-center rounded-full border border-line transition-colors shadow-inner shrink-0 ${
                  isDark ? 'bg-stone-800' : 'bg-stone-300/80'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 transform rounded-full bg-[#fffdf9] shadow transition-transform duration-300 ease-out items-center justify-center ${
                    isDark ? 'translate-x-6' : 'translate-x-1'
                  }`}
                >
                  {isDark ? (
                    <Moon className="w-3 h-3 text-stone-700" />
                  ) : (
                    <Sun className="w-3 h-3 text-accent" />
                  )}
                </span>
              </button>
            </div>
            <AuthView
              status={authStatus}
              onAuthenticated={handleAuthenticated}
              onRefreshStatus={async () => {
                await refreshAuthStatus();
              }}
              onNotify={notify}
            />
          </div>
        )}

        {screenKey === 'workspace' && snapshot && currentUser && (
          <div className="h-[100dvh] w-screen flex flex-col text-ink overflow-hidden relative">
            {/* TopBar (60px) */}
            <header className="h-[60px] shrink-0 px-4 md:px-6 cb-topbar flex items-center justify-between gap-3 md:gap-4 select-none z-20">
              <div className="flex items-center gap-2.5 md:gap-3 min-w-0 flex-1">
                <IceJadeLogo />
                <span className="hidden sm:inline text-[18px] font-bold text-ink tracking-tight shrink-0">
                  ConfigBox Hub
                </span>
                {snapshot.outputs.length > 0 && (
                  <select
                    value={snapshot.activeOutputId}
                    onChange={(e) =>
                      void runSnapshotAction(() => api.selectOutput(e.target.value))
                    }
                    aria-label="当前配置"
                    className="sm:ml-1 cb-input h-10 px-3 text-[14px] font-medium flex-1 min-w-0 sm:flex-initial sm:max-w-[280px]"
                  >
                    {snapshot.outputs.map((out) => (
                      <option key={out.id} value={out.id}>
                        {out.name} ({snapshot.compiledNodeCounts[out.id] ?? 0})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('outputs')}
            className={`h-9 px-3 sm:px-3.5 rounded-full border text-[13.5px] font-medium inline-flex items-center gap-2 transition-colors ${
              snapshot.subServerRunning
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-muted'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                snapshot.subServerRunning
                  ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                  : 'bg-subtle'
              }`}
            />
            <span className="hidden sm:inline">
              {snapshot.subServerRunning ? '订阅已开启' : '订阅已关闭'}
            </span>
            <span className="sm:hidden">订阅</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="切换深色/浅色模式"
            title="切换深色/浅色模式"
            className={`relative inline-flex h-7 w-12 items-center rounded-full border border-line transition-colors shadow-inner shrink-0 ${
              isDark ? 'bg-stone-800' : 'bg-stone-300/80'
            }`}
          >
            <span
              className={`inline-flex h-5 w-5 transform rounded-full bg-[#fffdf9] shadow transition-transform duration-300 ease-out items-center justify-center ${
                isDark ? 'translate-x-6' : 'translate-x-1'
              }`}
            >
              {isDark ? (
                <Moon className="w-3 h-3 text-stone-700" />
              ) : (
                <Sun className="w-3 h-3 text-accent" />
              )}
            </span>
          </button>
        </div>
      </header>

      {/* Main Layout Below TopBar */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative z-10">
        {/* Desktop Left Navigation Rail (212px) with Gliding Spring Pill */}
        <DesktopNavRail
          items={navItems}
          activeTab={activeTab}
          onSelect={requestTabSwitch}
        />

        {/* Right Scrollable Workspace */}
        <main className="flex-1 min-w-0 overflow-y-auto overscroll-y-contain bg-transparent">
          <div className="max-w-[1600px] mx-auto px-4 py-4 md:px-6 md:py-5">
            <AnimatedSwitch viewKey={activeTab} mode="fade">
              {activeTab === 'outputs' && (
              <OutputsView
                snapshot={snapshot}
                latencies={latencies}
                onSelectOutput={(outputId) =>
                  runSnapshotAction(() => api.selectOutput(outputId))
                }
                onCreateOutput={(output) =>
                  runSnapshotAction(
                    () => api.createOutput(output),
                    `已创建 ${output.name}`,
                  )
                }
                onUpdateOutput={(output) =>
                  runSnapshotAction(() => api.updateOutput(output))
                }
                onDeleteOutput={(outputId) =>
                  runSnapshotAction(
                    () => api.deleteOutput(outputId),
                    '已删除订阅',
                  )
                }
                onDeleteTemplate={(templateId) =>
                  runSnapshotAction(
                    () => api.deleteTemplate(templateId),
                    '已删除模板',
                  )
                }
                onCloneOutput={async (outputId, newName, clearNodes) => {
                  try {
                    const res = await api.cloneOutput(
                      outputId,
                      newName,
                      clearNodes,
                    );
                    setSnapshot(res.snapshot);
                    notify('已克隆配置');
                    return (
                      res.snapshot.outputs.find(
                        (o) => o.id === res.clonedOutputId,
                      ) ?? null
                    );
                  } catch (err) {
                    notify(formatError(err), true);
                    return null;
                  }
                }}
                onToggleSub={async (enabled) => {
                  try {
                    await authApi.toggleSubscription(enabled);
                    await Promise.all([refreshAuthStatus(), refreshSnapshot()]);
                    notify(enabled ? '订阅已开启' : '订阅已关闭');
                  } catch (err) {
                    notify(formatError(err), true);
                  }
                }}
                onResetSubToken={async () => {
                  try {
                    await authApi.resetSubscription();
                    await refreshSnapshot();
                    notify('订阅链接已重置');
                  } catch (err) {
                    notify(formatError(err), true);
                  }
                }}
                onImportFullClashUrl={(
                  url,
                  name,
                  alsoCreateTemplate,
                  alsoCreateOutput,
                ) =>
                  runSnapshotAction(
                    () =>
                      api.importFullClashUrl(
                        url,
                        name,
                        alsoCreateTemplate,
                        alsoCreateOutput,
                      ),
                    '已导入订阅',
                  )
                }
                onImportTemplateYaml={(
                  name,
                  rawYaml,
                  alsoImportNodes,
                  nodeTag,
                  alsoCreateOutput = true,
                ) =>
                  runSnapshotAction(
                    () =>
                      api.importTemplateYaml(
                        name,
                        rawYaml,
                        alsoImportNodes,
                        nodeTag,
                        alsoCreateOutput,
                      ),
                    `已导入 ${name}`,
                  )
                }
                onOpenClashImport={(subUrl) =>
                  api.openClashImport(subUrl).catch((err) => notify(formatError(err), true))
                }
                onWorkbenchDirtyChange={setWorkbenchDirty}
                onNotify={notify}
              />
            )}

            {activeTab === 'nodes' && (
              <NodesView
                snapshot={snapshot}
                latencies={latencies}
                testingLatency={testingLatency}
                latencyProgress={latencyProgress}
                speedtestMode={speedtestMode}
                speedtestSettings={speedtestSettings}
                onChangeSpeedtestMode={setSpeedtestMode}
                onChangeSpeedtestSettings={handleChangeSpeedtestSettings}
                onCancelSpeedtest={handleCancelSpeedtest}
                onTestNodes={handleTestNodes}
                onImportNodesRaw={(rawText, tags) =>
                  runSnapshotAction(
                    () => api.importNodesRaw(rawText, tags),
                    '已导入节点',
                  )
                }
                onUpdateNode={(node) =>
                  runSnapshotAction(
                    () => api.updateGlobalNode(node),
                    '节点已更新',
                  )
                }
                onRenameNode={(nodeId, newName) =>
                  runSnapshotAction(() => api.renameGlobalNode(nodeId, newName))
                }
                onDeleteNodes={(nodeIds) =>
                  runSnapshotAction(
                    () => api.deleteGlobalNodes(nodeIds),
                    `已删除 ${nodeIds.length} 个节点`,
                  )
                }
                onReorderNodes={(orderedIds) =>
                  runSnapshotAction(() => api.reorderGlobalNodes(orderedIds))
                }
                onReorderNodesByTags={(tagOrder) =>
                  runSnapshotAction(() => api.reorderNodesByTags(tagOrder))
                }
                onBatchTagNodes={(nodeIds, tags, mode) =>
                  runSnapshotAction(
                    () => api.batchTagNodes(nodeIds, tags, mode),
                    '已更新标签',
                  )
                }
                onBatchRenameNodes={(
                  nodeIds,
                  prefix,
                  findText,
                  replaceText,
                ) =>
                  runSnapshotAction(
                    () =>
                      api.batchRenameNodes(
                        nodeIds,
                        prefix,
                        findText,
                        replaceText,
                      ),
                    '已批量重命名',
                  )
                }
                onBatchBindRelay={(nodeIds, entryProxy) =>
                  runSnapshotAction(
                    () => api.batchBindRelay(nodeIds, entryProxy),
                    entryProxy ? `已绑定前置: ${entryProxy}` : '已解绑前置',
                  )
                }
                onConvertDomainToIp={(nodeIds, chosenIp) =>
                  runSnapshotAction(
                    () => api.convertNodesDomainToIp(nodeIds, chosenIp),
                    '已转换真实 IP',
                  )
                }
                onRestoreDomain={(nodeIds) =>
                  runSnapshotAction(
                    () => api.restoreNodesDomain(nodeIds),
                    '已恢复原域名',
                  )
                }
                onExportUris={handleExportUris}
                onUpsertExternalSub={(sub, fetchNow = true) =>
                  runSnapshotAction(
                    () => api.upsertExternalSubscription(sub, fetchNow),
                    '已保存外部订阅',
                  )
                }
                onRefreshExternalSub={(subId) =>
                  runSnapshotAction(
                    () => api.refreshExternalSubscription(subId),
                    '已更新节点',
                  )
                }
                onRefreshAllExternalSubs={async () => {
                  const ok = await runSnapshotAction(
                    () => api.refreshAllExternalSubscriptions(),
                    '已更新全部订阅',
                  );
                  if (!ok) {
                    await refreshSnapshot();
                  }
                  return ok;
                }}
                onDeleteExternalSub={(subId, removeNodes) =>
                  runSnapshotAction(
                    () => api.deleteExternalSubscription(subId, removeNodes),
                    '已删除外部订阅',
                  )
                }
                onNotify={notify}
              />
            )}

            {activeTab === 'push' && (
              <PushView
                user={currentUser}
                globalPushEnabled={Boolean(authStatus?.globalPushEnabled)}
                snapshot={snapshot}
                inbox={inbox}
                onRefreshInbox={refreshInbox}
                onSnapshotUpdated={setSnapshot}
                onNotify={notify}
              />
            )}

            {activeTab === 'account' && (
              <AccountView
                user={currentUser}
                passkeyAllowed={Boolean(authStatus?.passkeyAllowed)}
                snapshot={snapshot}
                onRefreshStatus={async () => {
                  await refreshAuthStatus();
                }}
                onRefreshSnapshot={refreshSnapshot}
                onLogout={handleLogout}
                onNotify={notify}
              />
            )}

            {activeTab === 'admin' && currentUser.role === 'admin' && (
              <AdminView
                currentUser={currentUser}
                onRefreshStatus={async () => {
                  await refreshAuthStatus();
                }}
                onNotify={notify}
              />
            )}
            </AnimatedSwitch>
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="主导航"
        className={`md:hidden shrink-0 cb-bottom-nav grid gap-1 px-2 pt-1.5 select-none z-20 ${
          navItems.length >= 5 ? 'grid-cols-5' : 'grid-cols-4'
        }`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isSelected = activeTab === item.key;
          const showBadge =
            item.key === 'push' && typeof item.count === 'number' && item.count > 0;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => requestTabSwitch(item.key)}
              className={`relative h-14 rounded-2xl flex flex-col items-center justify-center gap-1 transition-colors ${
                isSelected
                  ? 'cb-nav-active'
                  : 'text-muted active:bg-hover font-medium border border-transparent'
              }`}
            >
              <span className="relative inline-flex">
                <Icon
                  className={`w-5 h-5 ${
                    isSelected ? 'text-accent' : 'text-subtle'
                  }`}
                />
                {showBadge && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-mono font-semibold inline-flex items-center justify-center leading-none">
                    {item.count! > 99 ? '99+' : item.count}
                  </span>
                )}
              </span>
              <span className="text-[12px] leading-none">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Dropped YAML File Import Choice Modal */}
      {droppedFile && (
        <ModalShell
          title={droppedFile.name}
          onClose={() => {
            if (!importingDrop) setDroppedFile(null);
          }}
          disabled={importingDrop}
          maxWidthClass="max-w-sm"
          footer={
            <button
              type="button"
              disabled={importingDrop}
              onClick={() => setDroppedFile(null)}
              className="h-10 px-4 cb-btn-secondary text-[14px] font-medium"
            >
              取消
            </button>
          }
        >
          <div className="space-y-3">
            <button
              type="button"
              disabled={importingDrop}
              onClick={async () => {
                setImportingDrop(true);
                try {
                  const ok = await runSnapshotAction(
                    () =>
                      api.importTemplateYaml(
                        droppedFile.name,
                        droppedFile.content,
                        true,
                        droppedFile.name,
                      ),
                    `已导入模板与节点 ${droppedFile.name}`,
                  );
                  if (ok) setDroppedFile(null);
                } finally {
                  setImportingDrop(false);
                }
              }}
              className="w-full h-11 cb-btn-primary text-[14px] font-medium inline-flex items-center justify-center gap-2"
            >
              <FileCode2 className="w-4 h-4" />
              <span>作为模板并提取节点</span>
            </button>

            <button
              type="button"
              disabled={importingDrop}
              onClick={async () => {
                setImportingDrop(true);
                try {
                  const ok = await runSnapshotAction(
                    () =>
                      api.importNodesRaw(droppedFile.content, [
                        droppedFile.name,
                      ]),
                    `已提取节点 (${droppedFile.name})`,
                  );
                  if (ok) setDroppedFile(null);
                } finally {
                  setImportingDrop(false);
                }
              }}
              className="w-full h-11 cb-btn-secondary text-[14px] font-medium inline-flex items-center justify-center gap-2"
            >
              <Globe className="w-4 h-4 text-accent" />
              <span>仅提取节点</span>
            </button>
          </div>
        </ModalShell>
      )}
          </div>
        )}
      </AnimatedSwitch>

      {/* File Drop Overlay (always anchored to real viewport) */}
      {fileDragActive && (
        <div className="fixed inset-0 z-40 bg-accent/10 backdrop-blur-sm border-2 border-dashed border-accent m-3 rounded-3xl flex items-center justify-center pointer-events-none">
          <div className="px-6 py-4 rounded-2xl cb-popover text-[16px] font-semibold text-accentInk">
            松开导入配置或节点
          </div>
        </div>
      )}

      {/* Unsaved Workbench Navigation Switch Confirm */}
      {pendingTabSwitch && (
        <ModalShell
          title="未保存改动"
          onClose={() => setPendingTabSwitch(null)}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <button
                type="button"
                onClick={() => setPendingTabSwitch(null)}
                className="h-9 px-4 cb-btn-ghost text-[13.5px] font-medium"
              >
                继续编辑
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingTabSwitch;
                  setPendingTabSwitch(null);
                  setWorkbenchDirty(false);
                  setActiveTab(target);
                }}
                className="h-9 px-4 rounded-xl bg-rose-600 text-white text-[13.5px] font-semibold"
              >
                放弃并切换
              </button>
            </>
          }
        >
          <div className="text-[14px] text-ink">
            当前编排配置有未保存改动，切换页面将丢失这些修改。
          </div>
        </ModalShell>
      )}

      {/* Bottom-Right Toast */}
      {toast && (
        <div
          className={`cb-toast-in fixed left-4 right-4 md:left-auto md:right-6 z-50 px-4 py-3 rounded-2xl cb-popover text-[14px] font-semibold transition-all flex items-center justify-between md:justify-start gap-3 ${
            screenKey === 'workspace'
              ? 'bottom-[76px] md:bottom-6'
              : 'bottom-5'
          } ${
            toast.isError
              ? 'border-rose-400/40 text-danger'
              : 'text-ink'
          }`}
        >
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}

export default App;
