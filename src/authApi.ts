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
      ...(pk as unknown as PublicKeyCredentialCreationOptions),
      challenge: toArrayBuffer(b64UrlToBytes(String(pk.challenge))),
      user: {
        ...((pk.user as Record<string, unknown>) as unknown as PublicKeyCredentialUserEntity),
        id: toArrayBuffer(b64UrlToBytes(String((pk.user as Record<string, unknown>).id))),
      },
      excludeCredentials: Array.isArray(pk.excludeCredentials)
        ? (pk.excludeCredentials as Array<{ id: string; type: PublicKeyCredentialType }>).map(
            (c) => ({
              ...c,
              id: toArrayBuffer(b64UrlToBytes(c.id)),
            }),
          )
        : undefined,
      extensions: {
        ...(pk.extensions as AuthenticationExtensionsClientInputs | undefined),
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
    const ext = cred.getClientExtensionResults() as {
      prf?: { results?: { first?: ArrayBuffer | ArrayBufferView } };
    };
    const prfFirst = ext?.prf?.results?.first;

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

    return reqJson('/api/passkey/register/finish', 'POST', {
      flowId: start.flowId,
      credential: payload,
      prfOutput: prfFirst ? bytesToB64Url(prfFirst) : null,
    });
  },

  async loginWithPasskey(): Promise<{
    state: string;
    unlockReason?: string;
    user: AuthUser;
  }> {
    const start = await reqJson<{
      flowId: string;
      options: { publicKey: Record<string, unknown> };
      prfSalt: string;
    }>('/api/passkey/login/start', 'POST', {}, true);

    const pk = start.options.publicKey;
    const reqOptions: PublicKeyCredentialRequestOptions = {
      ...(pk as unknown as PublicKeyCredentialRequestOptions),
      challenge: toArrayBuffer(b64UrlToBytes(String(pk.challenge))),
      extensions: {
        ...(pk.extensions as AuthenticationExtensionsClientInputs | undefined),
        prf: {
          eval: {
            first: toArrayBuffer(b64UrlToBytes(start.prfSalt)),
          },
        },
      } as AuthenticationExtensionsClientInputs,
    };

    const cred = (await navigator.credentials.get({
      publicKey: reqOptions,
    })) as PublicKeyCredential | null;
    if (!cred) {
      throw new Error('已取消 Passkey 登录');
    }

    const resp = cred.response as AuthenticatorAssertionResponse;
    const ext = cred.getClientExtensionResults() as {
      prf?: { results?: { first?: ArrayBuffer | ArrayBufferView } };
    };
    const prfFirst = ext?.prf?.results?.first;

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
        prfOutput: prfFirst ? bytesToB64Url(prfFirst) : null,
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
