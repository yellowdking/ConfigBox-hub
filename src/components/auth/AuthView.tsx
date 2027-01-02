import React, { useRef, useState } from 'react';
import { Check, Copy, KeyRound, Loader2 } from 'lucide-react';
import { authApi } from '../../authApi';
import { formatError } from '../../api';
import { copyToClipboard } from '../../utils/clipboard';
import type { AuthStatus } from '../../types';
import { AnimatedSwitch } from '../common/Motion';

const LogoMark: React.FC = () => (
  <svg viewBox="0 0 28 28" className="w-8 h-8 shrink-0" aria-hidden="true">
    <polygon points="14,2 25,8.2 14,14.4 3,8.2" fill="#FFF5EA" stroke="#E38652" strokeWidth="1.2" strokeLinejoin="round" />
    <polygon points="3,8.2 14,14.4 14,26 3,19.8" fill="#F0945E" stroke="#DC7B46" strokeWidth="1.2" strokeLinejoin="round" />
    <polygon points="25,8.2 14,14.4 14,26 25,19.8" fill="#292524" stroke="#44403C" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);

export interface AuthViewProps {
  status: AuthStatus;
  onAuthenticated: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  status,
  onAuthenticated,
  onRefreshStatus,
  onNotify,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(
    !status.initialized ? 'register' : 'login',
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [unlockPw, setUnlockPw] = useState('');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [showClearMode, setShowClearMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [passkeySubmitting, setPasskeySubmitting] = useState(false);
  const passkeyAbortRef = useRef<AbortController | null>(null);
  const [error, setError] = useState('');

  const [pendingRecoveryKey, setPendingRecoveryKey] = useState<string | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const handleCopyRecovery = async () => {
    if (!pendingRecoveryKey) return;
    try {
      await copyToClipboard(pendingRecoveryKey);
      setCopiedKey(true);
      onNotify('已复制');
      window.setTimeout(() => setCopiedKey(false), 1500);
    } catch {
      onNotify('复制失败', true);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      if (!status.initialized || mode === 'register') {
        const res = await authApi.register(username.trim(), password);
        setPendingRecoveryKey(res.recoveryKey);
        setSavedConfirmed(false);
      } else {
        const res = await authApi.login(username.trim(), password);
        if (res.state === 'unlocked') {
          await onAuthenticated();
        } else {
          await onRefreshStatus();
        }
      }
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasskeyLogin = async () => {
    if (passkeySubmitting) {
      passkeyAbortRef.current?.abort();
      return;
    }
    if (submitting) return;
    setError('');
    const controller = new AbortController();
    passkeyAbortRef.current = controller;
    setPasskeySubmitting(true);
    try {
      const res = await authApi.loginWithPasskey(username.trim() || undefined, controller.signal);
      if (res.state === 'unlocked') {
        await onAuthenticated();
      } else {
        await onRefreshStatus();
      }
    } catch (err) {
      setError(formatError(err));
    } finally {
      if (passkeyAbortRef.current === controller) {
        passkeyAbortRef.current = null;
      }
      setPasskeySubmitting(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await authApi.verifyTotp(totpCode.trim());
      await onAuthenticated();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockPwSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await authApi.unlockPassword(unlockPw);
      await onAuthenticated();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await authApi.recoverVault(recoveryKeyInput.trim(), newPassword);
      await onAuthenticated();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetVaultSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !confirmClear) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await authApi.resetVault(newPassword);
      setPendingRecoveryKey(res.recoveryKey);
      setSavedConfirmed(false);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async () => {
    await authApi.logout().catch(() => undefined);
    setError('');
    setTotpCode('');
    setUnlockPw('');
    setRecoveryKeyInput('');
    setNewPassword('');
    setShowClearMode(false);
    await onRefreshStatus();
  };

  if (pendingRecoveryKey) {
    return (
      <div className="min-h-[100dvh] w-screen flex items-center justify-center p-4">
        <div className="cb-card cb-card-glow w-full max-w-[440px] p-7 space-y-5">
          <div className="flex items-center gap-3">
            <LogoMark />
            <h1 className="text-[20px] font-bold text-ink">保存恢复密钥</h1>
          </div>
          <div className="cb-panel p-4 font-mono text-[14px] text-ink break-all select-all leading-relaxed">
            {pendingRecoveryKey}
          </div>
          <button
            type="button"
            onClick={() => void handleCopyRecovery()}
            className="w-full h-10 cb-btn-secondary text-[14px] font-medium inline-flex items-center justify-center gap-2"
          >
            {copiedKey ? <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copiedKey ? '已复制' : '复制'}</span>
          </button>
          <label className="flex items-center gap-2.5 text-[14px] text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={savedConfirmed}
              onChange={(e) => setSavedConfirmed(e.target.checked)}
              className="w-[18px] h-[18px]"
            />
            <span>已保存恢复密钥</span>
          </label>
          <button
            type="button"
            disabled={!savedConfirmed}
            onClick={() => {
              setPendingRecoveryKey(null);
              void onAuthenticated();
            }}
            className="w-full h-11 cb-btn-primary text-[15px] font-semibold"
          >
            进入
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] w-screen flex items-center justify-center p-4">
      <div className="cb-card cb-card-glow w-full max-w-[420px] p-7 space-y-5">
        <div className="flex items-center gap-3">
          <LogoMark />
          <div className="text-[20px] font-bold text-ink tracking-tight">
            {status.state === 'pending_totp'
              ? '两步验证'
              : status.state === 'pending_unlock'
                ? '解锁'
                : !status.initialized
                  ? '创建管理员'
                  : 'ConfigBox Hub'}
          </div>
        </div>

        {status.state === 'pending_totp' ? (
          <form onSubmit={handleTotpSubmit} className="space-y-3.5">
            <input
              type="text"
              autoFocus
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="验证码或备用码"
              className="cb-input w-full h-11 px-4 font-mono text-[15px]"
            />
            {error && <div className="text-[13.5px] text-danger">{error}</div>}
            <button type="submit" disabled={submitting || !totpCode.trim()} className="w-full h-11 cb-btn-primary text-[15px] font-semibold inline-flex items-center justify-center gap-2">
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>验证</span>
            </button>
            <button type="button" onClick={() => void handleCancelPending()} className="w-full h-10 cb-btn-ghost text-[14px]">
              返回登录
            </button>
          </form>
        ) : status.state === 'pending_unlock' && status.unlockReason === 'passkey_no_prf' ? (
          <form onSubmit={handleUnlockPwSubmit} className="space-y-3.5">
            <input
              type="password"
              autoFocus
              value={unlockPw}
              onChange={(e) => setUnlockPw(e.target.value)}
              placeholder="输入登录密码"
              className="cb-input w-full h-11 px-4 text-[15px]"
            />
            {error && <div className="text-[13.5px] text-danger">{error}</div>}
            <button type="submit" disabled={submitting || !unlockPw} className="w-full h-11 cb-btn-primary text-[15px] font-semibold inline-flex items-center justify-center gap-2">
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>解锁</span>
            </button>
            <button type="button" onClick={() => void handleCancelPending()} className="w-full h-10 cb-btn-ghost text-[14px]">
              返回登录
            </button>
          </form>
        ) : status.state === 'pending_unlock' ? (
          <div className="space-y-3.5">
            <div className="cb-pill-group w-full grid grid-cols-2">
              <button
                type="button"
                onClick={() => { setShowClearMode(false); setError(''); }}
                className={`cb-pill-tab h-9 text-[13.5px] ${!showClearMode ? 'cb-pill-tab-active' : ''}`}
              >
                恢复数据
              </button>
              <button
                type="button"
                onClick={() => { setShowClearMode(true); setError(''); }}
                className={`cb-pill-tab h-9 text-[13.5px] ${showClearMode ? 'cb-pill-tab-active !text-danger' : ''}`}
              >
                清空重建
              </button>
            </div>
            <AnimatedSwitch
              viewKey={showClearMode ? 'unlock-clear' : 'unlock-recover'}
              mode="fade"
            >
            {!showClearMode ? (
              <form onSubmit={handleRecoverSubmit} className="space-y-3.5">
                <input
                  type="text"
                  value={recoveryKeyInput}
                  onChange={(e) => setRecoveryKeyInput(e.target.value)}
                  placeholder="恢复密钥"
                  className="cb-input w-full h-11 px-4 font-mono text-[13.5px]"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="新密码（至少 6 位）"
                  className="cb-input w-full h-11 px-4 text-[15px]"
                />
                {error && <div className="text-[13.5px] text-danger">{error}</div>}
                <button type="submit" disabled={submitting || !recoveryKeyInput.trim() || newPassword.length < 6} className="w-full h-11 cb-btn-primary text-[15px] font-semibold">
                  恢复并设置新密码
                </button>
              </form>
            ) : (
              <form onSubmit={handleResetVaultSubmit} className="space-y-3.5">
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="新密码（至少 6 位）"
                  className="cb-input w-full h-11 px-4 text-[15px]"
                />
                <label className="flex items-center gap-2.5 text-[13.5px] text-danger cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmClear}
                    onChange={(e) => setConfirmClear(e.target.checked)}
                    className="w-[18px] h-[18px] accent-[#e11d48]"
                  />
                  <span>确认清空旧配置并重新开始</span>
                </label>
                {error && <div className="text-[13.5px] text-danger">{error}</div>}
                <button type="submit" disabled={submitting || !confirmClear || newPassword.length < 6} className="w-full h-11 rounded-xl bg-rose-600 text-white text-[15px] font-semibold disabled:opacity-45">
                  清空并继续
                </button>
              </form>
            )}
            </AnimatedSwitch>
            <button type="button" onClick={() => void handleCancelPending()} className="w-full h-10 cb-btn-ghost text-[14px]">
              返回登录
            </button>
          </div>
        ) : (
          <>
            {status.initialized && status.registrationEnabled && (
              <div className="cb-pill-group w-full grid grid-cols-2">
                <button
                  type="button"
                  onClick={() => { setMode('login'); setError(''); }}
                  className={`cb-pill-tab h-9 text-[14px] ${mode === 'login' ? 'cb-pill-tab-active' : ''}`}
                >
                  登录
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('register'); setError(''); }}
                  className={`cb-pill-tab h-9 text-[14px] ${mode === 'register' ? 'cb-pill-tab-active' : ''}`}
                >
                  注册
                </button>
              </div>
            )}

            <AnimatedSwitch
              viewKey={!status.initialized ? 'init' : mode}
              mode="fade"
              className="space-y-3.5"
            >
              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                <input
                  type="text"
                  autoFocus
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="用户名"
                  className="cb-input w-full h-11 px-4 text-[15px]"
                />
                <input
                  type="password"
                  autoComplete={!status.initialized || mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={!status.initialized || mode === 'register' ? '密码（至少 6 位）' : '密码'}
                  className="cb-input w-full h-11 px-4 text-[15px]"
                />
                {error && <div className="text-[13.5px] text-danger">{error}</div>}
                <button
                  type="submit"
                  disabled={submitting || !username.trim() || password.length < 6}
                  className="w-full h-11 cb-btn-primary text-[15px] font-semibold inline-flex items-center justify-center gap-2"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{!status.initialized ? '创建并进入' : mode === 'register' ? '注册' : '登录'}</span>
                </button>
              </form>

              {status.initialized && mode === 'login' && status.passkeyAllowed && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handlePasskeyLogin()}
                  className="w-full h-10 cb-btn-secondary text-[14px] font-medium inline-flex items-center justify-center gap-2"
                >
                  {passkeySubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-accent" />
                      <span>验证中（点击取消）</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4 text-accent" />
                      <span>Passkey 登录</span>
                    </>
                  )}
                </button>
              )}
            </AnimatedSwitch>
          </>
        )}
      </div>
    </div>
  );
};
