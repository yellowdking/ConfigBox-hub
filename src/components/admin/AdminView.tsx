import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { authApi } from '../../authApi';
import { formatError } from '../../api';
import { ModalShell } from '../common/ModalShell';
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
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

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
      <div className="py-12 text-center text-[13px] text-[#4C6366]">加载中...</div>
    );
  }

  return (
    <div className="space-y-3 md:space-y-4">
      <div className="cb-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() =>
              void handleToggleSetting(
                'registrationEnabled',
                !overview.registrationEnabled,
              )
            }
            className={`h-8 px-3 rounded-lg text-[12.5px] font-medium border ${
              overview.registrationEnabled
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-[#6F8588]'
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
            className={`h-8 px-3 rounded-lg text-[12.5px] font-medium border ${
              overview.globalPushEnabled
                ? 'cb-badge-emerald'
                : 'cb-btn-secondary text-[#6F8588]'
            }`}
          >
            全局推送：{overview.globalPushEnabled ? '开启' : '关闭'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadOverview()}
          className="h-8 px-3 cb-btn-secondary text-[12.5px] inline-flex items-center gap-1"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>刷新</span>
        </button>
      </div>

      <div className="cb-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#C4D2D0] bg-[#E8EEED] text-[12px] font-semibold text-[#4C6366]">
                <th className="py-2.5 px-4">用户</th>
                <th className="py-2.5 px-3">推送权限</th>
                <th className="py-2.5 px-3">验证方式</th>
                <th className="py-2.5 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C4D2D0]/80">
              {overview.users.map((u) => {
                const isSelf = u.id === currentUser.id;
                return (
                  <tr key={u.id} className="hover:bg-[#E8EEED]/50">
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold text-[#1B2C2E]">
                          {u.username}
                        </span>
                        {u.role === 'admin' && (
                          <span className="px-1.5 py-0.5 rounded cb-badge-jade text-[10.5px]">
                            管理员
                          </span>
                        )}
                        {u.isDisabled && (
                          <span className="px-1.5 py-0.5 rounded cb-badge-rose text-[10.5px]">
                            已停用
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() =>
                          void authApi
                            .adminSetCanPush(u.id, !u.canPush)
                            .then(() => loadOverview())
                            .then(() => onNotify('已更新'))
                            .catch((err) => onNotify(formatError(err), true))
                        }
                        className={`h-7 px-2.5 rounded-lg text-[12px] font-medium border ${
                          u.canPush
                            ? 'cb-badge-emerald'
                            : 'cb-btn-secondary text-[#6F8588]'
                        }`}
                      >
                        {u.canPush ? '允许' : '禁止'}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-[12px] text-[#4C6366]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {u.totpEnabled && (
                          <button
                            type="button"
                            onClick={() =>
                              void authApi
                                .adminDisableTotp(u.id)
                                .then(() => loadOverview())
                                .then(() => onNotify('已关闭 2FA'))
                                .catch((err) => onNotify(formatError(err), true))
                            }
                            className="px-2 py-0.5 rounded cb-badge-ice text-[11px]"
                            title="点击关闭 2FA"
                          >
                            关闭 2FA
                          </button>
                        )}
                        {u.passkeyCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              void authApi
                                .adminClearPasskeys(u.id)
                                .then(() => loadOverview())
                                .then(() => onNotify('已清除 Passkey'))
                                .catch((err) => onNotify(formatError(err), true))
                            }
                            className="px-2 py-0.5 rounded cb-badge-ice text-[11px]"
                            title="点击清除 Passkey"
                          >
                            清除 Passkey ({u.passkeyCount})
                          </button>
                        )}
                        {!u.totpEnabled && u.passkeyCount === 0 && (
                          <span className="text-[#6F8588]">密码</span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setTempPassword('');
                          }}
                          className="h-7 px-2.5 cb-btn-secondary text-[12px]"
                        >
                          重置密码
                        </button>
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
                              className="h-7 px-2.5 cb-btn-secondary text-[12px]"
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
                                  className="h-7 px-2 rounded-lg bg-[#AA303B] text-white text-[12px]"
                                >
                                  确认
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTargetId(null)}
                                  className="h-7 px-2 cb-btn-secondary text-[12px]"
                                >
                                  取消
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDeleteTargetId(u.id)}
                                title="删除"
                                className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-[#6F8588] hover:text-[#AA303B] hover:bg-[#F4DFE0]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
                className="h-8 px-3.5 cb-btn-secondary text-[13px]"
              >
                取消
              </button>
              <button
                type="submit"
                form="admin-reset-pw-form"
                disabled={tempPassword.length < 6}
                className="h-8 px-4 cb-btn-primary text-[13px]"
              >
                确认重置
              </button>
            </>
          }
        >
          <form id="admin-reset-pw-form" onSubmit={handleResetPassword} className="space-y-3">
            <input
              type="password"
              autoFocus
              value={tempPassword}
              onChange={(e) => setTempPassword(e.target.value)}
              placeholder="设置临时密码"
              className="cb-input w-full h-9 px-3 text-[13px]"
            />
          </form>
        </ModalShell>
      )}
    </div>
  );
};
