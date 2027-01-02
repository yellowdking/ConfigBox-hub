use crate::models::now_millis;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;

pub const SETTING_REGISTRATION_ENABLED: &str = "registration_enabled";
pub const SETTING_GLOBAL_PUSH_ENABLED: &str = "global_push_enabled";

#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: String,
    pub username: String,
    pub username_lower: String,
    pub role: String,
    pub is_disabled: bool,
    pub can_push: bool,
    pub allow_receive_push: bool,
    pub sub_enabled: bool,
    pub sub_id: String,
    pub auth_hash: String,
    pub kdf_salt: Vec<u8>,
    pub pw_wrapped_dek: Option<Vec<u8>>,
    pub rec_wrapped_dek: Vec<u8>,
    pub x25519_pub: [u8; 32],
    pub enc_x25519_priv: Vec<u8>,
    pub vault_reset_pending: bool,
    pub totp_enabled: bool,
    pub totp_secret_enc: Option<Vec<u8>>,
    pub totp_backup_hashes: Vec<String>,
    pub created_at: i64,
    pub last_login_at: i64,
}

#[derive(Debug, Clone)]
pub struct NewUser {
    pub id: String,
    pub username: String,
    pub role: String,
    pub can_push: bool,
    pub sub_id: String,
    pub auth_hash: String,
    pub kdf_salt: Vec<u8>,
    pub pw_wrapped_dek: Vec<u8>,
    pub rec_wrapped_dek: Vec<u8>,
    pub x25519_pub: [u8; 32],
    pub enc_x25519_priv: Vec<u8>,
}

#[derive(Debug, Clone)]
pub struct AdminUserMeta {
    pub id: String,
    pub username: String,
    pub role: String,
    pub is_disabled: bool,
    pub can_push: bool,
    pub totp_enabled: bool,
    pub passkey_count: usize,
    pub vault_reset_pending: bool,
    pub created_at: i64,
    pub last_login_at: i64,
}

#[derive(Debug, Clone)]
pub struct PasskeyRecord {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub cred_id: Vec<u8>,
    pub cred_json: String,
    pub prf_wrapped_dek: Option<Vec<u8>>,
    pub created_at: i64,
    pub last_used_at: i64,
}

