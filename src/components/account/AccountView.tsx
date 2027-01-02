import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { authApi } from '../../authApi';
import { formatError } from '../../api';
import { copyToClipboard } from '../../utils/clipboard';
import { QrCodeSvg } from '../common/QrCodeSvg';
import { SpotlightCard } from '../common/Motion';
import type { AuthUser, PasskeyItem, WorkspaceSnapshot } from '../../types';

export interface AccountViewProps {
  user: AuthUser;
  passkeyAllowed: boolean;
  snapshot: WorkspaceSnapshot;
  onRefreshStatus: () => Promise<void>;
  onRefreshSnapshot: () => Promise<void>;
  onLogout: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const AccountView: React.FC<AccountViewProps> = ({
  user,
  passkeyAllowed,
  snapshot,
  onRefreshStatus,
  onRefreshSnapshot,
  onLogout,
  onNotify,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [confirmDisableTotp, setConfirmDisableTotp] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [pkName, setPkName] = useState('');
  const [upgradingPkId, setUpgradingPkId] = useState<string | null>(null);
  const [confirmResetSub, setConfirmResetSub] = useState(false);
  const [confirmRegenRecovery, setConfirmRegenRecovery] = useState(false);
  const [confirmDeletePkId, setConfirmDeletePkId] = useState<string | null>(null);

  const loadPasskeys = useCallback(async () => {
    try {
      const res = await authApi.listPasskeys();
      setPasskeys(res.passkeys);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPw) return;
    setChangingPw(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      onNotify('密码已更新');
    } catch (err) {
      onNotify(formatError(err), true);
    } finally {
      setChangingPw(false);
    }
  };

  const handleStartTotp = async () => {
    try {
      const res = await authApi.totpSetup();
      setTotpSetup(res);
      setTotpCode('');
      setBackupCodes(null);
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleConfirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await authApi.totpConfirm(totpCode.trim());
      setTotpSetup(null);
      setTotpCode('');
      setBackupCodes(res.backupCodes);
      await onRefreshStatus();
      onNotify('2FA 已开启');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleDisableTotp = async () => {
    try {
      await authApi.totpDisable();
      setBackupCodes(null);
      await onRefreshStatus();
      onNotify('2FA 已关闭');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleAddPasskey = async () => {
    try {
      const created = await authApi.registerPasskey(pkName.trim() || 'Passkey');
      setPkName('');
      await loadPasskeys();
      onNotify(created.hasPrf ? '已添加 Passkey（支持免密）' : '已添加 Passkey');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleEnablePasskeyPrf = async (id: string) => {
    if (upgradingPkId) return;
    setUpgradingPkId(id);
    try {
      await authApi.enablePasskeyPrf(id);
      await loadPasskeys();
      onNotify('已启用免密登录');
    } catch (err) {
      onNotify(formatError(err), true);
    } finally {
      setUpgradingPkId(null);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    try {
      await authApi.deletePasskey(id);
      await loadPasskeys();
      onNotify('已删除');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleToggleSub = async () => {
    try {
      await authApi.toggleSubscription(!snapshot.subEnabled);
      await Promise.all([onRefreshStatus(), onRefreshSnapshot()]);
      onNotify(snapshot.subEnabled ? '订阅已关闭' : '订阅已开启');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleResetSub = async () => {
    try {
      await authApi.resetSubscription();
      setConfirmResetSub(false);
      await onRefreshSnapshot();
      onNotify('订阅链接已重置');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleToggleReceivePush = async () => {
    try {
      await authApi.updatePreferences(!user.allowReceivePush);
      await onRefreshStatus();
      onNotify('已更新');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  const handleRegenRecovery = async () => {
    try {
      const res = await authApi.regenerateRecoveryKey();
      setRecoveryKey(res.recoveryKey);
      onNotify('已生成新恢复密钥');
    } catch (err) {
      onNotify(formatError(err), true);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Profile & Subscription */}
      <SpotlightCard staggerIndex={0} className="cb-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[17px] font-bold text-ink">
              {user.username}
            </div>
            <div className="text-[13px] text-subtle mt-0.5">
              {user.role === 'admin' ? '管理员' : '普通用户'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onLogout()}
            className="h-9 px-3.5 cb-btn-secondary text-[13.5px] font-medium inline-flex items-center gap-1.5"
          >
            <LogOut className="w-4 h-4" />
            <span>退出</span>
          </button>
        </div>

        <div className="border-t border-line pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-ink">订阅地址</span>
            <button
              type="button"
              onClick={() => void handleToggleSub()}
              className={`h-9 px-3.5 rounded-xl text-[13.5px] font-medium border ${
                snapshot.subEnabled ? 'cb-badge-emerald' : 'cb-btn-secondary text-subtle'
              }`}
            >
              {snapshot.subEnabled ? '已开启' : '已关闭'}
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[14px] text-muted">重置订阅链接</span>
            {confirmResetSub ? (
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void handleResetSub()} className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px] font-medium">
                  确认
                </button>
                <button type="button" onClick={() => setConfirmResetSub(false)} className="h-9 px-3 cb-btn-secondary text-[13px]">
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetSub(true)}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px] inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" />
                <span>重置</span>
              </button>
            )}
          </div>
        </div>

        <div className="border-t border-line pt-4 flex items-center justify-between">
          <span className="text-[14px] font-medium text-ink">接收他人推送</span>
          <button
            type="button"
            onClick={() => void handleToggleReceivePush()}
            className={`h-9 px-3.5 rounded-xl text-[13.5px] font-medium border ${
              user.allowReceivePush ? 'cb-badge-emerald' : 'cb-btn-secondary text-subtle'
            }`}
          >
            {user.allowReceivePush ? '已允许' : '已拒绝'}
          </button>
        </div>

        <div className="border-t border-line pt-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-medium text-ink">恢复密钥</span>
            {confirmRegenRecovery ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRegenRecovery(false);
                    void handleRegenRecovery();
                  }}
                  className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px] font-medium"
                >
                  确认重新生成
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRegenRecovery(false)}
                  className="h-9 px-3 cb-btn-secondary text-[13px]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmRegenRecovery(true)}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px]"
              >
                重新生成
              </button>
            )}
          </div>
          {recoveryKey && (
            <div className="cb-panel p-3 flex items-center gap-2">
              <span className="font-mono text-[13px] break-all flex-1 select-all">
                {recoveryKey}
              </span>
              <button
                type="button"
                onClick={() => void copyToClipboard(recoveryKey).then(() => onNotify('已复制'))}
                title="复制"
                className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-muted hover:text-accent shrink-0"
              >
                <Copy className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRecoveryKey(null)}
                className="h-8 px-2.5 cb-btn-secondary text-[12.5px] shrink-0"
              >
                收起
              </button>
            </div>
          )}
        </div>
      </SpotlightCard>

      {/* Password */}
      <SpotlightCard staggerIndex={1} className="cb-card p-5 space-y-4">
        <h2 className="text-[16px] font-semibold text-ink">修改密码</h2>
        <form onSubmit={handleChangePassword} className="space-y-3">
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="当前密码"
            className="cb-input w-full h-10 px-3.5 text-[14px]"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="新密码（至少 6 位）"
            className="cb-input w-full h-10 px-3.5 text-[14px]"
          />
          <button
            type="submit"
            disabled={changingPw || !currentPassword || newPassword.length < 6}
            className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
          >
            更新密码
          </button>
        </form>
      </SpotlightCard>

      {/* 2FA */}
      <SpotlightCard staggerIndex={2} className="cb-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[16px] font-semibold text-ink inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-accent" />
              <span>两步验证</span>
            </h2>
            {user.totpEnabled && (
              <span className="px-2 py-0.5 rounded-md cb-badge-emerald text-[12px] font-medium">
                已开启
              </span>
            )}
          </div>
          {user.totpEnabled ? (
            confirmDisableTotp ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDisableTotp(false);
                    void handleDisableTotp();
                  }}
                  className="h-9 px-3 rounded-xl bg-rose-600 text-white text-[13px] font-medium"
                >
                  确认关闭
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisableTotp(false)}
                  className="h-9 px-3 cb-btn-secondary text-[13px]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDisableTotp(true)}
                className="h-9 px-3.5 cb-btn-secondary text-[13.5px] text-danger"
              >
                关闭两步验证
              </button>
            )
          ) : !totpSetup ? (
            <button
              type="button"
              onClick={() => void handleStartTotp()}
              className="h-9 px-4 cb-btn-primary text-[13.5px] font-semibold"
            >
              开启
            </button>
          ) : null}
        </div>

        {totpSetup && (
          <form onSubmit={handleConfirmTotp} className="space-y-3.5">
            <div className="flex flex-col items-center gap-3 cb-panel p-4">
              <QrCodeSvg value={totpSetup.otpauthUrl} size={180} />
              <div className="font-mono text-[13px] text-muted break-all select-all">
                {totpSetup.secret}
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <input
                type="text"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="6 位验证码"
                className="cb-input flex-1 h-10 px-3.5 font-mono text-[14px]"
              />
              <button
                type="button"
                onClick={() => {
                  setTotpSetup(null);
                  setTotpCode('');
                }}
                className="h-10 px-3.5 cb-btn-secondary text-[14px]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={totpCode.trim().length < 6}
                className="h-10 px-5 cb-btn-primary text-[14px] font-semibold"
              >
                确认
              </button>
            </div>
          </form>
        )}

        {backupCodes && (
          <div className="cb-panel p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-medium text-ink">备用码</span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void copyToClipboard(backupCodes.join('\n')).then(() => onNotify('已复制'))
                  }
                  className="text-[13px] text-accent inline-flex items-center gap-1"
                >
                  <Check className="w-4 h-4" />
                  <span>复制全部</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBackupCodes(null)}
                  className="h-7 px-2.5 cb-btn-secondary text-[12.5px]"
                >
                  收起
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono text-[13px] text-ink">
              {backupCodes.map((c) => (
                <div key={c}>{c}</div>
              ))}
            </div>
          </div>
        )}
      </SpotlightCard>

      {/* Passkey */}
      <SpotlightCard staggerIndex={3} className="cb-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-ink inline-flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-accent" />
            <span>Passkey</span>
          </h2>
          {!passkeyAllowed && (
            <span className="text-[12.5px] text-subtle">需 HTTPS 域名</span>
          )}
        </div>

        {passkeyAllowed && (
          <div className="flex items-center gap-2.5">
            <input
              type="text"
              value={pkName}
              onChange={(e) => setPkName(e.target.value)}
              placeholder="设备名称"
              className="cb-input flex-1 h-10 px-3.5 text-[14px]"
            />
            <button
              type="button"
              onClick={() => void handleAddPasskey()}
              className="h-10 px-4 cb-btn-primary text-[13.5px] font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>添加</span>
            </button>
          </div>
        )}

        {passkeys.length === 0 ? (
          <div className="cb-panel py-6 text-center text-[13.5px] text-subtle">
            未绑定
          </div>
        ) : (
          <div className="space-y-2">
            {passkeys.map((pk) => (
              <div key={pk.id} className="cb-panel px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <div className="text-[14px] font-medium text-ink truncate">
                    {pk.name}
                  </div>
                  {pk.hasPrf && (
                    <span className="px-2 py-0.5 rounded-md cb-badge-emerald text-[11.5px] font-medium shrink-0">
                      免密
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!pk.hasPrf && passkeyAllowed && confirmDeletePkId !== pk.id && (
                    <button
                      type="button"
                      disabled={upgradingPkId !== null}
                      onClick={() => void handleEnablePasskeyPrf(pk.id)}
                      className="h-8 px-2.5 cb-btn-secondary text-[12.5px] font-medium"
                    >
                      {upgradingPkId === pk.id ? '验证中...' : '启用免密'}
                    </button>
                  )}
                  {confirmDeletePkId === pk.id ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeletePkId(null);
                          void handleDeletePasskey(pk.id);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-rose-600 text-white text-[12.5px] font-medium"
                      >
                        删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePkId(null)}
                        className="h-8 px-2.5 cb-btn-secondary text-[12.5px]"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePkId(pk.id)}
                      className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-subtle hover:text-danger hover:bg-dangerSoft shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </SpotlightCard>
    </div>
  );
};
