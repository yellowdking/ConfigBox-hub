import { triggerUnauthorized } from './platform';
import type {
  AdminOverview,
  AuthStatus,
  AuthUser,
  PasskeyItem,
  PushInboxItem,
  WorkspaceSnapshot,
} from './types';

async function reqJson<T>(
  url: string,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
  body?: unknown,
  ignore401 = false,
): Promise<T> {
  const resp = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (resp.status === 401 && !ignore401) {
    triggerUnauthorized();
  }

  let data: { ok?: boolean; result?: T; error?: string } | null = null;
  try {
    data = (await resp.json()) as { ok?: boolean; result?: T; error?: string };
  } catch {
    throw new Error(`请求失败 (${resp.status})`);
  }
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.error || `操作失败 (${resp.status})`);
  }
  return data.result as T;
}

function b64UrlToBytes(b64u: string): Uint8Array {
  const padLen = (4 - (b64u.length % 4)) % 4;
  const b64 = (b64u + '='.repeat(padLen)).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64Url(buf: ArrayBuffer | ArrayBufferView): string {
  const view =
    buf instanceof ArrayBuffer
      ? new Uint8Array(buf)
      : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let bin = '';
  for (let i = 0; i < view.length; i++) bin += String.fromCharCode(view[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

function extractPrfEnabled(cred: PublicKeyCredential): boolean {
  try {
    const ext = cred.getClientExtensionResults() as {
      prf?: { enabled?: boolean; results?: { first?: unknown } };
    } | null;
    return Boolean(ext?.prf?.enabled || ext?.prf?.results?.first);
  } catch {
    return false;
  }
}

function extractPrfFirstB64(cred: PublicKeyCredential): string | null {
  try {
    const ext = cred.getClientExtensionResults() as {
      prf?: { results?: { first?: ArrayBuffer | ArrayBufferView | number[] } };
    } | null;
    const first = ext?.prf?.results?.first;
    if (!first) return null;
    if (first instanceof ArrayBuffer || ArrayBuffer.isView(first)) {
      return bytesToB64Url(first);
    }
    if (Array.isArray(first) && first.length >= 16) {
      return bytesToB64Url(new Uint8Array(first));
    }
  } catch {
    // Ignore extension extraction errors from third-party password managers
  }
  return null;
}

export const authApi = {
  status(): Promise<AuthStatus> {
    return reqJson<AuthStatus>('/api/auth/status', 'GET', undefined, true);
  },

  register(
    username: string,
    password: string,
  ): Promise<{ state: string; user: AuthUser; recoveryKey: string }> {
    return reqJson('/api/auth/register', 'POST', { username, password }, true);
  },

  login(
    username: string,
    password: string,
  ): Promise<{ state: string; unlockReason?: string; user: AuthUser }> {
    return reqJson('/api/auth/login', 'POST', { username, password }, true);
  },

  verifyTotp(code: string): Promise<{ state: string; user: AuthUser }> {
    return reqJson('/api/auth/verify-totp', 'POST', { code }, true);
  },

  unlockPassword(password: string): Promise<{ state: string; user: AuthUser }> {
    return reqJson('/api/auth/unlock-password', 'POST', { password }, true);
  },

  recoverVault(
    recoveryKey: string,
    newPassword: string,
  ): Promise<{ state: string; user: AuthUser }> {
    return reqJson(
      '/api/auth/recover-vault',
      'POST',
      { recoveryKey, newPassword },
      true,
    );
  },

  resetVault(
    newPassword: string,
  ): Promise<{ state: string; user: AuthUser; recoveryKey: string }> {
    return reqJson(
      '/api/auth/reset-vault',
      'POST',
      { newPassword, confirm: true },
      true,
    );
  },

  logout(): Promise<{ loggedOut: boolean }> {
    return reqJson('/api/auth/logout', 'POST', {}, true);
  },

  changePassword(currentPassword: string, newPassword: string): Promise<{ updated: boolean }> {
    return reqJson('/api/account/change-password', 'POST', {
      currentPassword,
      newPassword,
    });
  },

  regenerateRecoveryKey(): Promise<{ recoveryKey: string }> {
    return reqJson('/api/account/regenerate-recovery-key', 'POST', {});
  },

  totpSetup(): Promise<{ secret: string; otpauthUrl: string }> {
    return reqJson('/api/account/totp/setup', 'POST', {});
  },

  totpConfirm(code: string): Promise<{ totpEnabled: boolean; backupCodes: string[] }> {
    return reqJson('/api/account/totp/confirm', 'POST', { code });
  },

  totpDisable(): Promise<{ totpEnabled: boolean }> {
    return reqJson('/api/account/totp/disable', 'POST', {});
  },

  toggleSubscription(enabled: boolean): Promise<{ subEnabled: boolean }> {
    return reqJson('/api/account/subscription/toggle', 'POST', { enabled });
  },

  resetSubscription(): Promise<{ subToken: string; subEnabled: boolean }> {
    return reqJson('/api/account/subscription/reset', 'POST', {});
  },

  updatePreferences(allowReceivePush: boolean): Promise<{ allowReceivePush: boolean }> {
    return reqJson('/api/account/preferences', 'POST', { allowReceivePush });
  },

  // Passkey
  listPasskeys(): Promise<{ passkeys: PasskeyItem[]; allowed: boolean }> {
    return reqJson('/api/passkey/list');
  },

  deletePasskey(id: string): Promise<{ deleted: boolean }> {
    return reqJson(`/api/passkey/${encodeURIComponent(id)}`, 'DELETE');
  },

  async registerPasskey(name: string): Promise<{ id: string; name: string; hasPrf: boolean }> {
    const start = await reqJson<{
      flowId: string;
      options: { publicKey: Record<string, unknown> };
      prfSalt: string;
    }>('/api/passkey/register/start', 'POST', { name });

    const pk = start.options.publicKey;
    const creationOptions: PublicKeyCredentialCreationOptions = {
      rp: pk.rp as PublicKeyCredentialRpEntity,
      pubKeyCredParams: pk.pubKeyCredParams as PublicKeyCredentialParameters[],
      authenticatorSelection: pk.authenticatorSelection as AuthenticatorSelectionCriteria | undefined,
      attestation: pk.attestation as AttestationConveyancePreference | undefined,
      timeout: 60000,
      challenge: toArrayBuffer(b64UrlToBytes(String(pk.challenge))),
      user: {
        ...((pk.user as Record<string, unknown>) as unknown as PublicKeyCredentialUserEntity),
        id: toArrayBuffer(b64UrlToBytes(String((pk.user as Record<string, unknown>).id))),
      },
      ...(Array.isArray(pk.excludeCredentials) && pk.excludeCredentials.length > 0
        ? {
            excludeCredentials: (
              pk.excludeCredentials as Array<{ id: string; type: PublicKeyCredentialType }>
            ).map((c) => ({
              type: c.type,
              id: toArrayBuffer(b64UrlToBytes(c.id)),
            })),
          }
        : {}),
      extensions: {
        prf: {
          eval: {
            first: toArrayBuffer(b64UrlToBytes(start.prfSalt)),
          },
        },
      } as AuthenticationExtensionsClientInputs,
    };

    const cred = (await navigator.credentials.create({
      publicKey: creationOptions,
    })) as PublicKeyCredential | null;
    if (!cred) {
      throw new Error('已取消 Passkey 创建');
    }

    const resp = cred.response as AuthenticatorAttestationResponse;
    const prfOutput = extractPrfFirstB64(cred);
    const prfEnabled = extractPrfEnabled(cred);

    const payload = {
      id: cred.id,
      rawId: bytesToB64Url(cred.rawId),
      type: cred.type,
      response: {
        attestationObject: bytesToB64Url(resp.attestationObject),
        clientDataJSON: bytesToB64Url(resp.clientDataJSON),
        transports: typeof resp.getTransports === 'function' ? resp.getTransports() : undefined,
      },
      extensions: {},
    };

    const created = await reqJson<{ id: string; name: string; hasPrf: boolean }>(
      '/api/passkey/register/finish',
      'POST',
      {
        flowId: start.flowId,
        credential: payload,
        prfOutput,
      },
    );

    if (!created.hasPrf && prfEnabled) {
      try {
        const upgraded = await authApi.enablePasskeyPrf(created.id);
        return { ...created, hasPrf: upgraded.hasPrf };
      } catch {
        // Keep the registered passkey even if the second PRF verification step was skipped
      }
    }
    return created;
  },

  async enablePasskeyPrf(id: string): Promise<{ id: string; hasPrf: boolean }> {
    const start = await reqJson<{
      flowId: string;
      options: { publicKey: Record<string, unknown> };
      prfSalt: string;
    }>(`/api/passkey/${encodeURIComponent(id)}/prf/start`, 'POST', {});

    const pk = start.options.publicKey;
    const rawAllow = Array.isArray(pk.allowCredentials)
      ? (pk.allowCredentials as Array<{
          id: string;
          type: PublicKeyCredentialType;
          transports?: AuthenticatorTransport[];
        }>)
      : [];

    const reqOptions: PublicKeyCredentialRequestOptions = {
      challenge: toArrayBuffer(b64UrlToBytes(String(pk.challenge))),
      rpId: typeof pk.rpId === 'string' ? pk.rpId : undefined,
      timeout: 60000,
      userVerification:
        (pk.userVerification as UserVerificationRequirement | undefined) ?? 'preferred',
      ...(rawAllow.length > 0
        ? {
            allowCredentials: rawAllow.map((c) => ({
              type: c.type,
              id: toArrayBuffer(b64UrlToBytes(c.id)),
              ...(c.transports ? { transports: c.transports } : {}),
            })),
          }
        : {}),
      extensions: {
        prf: {
          eval: {
            first: toArrayBuffer(b64UrlToBytes(start.prfSalt)),
          },
        },
      } as AuthenticationExtensionsClientInputs,
    };

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 65000);
    let cred: PublicKeyCredential | null = null;
    try {
      cred = (await navigator.credentials.get({
        publicKey: reqOptions,
        signal: controller.signal,
      })) as PublicKeyCredential | null;
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error('Passkey 响应超时，请重试');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
    if (!cred) {
      throw new Error('已取消验证');
    }

    const resp = cred.response as AuthenticatorAssertionResponse;
    const prfOutput = extractPrfFirstB64(cred);
    const payload = {
      id: cred.id,
      rawId: bytesToB64Url(cred.rawId),
      type: cred.type,
      response: {
        authenticatorData: bytesToB64Url(resp.authenticatorData),
        clientDataJSON: bytesToB64Url(resp.clientDataJSON),
        signature: bytesToB64Url(resp.signature),
        userHandle: resp.userHandle ? bytesToB64Url(resp.userHandle) : null,
      },
      extensions: {},
    };

    return reqJson(`/api/passkey/${encodeURIComponent(id)}/prf/finish`, 'POST', {
      flowId: start.flowId,
      credential: payload,
      prfOutput,
    });
  },

  async loginWithPasskey(
    username?: string,
    externalSignal?: AbortSignal,
  ): Promise<{
    state: string;
    unlockReason?: string;
    user: AuthUser;
  }> {
    const cleanUsername = username?.trim() || undefined;
    const start = await reqJson<{
      flowId: string;
      options: { publicKey: Record<string, unknown> };
      prfSalt: string;
      usePrf?: boolean;
    }>(
      '/api/passkey/login/start',
      'POST',
      cleanUsername ? { username: cleanUsername } : {},
      true,
    );

    const pk = start.options.publicKey;
    const rawAllow = Array.isArray(pk.allowCredentials)
      ? (pk.allowCredentials as Array<{
          id: string;
          type: PublicKeyCredentialType;
          transports?: AuthenticatorTransport[];
        }>)
      : [];

    const reqOptions: PublicKeyCredentialRequestOptions = {
      challenge: toArrayBuffer(b64UrlToBytes(String(pk.challenge))),
      rpId: typeof pk.rpId === 'string' ? pk.rpId : undefined,
      timeout: 60000,
      userVerification:
        (pk.userVerification as UserVerificationRequirement | undefined) ?? 'preferred',
      ...(rawAllow.length > 0
        ? {
            allowCredentials: rawAllow.map((c) => ({
              type: c.type,
              id: toArrayBuffer(b64UrlToBytes(c.id)),
              ...(c.transports ? { transports: c.transports } : {}),
            })),
          }
        : {}),
      ...(start.usePrf
        ? {
            extensions: {
              prf: {
                eval: {
                  first: toArrayBuffer(b64UrlToBytes(start.prfSalt)),
                },
              },
            } as AuthenticationExtensionsClientInputs,
          }
        : {}),
    };

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = window.setTimeout(() => controller.abort(), 65000);

    let cred: PublicKeyCredential | null = null;
    try {
      cred = (await navigator.credentials.get({
        publicKey: reqOptions,
        signal: controller.signal,
      })) as PublicKeyCredential | null;
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error(externalSignal?.aborted ? '已取消 Passkey 登录' : 'Passkey 响应超时，请重试');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }

    if (!cred) {
      throw new Error('已取消 Passkey 登录');
    }

    const resp = cred.response as AuthenticatorAssertionResponse;
    const prfOutput = start.usePrf ? extractPrfFirstB64(cred) : null;

    const payload = {
      id: cred.id,
      rawId: bytesToB64Url(cred.rawId),
      type: cred.type,
      response: {
        authenticatorData: bytesToB64Url(resp.authenticatorData),
        clientDataJSON: bytesToB64Url(resp.clientDataJSON),
        signature: bytesToB64Url(resp.signature),
        userHandle: resp.userHandle ? bytesToB64Url(resp.userHandle) : null,
      },
      extensions: {},
    };

    return reqJson(
      '/api/passkey/login/finish',
      'POST',
      {
        flowId: start.flowId,
        credential: payload,
        prfOutput,
      },
      true,
    );
  },

  // Push
  sendPush(args: {
    toUsername: string;
    kind: 'output' | 'nodes';
    outputId?: string;
    includeNodes?: boolean;
    nodeIds?: string[];
  }): Promise<{ sent: boolean; id: string }> {
    return reqJson('/api/push/send', 'POST', args);
  },

  listInbox(): Promise<{ items: PushInboxItem[] }> {
    return reqJson('/api/push/inbox');
  },

  importInboxItem(itemId: string): Promise<{ snapshot: WorkspaceSnapshot }> {
    return reqJson('/api/push/import', 'POST', { itemId });
  },

  dismissInboxItem(itemId: string): Promise<{ deleted: boolean }> {
    return reqJson('/api/push/dismiss', 'POST', { itemId });
  },

  // Admin
  adminOverview(): Promise<AdminOverview> {
    return reqJson('/api/admin/overview');
  },

  adminUpdateSettings(patch: {
    registrationEnabled?: boolean;
    globalPushEnabled?: boolean;
  }): Promise<{ registrationEnabled: boolean; globalPushEnabled: boolean }> {
    return reqJson('/api/admin/settings', 'POST', patch);
  },

  adminSetCanPush(userId: string, enabled: boolean): Promise<{ canPush: boolean }> {
    return reqJson(`/api/admin/users/${encodeURIComponent(userId)}/can-push`, 'POST', {
      enabled,
    });
  },

  adminSetDisabled(userId: string, enabled: boolean): Promise<{ isDisabled: boolean }> {
    return reqJson(`/api/admin/users/${encodeURIComponent(userId)}/disabled`, 'POST', {
      enabled,
    });
  },

  adminResetPassword(userId: string, tempPassword: string): Promise<{ reset: boolean }> {
    return reqJson(
      `/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
      'POST',
      { tempPassword },
    );
  },

  adminDisableTotp(userId: string): Promise<{ totpEnabled: boolean }> {
    return reqJson(
      `/api/admin/users/${encodeURIComponent(userId)}/disable-totp`,
      'POST',
      {},
    );
  },

  adminClearPasskeys(userId: string): Promise<{ cleared: boolean }> {
    return reqJson(
      `/api/admin/users/${encodeURIComponent(userId)}/clear-passkeys`,
      'POST',
      {},
    );
  },

  adminDeleteUser(userId: string): Promise<{ deleted: boolean }> {
    return reqJson(`/api/admin/users/${encodeURIComponent(userId)}`, 'DELETE');
  },
};