#[derive(Debug, Clone)]
pub struct PushInboxRecord {
    pub id: String,
    pub to_user_id: String,
    pub from_user_id: String,
    pub from_username: String,
    pub eph_pub: [u8; 32],
    pub nonce: [u8; 12],
    pub ciphertext: Vec<u8>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct SubSnapshotRecord {
    pub key_hash: String,
    pub blob: Vec<u8>,
}

pub struct DbStore {
    conn: Mutex<Connection>,
}

impl DbStore {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建数据库目录失败: {e}"))?;
        }
        let conn = Connection::open(db_path).map_err(|e| format!("打开数据库失败: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(|e| format!("初始化数据库参数失败: {e}"))?;
        let store = Self {
            conn: Mutex::new(conn),
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory().map_err(|e| format!("打开内存数据库失败: {e}"))?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .map_err(|e| format!("初始化内存数据库失败: {e}"))?;
        let store = Self {
            conn: Mutex::new(conn),
        };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS system_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                username_lower TEXT NOT NULL UNIQUE,
                role TEXT NOT NULL,
                is_disabled INTEGER NOT NULL DEFAULT 0,
                can_push INTEGER NOT NULL DEFAULT 0,
                allow_receive_push INTEGER NOT NULL DEFAULT 1,
                sub_enabled INTEGER NOT NULL DEFAULT 1,
                sub_id TEXT NOT NULL UNIQUE,
                auth_hash TEXT NOT NULL,
                kdf_salt BLOB NOT NULL,
                pw_wrapped_dek BLOB,
                rec_wrapped_dek BLOB NOT NULL,
                x25519_pub BLOB NOT NULL,
                enc_x25519_priv BLOB NOT NULL,
                vault_reset_pending INTEGER NOT NULL DEFAULT 0,
                totp_enabled INTEGER NOT NULL DEFAULT 0,
                totp_secret_enc BLOB,
                totp_backup_hashes TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                last_login_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS passkeys (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                cred_id BLOB NOT NULL UNIQUE,
                cred_json TEXT NOT NULL,
                prf_wrapped_dek BLOB,
                created_at INTEGER NOT NULL,
                last_used_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS push_inbox (
                id TEXT PRIMARY KEY,
                to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                from_user_id TEXT NOT NULL,
                from_username TEXT NOT NULL,
                eph_pub BLOB NOT NULL,
                nonce BLOB NOT NULL,
                ciphertext BLOB NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_push_inbox_to ON push_inbox(to_user_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS sub_snapshots (
                sub_id TEXT NOT NULL,
                key_hash TEXT NOT NULL,
                blob BLOB NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (sub_id, key_hash)
            );",
        )
        .map_err(|e| format!("初始化表结构失败: {e}"))?;

        conn.execute(
            "INSERT OR IGNORE INTO system_settings(key, value) VALUES (?1, 'true')",
            params![SETTING_REGISTRATION_ENABLED],
        )
        .map_err(|e| format!("写入默认设置失败: {e}"))?;
        conn.execute(
            "INSERT OR IGNORE INTO system_settings(key, value) VALUES (?1, 'true')",
            params![SETTING_GLOBAL_PUSH_ENABLED],
        )
        .map_err(|e| format!("写入默认设置失败: {e}"))?;
        Ok(())
    }

    pub fn get_bool_setting(&self, key: &str, default_val: bool) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM system_settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("读取设置失败: {e}"))?;
        Ok(match val.as_deref() {
            Some("true") | Some("1") => true,
            Some("false") | Some("0") => false,
            _ => default_val,
        })
    }

    pub fn set_bool_setting(&self, key: &str, value: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let s = if value { "true" } else { "false" };
        conn.execute(
            "INSERT INTO system_settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, s],
        )
        .map_err(|e| format!("保存设置失败: {e}"))?;
        Ok(())
    }

    pub fn count_users(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM users", [], |row| row.get(0))
            .map_err(|e| format!("统计用户失败: {e}"))?;
        Ok(count.max(0) as usize)
    }

    fn map_user(row: &rusqlite::Row<'_>) -> rusqlite::Result<UserRecord> {
        let pub_vec: Vec<u8> = row.get(13)?;
        let mut x25519_pub = [0u8; 32];
        if pub_vec.len() == 32 {
            x25519_pub.copy_from_slice(&pub_vec);
        }
        let backup_json: String = row.get(18)?;
        let totp_backup_hashes: Vec<String> = serde_json::from_str(&backup_json).unwrap_or_default();

        Ok(UserRecord {
            id: row.get(0)?,
            username: row.get(1)?,
            username_lower: row.get(2)?,
            role: row.get(3)?,
            is_disabled: row.get::<_, i64>(4)? != 0,
            can_push: row.get::<_, i64>(5)? != 0,
            allow_receive_push: row.get::<_, i64>(6)? != 0,
            sub_enabled: row.get::<_, i64>(7)? != 0,
            sub_id: row.get(8)?,
            auth_hash: row.get(9)?,
            kdf_salt: row.get(10)?,
            pw_wrapped_dek: row.get(11)?,
            rec_wrapped_dek: row.get(12)?,
            x25519_pub,
            enc_x25519_priv: row.get(14)?,
            vault_reset_pending: row.get::<_, i64>(15)? != 0,
            totp_enabled: row.get::<_, i64>(16)? != 0,
            totp_secret_enc: row.get(17)?,
            totp_backup_hashes,
            created_at: row.get(19)?,
            last_login_at: row.get(20)?,
        })
    }

    const USER_COLS: &'static str = "id, username, username_lower, role, is_disabled, can_push, allow_receive_push, sub_enabled, sub_id, auth_hash, kdf_salt, pw_wrapped_dek, rec_wrapped_dek, x25519_pub, enc_x25519_priv, vault_reset_pending, totp_enabled, totp_secret_enc, totp_backup_hashes, created_at, last_login_at";

    pub fn insert_user(&self, user: &NewUser) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let now = now_millis();
        let lower = user.username.trim().to_ascii_lowercase();
        conn.execute(
            "INSERT INTO users (
                id, username, username_lower, role, is_disabled, can_push, allow_receive_push,
                sub_enabled, sub_id, auth_hash, kdf_salt, pw_wrapped_dek, rec_wrapped_dek,
                x25519_pub, enc_x25519_priv, vault_reset_pending, totp_enabled,
                totp_secret_enc, totp_backup_hashes, created_at, last_login_at
            ) VALUES (?1, ?2, ?3, ?4, 0, ?5, 1, 1, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, 0, NULL, '[]', ?13, ?13)",
            params![
                user.id,
                user.username.trim(),
                lower,
                user.role,
                if user.can_push { 1 } else { 0 },
                user.sub_id,
                user.auth_hash,
                user.kdf_salt,
                user.pw_wrapped_dek,
                user.rec_wrapped_dek,
                user.x25519_pub.as_slice(),
                user.enc_x25519_priv,
                now,
            ],
        )
        .map_err(|e| {
            let msg = e.to_string();
            if msg.contains("UNIQUE") && msg.contains("username_lower") {
                "用户名已存在".to_string()
            } else {
                format!("创建用户失败: {e}")
            }
        })?;
        Ok(())
    }

