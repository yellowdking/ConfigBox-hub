import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Eye, EyeOff, RefreshCw, Trash2 } from 'lucide-react';
import { authApi } from '../../authApi';
import { formatError } from '../../api';
import { copyToClipboard } from '../../utils/clipboard';
import { ModalShell } from '../common/ModalShell';
import { SpotlightCard } from '../common/Motion';
import type { AdminOverview, AdminUserMeta, AuthUser } from '../../types';

export interface AdminViewProps {
  currentUser: AuthUser;
  onRefreshStatus: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const AdminView: React.FC<AdminViewProps> = ({
  currentUser,
  onRefreshStatus,
  onNotify,
}) => {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUserMeta | null>(null);
  const [tempPassword, setTempPassword] = useState('');
  const [showTempPassword, setShowTempPassword] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    userId: string;
    kind: 'totp' | 'passkey';
  } | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await authApi.adminOverview();
      setOverview(res);
    } catch (err) {
      onNotify(formatError(err), true);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleToggleSetting = async (
    key: 'registrationEnabled' | 'globalPushEnabled',
    val: boolean,
  ) => {
    try {
      await authApi.adminUpdateSettings({ [key]: val });
      await Promise.all([loadOverview(), onRefreshStatus()]);
      onNotify('已更新');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || tempPassword.length < 6) return;
    try {
      await authApi.adminResetPassword(resetTarget.id, tempPassword);
      setResetTarget(null);
      setTempPassword('');
      await loadOverview();
      onNotify('已重置密码');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  if (!overview) {
    return (
      <div className="py-12 text-center text-[15px] text-muted">加载中...</div>
    );
  }

  return (
    <div className="space-y-4">
      <SpotlightCard staggerIndex={0} className="cb-card p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() =>
              void handleToggleSetting(
                'registrationEnabled',
                !overview.registrationEnabled,
              )
            }
            className={`h-10 px-4 rounded-xl text-[14px] font-medium border ${
              overview.registrationEnabled
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-subtle'
            }`}
          >
            开放注册：{overview.registrationEnabled ? '开启' : '关闭'}
          </button>
          <button
            type="button"
            onClick={() =>
              void handleToggleSetting(
                'globalPushEnabled',
                !overview.globalPushEnabled,
              )
            }
            className={`h-10 px-4 rounded-xl text-[14px] font-medium border ${
              overview.globalPushEnabled
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-subtle'
            }`}
          >
            全局推送：{overview.globalPushEnabled ? '开启' : '关闭'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadOverview()}
          className="h-10 px-4 cb-btn-secondary text-[14px] font-medium inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-4 h-4" />
          <span>刷新</span>
        </button>
      </SpotlightCard>

      {/* Mobile User Cards */}
      <div className="md:hidden space-y-3">
        {overview.users.map((u) => {
          const isSelf = u.id === currentUser.id;
          return (
            <div key={u.id} className="cb-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[15.5px] font-bold text-ink truncate">
                    {u.username}
                  </span>
                  {u.role === 'admin' && (
                    <span className="px-2 py-0.5 rounded-md cb-badge-jade text-[12px] shrink-0">
                      管理员
                    </span>
                  )}
                  {u.isDisabled && (
                    <span className="px-2 py-0.5 rounded-md cb-badge-rose text-[12px] shrink-0">
                      已停用
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void authApi
                      .adminSetCanPush(u.id, !u.canPush)
                      .then(() => loadOverview())
                      .then(() => onNotify('已更新'))
                      .catch((err) => onNotify(formatError(err), true))
                  }
                  className={`h-8 px-3 rounded-lg text-[12.5px] font-medium border shrink-0 ${
                    u.canPush
                      ? 'cb-badge-emerald'
                      : 'cb-btn-secondary text-subtle'
                  }`}
                >
                  推送：{u.canPush ? '允许' : '禁止'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                {u.totpEnabled && (
                  confirmAction?.userId === u.id && confirmAction.kind === 'totp' ? (
                    <span className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void authApi
                            .adminDisableTotp(u.id)
                            .then(() => {
                              setConfirmAction(null);
                              return loadOverview();
                            })
                            .then(() => onNotify('已关闭 2FA'))
                            .catch((err) => onNotify(formatError(err), true))
                        }
                        className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[12px] font-medium"
                      >
                        确认关闭 2FA
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction(null)}
                        className="px-2 py-1 rounded-lg cb-btn-secondary text-[12px]"
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ userId: u.id, kind: 'totp' })}
                      className="px-2.5 py-1 rounded-lg cb-badge-rose text-[12px]"
                    >
                      关闭 2FA
                    </button>
                  )
                )}
                {u.passkeyCount > 0 && (
                  confirmAction?.userId === u.id && confirmAction.kind === 'passkey' ? (
                    <span className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void authApi
                            .adminClearPasskeys(u.id)
                            .then(() => {
                              setConfirmAction(null);
                              return loadOverview();
                            })
                            .then(() => onNotify('已清除 Passkey'))
                            .catch((err) => onNotify(formatError(err), true))
                        }
                        className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[12px] font-medium"
                      >
                        确认清除 Passkey
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction(null)}
                        className="px-2 py-1 rounded-lg cb-btn-secondary text-[12px]"
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ userId: u.id, kind: 'passkey' })}
                      className="px-2.5 py-1 rounded-lg cb-badge-rose text-[12px]"
                    >
                      清除 Passkey ({u.passkeyCount})
                    </button>
                  )
                )}
                {!u.totpEnabled && u.passkeyCount === 0 && (
                  <span className="text-subtle">验证：密码</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-line">
                {!isSelf && (
                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget(u);
                      setTempPassword('');
                      setShowTempPassword(false);
                    }}
                    className="h-9 px-3 cb-btn-secondary text-[13px] font-medium"
                  >
                    重置密码
                  </button>
                )}
                {!isSelf && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void authApi
                          .adminSetDisabled(u.id, !u.isDisabled)
                          .then(() => loadOverview())
                          .then(() => onNotify('已更新'))
                          .catch((err) => onNotify(formatError(err), true))
                      }
                      className="h-9 px-3 cb-btn-secondary text-[13px] font-medium"
                    >
                      {u.isDisabled ? '启用' : '停用'}
                    </button>
                    {deleteTargetId === u.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void authApi
                              .adminDeleteUser(u.id)
                              .then(() => {
                                setDeleteTargetId(null);
                                return loadOverview();
                              })
                              .then(() => onNotify('已删除'))
                              .catch((err) => onNotify(formatError(err), true))
                          }
                          className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px]"
                        >
                          确认
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTargetId(null)}
                          className="h-9 px-3 cb-btn-secondary text-[13px]"
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDeleteTargetId(u.id)}
                        className="h-9 px-3 rounded-xl text-[13px] text-danger bg-dangerSoft inline-flex items-center gap-1 ml-auto"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>删除</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop User Table */}
      <div className="hidden md:block cb-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-panel text-[13.5px] font-semibold text-muted">
                <th className="py-3.5 px-5">用户</th>
                <th className="py-3.5 px-4">推送权限</th>
                <th className="py-3.5 px-4">验证方式</th>
                <th className="py-3.5 px-5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[14px]">
              {overview.users.map((u) => {
                const isSelf = u.id === currentUser.id;
                return (
                  <tr key={u.id} className="hover:bg-panel/50">
                    <td className="py-3.5 px-5">
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold text-ink">
                          {u.username}
                        </span>
                        {u.role === 'admin' && (
                          <span className="px-2 py-0.5 rounded-md cb-badge-jade text-[12px]">
                            管理员
                          </span>
                        )}
                        {u.isDisabled && (
                          <span className="px-2 py-0.5 rounded-md cb-badge-rose text-[12px]">
                            已停用
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        type="button"
                        onClick={() =>
                          void authApi
                            .adminSetCanPush(u.id, !u.canPush)
                            .then(() => loadOverview())
                            .then(() => onNotify('已更新'))
                            .catch((err) => onNotify(formatError(err), true))
                        }
                        className={`h-9 px-3.5 rounded-xl text-[13px] font-medium border ${
                          u.canPush
                            ? 'cb-badge-emerald'
                            : 'cb-btn-secondary text-subtle'
                        }`}
                      >
                        {u.canPush ? '允许' : '禁止'}
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-[13px] text-muted">
                      <div className="flex flex-wrap items-center gap-2">
                        {u.totpEnabled && (
                          confirmAction?.userId === u.id && confirmAction.kind === 'totp' ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void authApi
                                    .adminDisableTotp(u.id)
                                    .then(() => {
                                      setConfirmAction(null);
                                      return loadOverview();
                                    })
                                    .then(() => onNotify('已关闭 2FA'))
                                    .catch((err) => onNotify(formatError(err), true))
                                }
                                className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[12px] font-medium"
                              >
                                确认关闭
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction(null)}
                                className="px-2 py-1 rounded-lg cb-btn-secondary text-[12px]"
                              >
                                取消
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ userId: u.id, kind: 'totp' })}
                              className="px-2.5 py-1 rounded-lg cb-badge-rose text-[12.5px]"
                              title="关闭 2FA"
                            >
                              关闭 2FA
                            </button>
                          )
                        )}
                        {u.passkeyCount > 0 && (
                          confirmAction?.userId === u.id && confirmAction.kind === 'passkey' ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void authApi
                                    .adminClearPasskeys(u.id)
                                    .then(() => {
                                      setConfirmAction(null);
                                      return loadOverview();
                                    })
                                    .then(() => onNotify('已清除 Passkey'))
                                    .catch((err) => onNotify(formatError(err), true))
                                }
                                className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[12px] font-medium"
                              >
                                确认清除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction(null)}
                                className="px-2 py-1 rounded-lg cb-btn-secondary text-[12px]"
                              >
                                取消
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ userId: u.id, kind: 'passkey' })}
                              className="px-2.5 py-1 rounded-lg cb-badge-rose text-[12.5px]"
                              title="清除 Passkey"
                            >
                              清除 Passkey ({u.passkeyCount})
                            </button>
                          )
                        )}
                        {!u.totpEnabled && u.passkeyCount === 0 && (
                          <span className="text-subtle">密码</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-5">
                      <div className="flex items-center justify-end gap-2">
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u);
                              setTempPassword('');
                              setShowTempPassword(false);
                            }}
                            className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium"
                          >
                            重置密码
                          </button>
                        )}
                        {!isSelf && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void authApi
                                  .adminSetDisabled(u.id, !u.isDisabled)
                                  .then(() => loadOverview())
                                  .then(() => onNotify('已更新'))
                                  .catch((err) => onNotify(formatError(err), true))
                              }
                              className="h-9 px-3.5 cb-btn-secondary text-[13px] font-medium"
                            >
                              {u.isDisabled ? '启用' : '停用'}
                            </button>
                            {deleteTargetId === u.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void authApi
                                      .adminDeleteUser(u.id)
                                      .then(() => {
                                        setDeleteTargetId(null);
                                        return loadOverview();
                                      })
                                      .then(() => onNotify('已删除'))
                                      .catch((err) => onNotify(formatError(err), true))
                                  }
                                  className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px]"
                                >
                                  确认
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTargetId(null)}
                                  className="h-9 px-3 cb-btn-secondary text-[13px]"
                                >
                                  取消
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDeleteTargetId(u.id)}
                                title="删除"
                                className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {resetTarget && (
        <ModalShell
          title={`重置密码 · ${resetTarget.username}`}
          onClose={() => setResetTarget(null)}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="h-10 px-4 cb-btn-secondary text-[14px]"
              >
                取消
              </button>
              <button
                type="submit"
                form="admin-reset-pw-form"
                disabled={tempPassword.length < 6}
                className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
              >
                确认重置
              </button>
            </>
          }
        >
          <form id="admin-reset-pw-form" onSubmit={handleResetPassword} className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={showTempPassword ? 'text' : 'password'}
                  autoFocus
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  placeholder="临时密码（至少 6 位）"
                  className="cb-input w-full h-10 pl-3.5 pr-9 text-[14px]"
                />
                <button
                  type="button"
                  onClick={() => setShowTempPassword((v) => !v)}
                  title={showTempPassword ? '隐藏' : '显示'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle hover:text-ink"
                >
                  {showTempPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                disabled={!tempPassword}
                onClick={() =>
                  void copyToClipboard(tempPassword)
                    .then(() => onNotify('已复制'))
                    .catch(() => onNotify('复制失败', true))
                }
                title="复制临时密码"
                className="h-10 w-10 cb-btn-secondary inline-flex items-center justify-center shrink-0"
              >
                <Copy className="w-4 h-4" />
              </button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
};