    pub fn find_user_by_id(&self, id: &str) -> Result<Option<UserRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let sql = format!("SELECT {} FROM users WHERE id = ?1", Self::USER_COLS);
        conn.query_row(&sql, params![id], Self::map_user)
            .optional()
            .map_err(|e| format!("查询用户失败: {e}"))
    }

    pub fn find_user_by_username(&self, username: &str) -> Result<Option<UserRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let lower = username.trim().to_ascii_lowercase();
        let sql = format!("SELECT {} FROM users WHERE username_lower = ?1", Self::USER_COLS);
        conn.query_row(&sql, params![lower], Self::map_user)
            .optional()
            .map_err(|e| format!("查询用户失败: {e}"))
    }

    pub fn is_sub_enabled_by_sub_id(&self, sub_id: &str) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let row: Option<(i64, i64)> = conn
            .query_row(
                "SELECT sub_enabled, is_disabled FROM users WHERE sub_id = ?1",
                params![sub_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("查询订阅状态失败: {e}"))?;
        Ok(matches!(row, Some((1, 0))))
    }

    pub fn touch_last_login(&self, user_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET last_login_at = ?1 WHERE id = ?2",
            params![now_millis(), user_id],
        )
        .map_err(|e| format!("更新登录时间失败: {e}"))?;
        Ok(())
    }

    pub fn update_user_password_and_wrap(
        &self,
        user_id: &str,
        auth_hash: &str,
        kdf_salt: &[u8],
        pw_wrapped_dek: &[u8],
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET auth_hash = ?1, kdf_salt = ?2, pw_wrapped_dek = ?3, vault_reset_pending = 0 WHERE id = ?4",
            params![auth_hash, kdf_salt, pw_wrapped_dek, user_id],
        )
        .map_err(|e| format!("更新密码失败: {e}"))?;
        Ok(())
    }

    pub fn update_user_pw_wrap_only(
        &self,
        user_id: &str,
        kdf_salt: &[u8],
        pw_wrapped_dek: &[u8],
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET kdf_salt = ?1, pw_wrapped_dek = ?2, vault_reset_pending = 0 WHERE id = ?3",
            params![kdf_salt, pw_wrapped_dek, user_id],
        )
        .map_err(|e| format!("恢复加密库失败: {e}"))?;
        Ok(())
    }

    pub fn update_user_recovery_wrap(&self, user_id: &str, rec_wrapped_dek: &[u8]) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET rec_wrapped_dek = ?1 WHERE id = ?2",
            params![rec_wrapped_dek, user_id],
        )
        .map_err(|e| format!("更新恢复密钥失败: {e}"))?;
        Ok(())
    }

    pub fn reset_user_vault_keys(
        &self,
        user_id: &str,
        kdf_salt: &[u8],
        pw_wrapped_dek: &[u8],
        rec_wrapped_dek: &[u8],
        x25519_pub: &[u8; 32],
        enc_x25519_priv: &[u8],
        new_sub_id: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET
                kdf_salt = ?1,
                pw_wrapped_dek = ?2,
                rec_wrapped_dek = ?3,
                x25519_pub = ?4,
                enc_x25519_priv = ?5,
                sub_id = ?6,
                vault_reset_pending = 0,
                totp_enabled = 0,
                totp_secret_enc = NULL,
                totp_backup_hashes = '[]'
             WHERE id = ?7",
            params![
                kdf_salt,
                pw_wrapped_dek,
                rec_wrapped_dek,
                x25519_pub.as_slice(),
                enc_x25519_priv,
                new_sub_id,
                user_id,
            ],
        )
        .map_err(|e| format!("重置用户密钥失败: {e}"))?;
        Ok(())
    }

    pub fn admin_reset_password(&self, user_id: &str, temp_auth_hash: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET auth_hash = ?1, pw_wrapped_dek = NULL, vault_reset_pending = 1 WHERE id = ?2",
            params![temp_auth_hash, user_id],
        )
        .map_err(|e| format!("重置密码失败: {e}"))?;
        Ok(())
    }

    pub fn set_user_sub_enabled(&self, user_id: &str, enabled: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET sub_enabled = ?1 WHERE id = ?2",
            params![if enabled { 1 } else { 0 }, user_id],
        )
        .map_err(|e| format!("更新订阅开关失败: {e}"))?;
        Ok(())
    }

    pub fn set_user_sub_id(&self, user_id: &str, sub_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET sub_id = ?1 WHERE id = ?2",
            params![sub_id, user_id],
        )
        .map_err(|e| format!("更新订阅标识失败: {e}"))?;
        Ok(())
    }

    pub fn set_user_allow_receive_push(&self, user_id: &str, allow: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET allow_receive_push = ?1 WHERE id = ?2",
            params![if allow { 1 } else { 0 }, user_id],
        )
        .map_err(|e| format!("更新接收偏好失败: {e}"))?;
        Ok(())
    }

    pub fn set_user_can_push(&self, user_id: &str, can_push: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET can_push = ?1 WHERE id = ?2",
            params![if can_push { 1 } else { 0 }, user_id],
        )
        .map_err(|e| format!("更新推送权限失败: {e}"))?;
        Ok(())
    }

    pub fn set_user_disabled(&self, user_id: &str, disabled: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE users SET is_disabled = ?1 WHERE id = ?2",
            params![if disabled { 1 } else { 0 }, user_id],
        )
        .map_err(|e| format!("更新账号状态失败: {e}"))?;
        Ok(())
    }

    pub fn set_user_totp(
        &self,
        user_id: &str,
        enabled: bool,
        secret_enc: Option<&[u8]>,
        backup_hashes: &[String],
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let backup_json = serde_json::to_string(backup_hashes).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "UPDATE users SET totp_enabled = ?1, totp_secret_enc = ?2, totp_backup_hashes = ?3 WHERE id = ?4",
            params![if enabled { 1 } else { 0 }, secret_enc, backup_json, user_id],
        )
        .map_err(|e| format!("更新 2FA 状态失败: {e}"))?;
        Ok(())
    }

    pub fn consume_totp_backup_hash(&self, user_id: &str, backup_hashes: &[String]) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let backup_json = serde_json::to_string(backup_hashes).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "UPDATE users SET totp_backup_hashes = ?1 WHERE id = ?2",
            params![backup_json, user_id],
        )
        .map_err(|e| format!("更新备用码失败: {e}"))?;
        Ok(())
    }

    pub fn delete_user(&self, user_id: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let sub_id: Option<String> = conn
            .query_row("SELECT sub_id FROM users WHERE id = ?1", params![user_id], |r| r.get(0))
            .optional()
            .map_err(|e| format!("查询用户失败: {e}"))?;
        if let Some(ref sid) = sub_id {
            conn.execute("DELETE FROM sub_snapshots WHERE sub_id = ?1", params![sid])
                .map_err(|e| format!("删除订阅快照失败: {e}"))?;
        }
        conn.execute("DELETE FROM users WHERE id = ?1", params![user_id])
            .map_err(|e| format!("删除用户失败: {e}"))?;
        Ok(sub_id)
    }

    pub fn list_admin_users(&self) -> Result<Vec<AdminUserMeta>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT u.id, u.username, u.role, u.is_disabled, u.can_push, u.totp_enabled,
                        (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS pk_cnt,
                        u.vault_reset_pending, u.created_at, u.last_login_at
                 FROM users u
                 ORDER BY u.created_at ASC",
            )
            .map_err(|e| format!("查询用户列表失败: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(AdminUserMeta {
                    id: row.get(0)?,
                    username: row.get(1)?,
                    role: row.get(2)?,
                    is_disabled: row.get::<_, i64>(3)? != 0,
                    can_push: row.get::<_, i64>(4)? != 0,
                    totp_enabled: row.get::<_, i64>(5)? != 0,
                    passkey_count: row.get::<_, i64>(6)?.max(0) as usize,
                    vault_reset_pending: row.get::<_, i64>(7)? != 0,
                    created_at: row.get(8)?,
                    last_login_at: row.get(9)?,
                })
            })
            .map_err(|e| format!("读取用户列表失败: {e}"))?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item.map_err(|e| format!("解析用户记录失败: {e}"))?);
        }
        Ok(out)
    }

    // Passkeys
    pub fn insert_passkey(&self, pk: &PasskeyRecord) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "INSERT INTO passkeys(id, user_id, name, cred_id, cred_json, prf_wrapped_dek, created_at, last_used_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                pk.id,
                pk.user_id,
                pk.name,
                pk.cred_id,
                pk.cred_json,
                pk.prf_wrapped_dek,
                pk.created_at,
                pk.last_used_at,
            ],
        )
        .map_err(|e| format!("保存 Passkey 失败: {e}"))?;
        Ok(())
    }

    pub fn list_passkeys_for_user(&self, user_id: &str) -> Result<Vec<PasskeyRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, user_id, name, cred_id, cred_json, prf_wrapped_dek, created_at, last_used_at
                 FROM passkeys WHERE user_id = ?1 ORDER BY created_at DESC",
            )
            .map_err(|e| format!("查询 Passkey 失败: {e}"))?;
        let rows = stmt
            .query_map(params![user_id], |row| {
                Ok(PasskeyRecord {
                    id: row.get(0)?,
                    user_id: row.get(1)?,
                    name: row.get(2)?,
                    cred_id: row.get(3)?,
                    cred_json: row.get(4)?,
                    prf_wrapped_dek: row.get(5)?,
                    created_at: row.get(6)?,
                    last_used_at: row.get(7)?,
                })
            })
            .map_err(|e| format!("读取 Passkey 失败: {e}"))?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item.map_err(|e| format!("解析 Passkey 失败: {e}"))?);
        }
        Ok(out)
    }

    pub fn find_passkey_by_cred_id(&self, cred_id: &[u8]) -> Result<Option<PasskeyRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.query_row(
            "SELECT id, user_id, name, cred_id, cred_json, prf_wrapped_dek, created_at, last_used_at
             FROM passkeys WHERE cred_id = ?1",
            params![cred_id],
            |row| {
                Ok(PasskeyRecord {
                    id: row.get(0)?,
                    user_id: row.get(1)?,
                    name: row.get(2)?,
                    cred_id: row.get(3)?,
                    cred_json: row.get(4)?,
                    prf_wrapped_dek: row.get(5)?,
                    created_at: row.get(6)?,
                    last_used_at: row.get(7)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("查询 Passkey 失败: {e}"))
    }

    pub fn update_passkey_after_auth(&self, id: &str, cred_json: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "UPDATE passkeys SET cred_json = ?1, last_used_at = ?2 WHERE id = ?3",
            params![cred_json, now_millis(), id],
        )
        .map_err(|e| format!("更新 Passkey 失败: {e}"))?;
        Ok(())
    }

    pub fn set_passkey_prf_wrapped_dek(
        &self,
        user_id: &str,
        passkey_id: &str,
        wrapped: &[u8],
    ) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let n = conn
            .execute(
                "UPDATE passkeys SET prf_wrapped_dek = ?1, last_used_at = ?2 WHERE user_id = ?3 AND id = ?4",
                params![wrapped, now_millis(), user_id, passkey_id],
            )
            .map_err(|e| format!("保存 Passkey 免密密钥失败: {e}"))?;
        Ok(n > 0)
    }

    pub fn delete_passkey_for_user(&self, user_id: &str, passkey_id: &str) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let n = conn
            .execute(
                "DELETE FROM passkeys WHERE user_id = ?1 AND id = ?2",
                params![user_id, passkey_id],
            )
            .map_err(|e| format!("删除 Passkey 失败: {e}"))?;
        Ok(n > 0)
    }

    pub fn clear_passkeys_for_user(&self, user_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute("DELETE FROM passkeys WHERE user_id = ?1", params![user_id])
            .map_err(|e| format!("清除 Passkey 失败: {e}"))?;
        Ok(())
    }

    pub fn has_any_prf_passkey(&self) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let exists: i64 = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM passkeys WHERE prf_wrapped_dek IS NOT NULL)",
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("查询 Passkey 失败: {e}"))?;
        Ok(exists != 0)
    }

    // Encrypted push inbox
    pub fn count_push_inbox(&self, to_user_id: &str) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM push_inbox WHERE to_user_id = ?1",
                params![to_user_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("统计收件箱失败: {e}"))?;
        Ok(count.max(0) as usize)
    }

    pub fn insert_push_item(&self, item: &PushInboxRecord) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "INSERT INTO push_inbox(id, to_user_id, from_user_id, from_username, eph_pub, nonce, ciphertext, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                item.id,
                item.to_user_id,
                item.from_user_id,
                item.from_username,
                item.eph_pub.as_slice(),
                item.nonce.as_slice(),
                item.ciphertext,
                item.created_at,
            ],
        )
        .map_err(|e| format!("写入推送箱失败: {e}"))?;
        Ok(())
    }

    pub fn list_push_inbox(&self, to_user_id: &str) -> Result<Vec<PushInboxRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, to_user_id, from_user_id, from_username, eph_pub, nonce, ciphertext, created_at
                 FROM push_inbox WHERE to_user_id = ?1 ORDER BY created_at DESC",
            )
            .map_err(|e| format!("查询收件箱失败: {e}"))?;
        let rows = stmt
            .query_map(params![to_user_id], |row| {
                let eph_vec: Vec<u8> = row.get(4)?;
                let nonce_vec: Vec<u8> = row.get(5)?;
                let mut eph_pub = [0u8; 32];
                let mut nonce = [0u8; 12];
                if eph_vec.len() == 32 {
                    eph_pub.copy_from_slice(&eph_vec);
                }
                if nonce_vec.len() == 12 {
                    nonce.copy_from_slice(&nonce_vec);
                }
                Ok(PushInboxRecord {
                    id: row.get(0)?,
                    to_user_id: row.get(1)?,
                    from_user_id: row.get(2)?,
                    from_username: row.get(3)?,
                    eph_pub,
                    nonce,
                    ciphertext: row.get(6)?,
                    created_at: row.get(7)?,
                })
            })
            .map_err(|e| format!("读取收件箱失败: {e}"))?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item.map_err(|e| format!("解析收件箱记录失败: {e}"))?);
        }
        Ok(out)
    }

    pub fn find_push_item(&self, to_user_id: &str, item_id: &str) -> Result<Option<PushInboxRecord>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.query_row(
            "SELECT id, to_user_id, from_user_id, from_username, eph_pub, nonce, ciphertext, created_at
             FROM push_inbox WHERE to_user_id = ?1 AND id = ?2",
            params![to_user_id, item_id],
            |row| {
                let eph_vec: Vec<u8> = row.get(4)?;
                let nonce_vec: Vec<u8> = row.get(5)?;
                let mut eph_pub = [0u8; 32];
                let mut nonce = [0u8; 12];
                if eph_vec.len() == 32 {
                    eph_pub.copy_from_slice(&eph_vec);
                }
                if nonce_vec.len() == 12 {
                    nonce.copy_from_slice(&nonce_vec);
                }
                Ok(PushInboxRecord {
                    id: row.get(0)?,
                    to_user_id: row.get(1)?,
                    from_user_id: row.get(2)?,
                    from_username: row.get(3)?,
                    eph_pub,
                    nonce,
                    ciphertext: row.get(6)?,
                    created_at: row.get(7)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("查询推送记录失败: {e}"))
    }

    pub fn delete_push_item(&self, to_user_id: &str, item_id: &str) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let n = conn
            .execute(
                "DELETE FROM push_inbox WHERE to_user_id = ?1 AND id = ?2",
                params![to_user_id, item_id],
            )
            .map_err(|e| format!("删除推送记录失败: {e}"))?;
        Ok(n > 0)
    }

    pub fn clear_push_inbox_for_user(&self, to_user_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute(
            "DELETE FROM push_inbox WHERE to_user_id = ?1",
            params![to_user_id],
        )
        .map_err(|e| format!("清空推送收件箱失败: {e}"))?;
        Ok(())
    }

    // Encrypted subscription snapshots
    pub fn replace_sub_snapshots(
        &self,
        sub_id: &str,
        snapshots: &[SubSnapshotRecord],
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启快照事务失败: {e}"))?;
        tx.execute("DELETE FROM sub_snapshots WHERE sub_id = ?1", params![sub_id])
            .map_err(|e| format!("清理旧订阅快照失败: {e}"))?;
        let now = now_millis();
        for snap in snapshots {
            tx.execute(
                "INSERT INTO sub_snapshots(sub_id, key_hash, blob, updated_at) VALUES (?1, ?2, ?3, ?4)",
                params![sub_id, snap.key_hash, snap.blob, now],
            )
            .map_err(|e| format!("写入订阅快照失败: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("提交订阅快照失败: {e}"))?;
        Ok(())
    }

    pub fn delete_sub_snapshots(&self, sub_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.execute("DELETE FROM sub_snapshots WHERE sub_id = ?1", params![sub_id])
            .map_err(|e| format!("删除订阅快照失败: {e}"))?;
        Ok(())
    }

    pub fn get_sub_snapshot_blob(&self, sub_id: &str, key_hash: &str) -> Result<Option<Vec<u8>>, String> {
        let conn = self.conn.lock().map_err(|_| "数据库锁异常".to_string())?;
        conn.query_row(
            "SELECT blob FROM sub_snapshots WHERE sub_id = ?1 AND key_hash = ?2",
            params![sub_id, key_hash],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("查询订阅快照失败: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_db_users_passkeys_push_and_snapshots() {
        let db = DbStore::open_in_memory().unwrap();
        assert!(db.get_bool_setting(SETTING_REGISTRATION_ENABLED, false).unwrap());
        assert_eq!(db.count_users().unwrap(), 0);

        let user = NewUser {
            id: "u1".to_string(),
            username: "Alice".to_string(),
            role: "admin".to_string(),
            can_push: true,
            sub_id: "sub1".to_string(),
            auth_hash: "hash".to_string(),
            kdf_salt: vec![1; 16],
            pw_wrapped_dek: vec![2; 48],
            rec_wrapped_dek: vec![3; 48],
            x25519_pub: [4u8; 32],
            enc_x25519_priv: vec![5; 48],
        };
        db.insert_user(&user).unwrap();
        assert_eq!(db.count_users().unwrap(), 1);
        assert!(db.find_user_by_username("alice").unwrap().is_some());
        assert!(db.insert_user(&user).is_err());

        db.replace_sub_snapshots(
            "sub1",
            &[SubSnapshotRecord {
                key_hash: "k1".to_string(),
                blob: vec![9; 32],
            }],
        )
        .unwrap();
        assert_eq!(
            db.get_sub_snapshot_blob("sub1", "k1").unwrap(),
            Some(vec![9; 32])
        );
        assert!(db.is_sub_enabled_by_sub_id("sub1").unwrap());
        db.set_user_sub_enabled("u1", false).unwrap();
        assert!(!db.is_sub_enabled_by_sub_id("sub1").unwrap());

        db.insert_passkey(&PasskeyRecord {
            id: "pk1".to_string(),
            user_id: "u1".to_string(),
            name: "Mac".to_string(),
            cred_id: vec![7; 16],
            cred_json: "{}".to_string(),
            prf_wrapped_dek: None,
            created_at: 1,
            last_used_at: 1,
        })
        .unwrap();
        assert_eq!(db.list_passkeys_for_user("u1").unwrap().len(), 1);

        db.insert_push_item(&PushInboxRecord {
            id: "m1".to_string(),
            to_user_id: "u1".to_string(),
            from_user_id: "u2".to_string(),
            from_username: "bob".to_string(),
            eph_pub: [1u8; 32],
            nonce: [2u8; 12],
            ciphertext: vec![3; 24],
            created_at: 1,
        })
        .unwrap();
        assert_eq!(db.count_push_inbox("u1").unwrap(), 1);

        db.delete_user("u1").unwrap();
        assert_eq!(db.count_users().unwrap(), 0);
        assert!(db.get_sub_snapshot_blob("sub1", "k1").unwrap().is_none());
        assert_eq!(db.list_passkeys_for_user("u1").unwrap().len(), 0);
        assert_eq!(db.count_push_inbox("u1").unwrap(), 0);
    }
}
