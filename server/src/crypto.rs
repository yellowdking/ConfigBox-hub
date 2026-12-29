use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use data_encoding::{BASE32_NOPAD, BASE64URL_NOPAD, HEXLOWER};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::{Digest, Sha256};
use x25519_dalek::{EphemeralSecret, PublicKey, StaticSecret};
use zeroize::Zeroizing;

pub const VAULT_MAGIC: &[u8; 4] = b"CBV1";
pub const NONCE_LEN: usize = 12;
pub const KEY_LEN: usize = 32;

const RECOVERY_KEK_INFO: &[u8] = b"configbox-recovery-kek-v1";
const PRF_KEK_INFO: &[u8] = b"configbox-passkey-prf-kek-v1";
const SUB_YAML_KEY_INFO: &[u8] = b"configbox-sub-yaml-key-v1";
const PUSH_SEAL_INFO: &[u8] = b"configbox-push-seal-v1";
const PRF_SALT_DOMAIN: &[u8] = b"configbox-hub-passkey-prf-v1";

type HmacSha256 = Hmac<Sha256>;

fn argon2_kdf_params() -> Argon2<'static> {
    let params = Params::new(19 * 1024, 2, 1, Some(KEY_LEN))
        .expect("valid Argon2id KDF parameters");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

pub fn random_bytes_32() -> Zeroizing<[u8; KEY_LEN]> {
    let mut buf = Zeroizing::new([0u8; KEY_LEN]);
    rand::rngs::OsRng.fill_bytes(&mut *buf);
    buf
}

pub fn random_bytes_16() -> [u8; 16] {
    let mut buf = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    buf
}

pub fn random_nonce() -> [u8; NONCE_LEN] {
    let mut buf = [0u8; NONCE_LEN];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    buf
}

pub fn hash_auth_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    argon2_kdf_params()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("密码哈希失败: {e}"))
}

pub fn verify_auth_password(password: &str, phc_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(phc_hash) else {
        return false;
    };
    argon2_kdf_params()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn derive_password_kek(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    argon2_kdf_params()
        .hash_password_into(password.as_bytes(), salt, &mut *out)
        .map_err(|e| format!("派生密钥失败: {e}"))?;
    Ok(out)
}

pub fn derive_hkdf_key(ikm: &[u8], info: &[u8]) -> Zeroizing<[u8; KEY_LEN]> {
    let hk = Hkdf::<Sha256>::new(None, ikm);
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    hk.expand(info, &mut *out).expect("32 bytes is valid HKDF output length");
    out
}

pub fn derive_recovery_kek(recovery_key_bytes: &[u8]) -> Zeroizing<[u8; KEY_LEN]> {
    derive_hkdf_key(recovery_key_bytes, RECOVERY_KEK_INFO)
}

pub fn derive_prf_kek(prf_output: &[u8]) -> Zeroizing<[u8; KEY_LEN]> {
    derive_hkdf_key(prf_output, PRF_KEK_INFO)
}

pub fn passkey_prf_salt() -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(PRF_SALT_DOMAIN);
    let res = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&res);
    out
}

pub fn generate_recovery_key() -> (String, Zeroizing<[u8; KEY_LEN]>) {
    let raw = random_bytes_32();
    let encoded = BASE32_NOPAD.encode(&*raw);
    let formatted = encoded
        .as_bytes()
        .chunks(4)
        .map(|chunk| std::str::from_utf8(chunk).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("-");
    (formatted, raw)
}

pub fn parse_recovery_key(input: &str) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if cleaned.is_empty() {
        return Err("恢复密钥不能为空".to_string());
    }
    let decoded = BASE32_NOPAD
        .decode(cleaned.as_bytes())
        .map_err(|_| "恢复密钥格式无效".to_string())?;
    if decoded.len() != KEY_LEN {
        return Err("恢复密钥长度无效".to_string());
    }
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    out.copy_from_slice(&decoded);
    Ok(out)
}

pub fn aes_gcm_encrypt(key: &[u8; KEY_LEN], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "加密器初始化失败".to_string())?;
    let nonce_bytes = random_nonce();
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| "数据加密失败".to_string())?;
    let mut out = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn aes_gcm_decrypt(key: &[u8; KEY_LEN], aad: &[u8], blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    if blob.len() < NONCE_LEN + 16 {
        return Err("密文数据损坏".to_string());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "解密器初始化失败".to_string())?;
    let nonce = Nonce::from_slice(&blob[..NONCE_LEN]);
    let plaintext = cipher
        .decrypt(
            nonce,
            Payload {
                msg: &blob[NONCE_LEN..],
                aad,
            },
        )
        .map_err(|_| "解密失败，密钥错误或数据已损坏".to_string())?;
    Ok(Zeroizing::new(plaintext))
}

pub fn wrap_vault_blob(dek: &[u8; KEY_LEN], user_id: &str, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let aad = format!("vault:{user_id}");
    let encrypted = aes_gcm_encrypt(dek, aad.as_bytes(), plaintext)?;
    let mut out = Vec::with_capacity(VAULT_MAGIC.len() + encrypted.len());
    out.extend_from_slice(VAULT_MAGIC);
    out.extend_from_slice(&encrypted);
    Ok(out)
}

pub fn unwrap_vault_blob(dek: &[u8; KEY_LEN], user_id: &str, data: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    if data.len() < VAULT_MAGIC.len() + NONCE_LEN + 16 || &data[..VAULT_MAGIC.len()] != VAULT_MAGIC {
        return Err("加密库格式无效".to_string());
    }
    let aad = format!("vault:{user_id}");
    aes_gcm_decrypt(dek, aad.as_bytes(), &data[VAULT_MAGIC.len()..])
}

pub fn wrap_key_with_kek(kek: &[u8; KEY_LEN], aad_label: &str, secret: &[u8]) -> Result<Vec<u8>, String> {
    aes_gcm_encrypt(kek, aad_label.as_bytes(), secret)
}

pub fn unwrap_key_with_kek(kek: &[u8; KEY_LEN], aad_label: &str, blob: &[u8]) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let pt = aes_gcm_decrypt(kek, aad_label.as_bytes(), blob)?;
    if pt.len() != KEY_LEN {
        return Err("密钥长度无效".to_string());
    }
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    out.copy_from_slice(&pt);
    Ok(out)
}

pub fn generate_x25519_keypair() -> (Zeroizing<[u8; KEY_LEN]>, [u8; KEY_LEN]) {
    let secret = StaticSecret::random_from_rng(rand::rngs::OsRng);
    let public = PublicKey::from(&secret);
    let priv_bytes = Zeroizing::new(secret.to_bytes());
    (priv_bytes, public.to_bytes())
}

pub struct SealedPayload {
    pub eph_pub: [u8; KEY_LEN],
    pub nonce: [u8; NONCE_LEN],
    pub ciphertext: Vec<u8>,
}

pub fn seal_for_recipient(
    recipient_pub: &[u8; KEY_LEN],
    aad: &[u8],
    plaintext: &[u8],
) -> Result<SealedPayload, String> {
    let eph_secret = EphemeralSecret::random_from_rng(rand::rngs::OsRng);
    let eph_pub = PublicKey::from(&eph_secret);
    let recip = PublicKey::from(*recipient_pub);
    let shared = eph_secret.diffie_hellman(&recip);
    let key = derive_hkdf_key(shared.as_bytes(), PUSH_SEAL_INFO);

    let cipher = Aes256Gcm::new_from_slice(&*key).map_err(|_| "加密器初始化失败".to_string())?;
    let nonce_bytes = random_nonce();
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| "推送加密失败".to_string())?;

    Ok(SealedPayload {
        eph_pub: eph_pub.to_bytes(),
        nonce: nonce_bytes,
        ciphertext,
    })
}

pub fn open_sealed(
    recipient_priv: &[u8; KEY_LEN],
    eph_pub: &[u8; KEY_LEN],
    nonce_bytes: &[u8; NONCE_LEN],
    aad: &[u8],
    ciphertext: &[u8],
) -> Result<Zeroizing<Vec<u8>>, String> {
    let secret = StaticSecret::from(*recipient_priv);
    let eph = PublicKey::from(*eph_pub);
    let shared = secret.diffie_hellman(&eph);
    let key = derive_hkdf_key(shared.as_bytes(), PUSH_SEAL_INFO);

    let cipher = Aes256Gcm::new_from_slice(&*key).map_err(|_| "解密器初始化失败".to_string())?;
    let nonce = Nonce::from_slice(nonce_bytes);
    let plaintext = cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map_err(|_| "推送解密失败".to_string())?;
    Ok(Zeroizing::new(plaintext))
}

pub fn generate_sub_secret() -> String {
    let raw = random_bytes_32();
    BASE64URL_NOPAD.encode(&*raw)
}

pub fn decode_sub_secret(token: &str) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    let raw = BASE64URL_NOPAD
        .decode(token.trim().as_bytes())
        .map_err(|_| "订阅令牌无效".to_string())?;
    if raw.len() != KEY_LEN {
        return Err("订阅令牌无效".to_string());
    }
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    out.copy_from_slice(&raw);
    Ok(out)
}

fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("HMAC key length valid");
    mac.update(msg);
    let bytes = mac.finalize().into_bytes();
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    out
}

pub fn derive_sub_id(sub_secret_bytes: &[u8; KEY_LEN]) -> String {
    let mac = hmac_sha256(sub_secret_bytes, b"sub-id");
    BASE64URL_NOPAD.encode(&mac[..16])
}

pub fn derive_sub_key_hash(sub_secret_bytes: &[u8; KEY_LEN], key: &str) -> String {
    let normalized = key
        .trim()
        .trim_end_matches(".yaml")
        .trim_end_matches(".yml");
    let msg = format!("key:{normalized}");
    let mac = hmac_sha256(sub_secret_bytes, msg.as_bytes());
    HEXLOWER.encode(&mac)
}

pub fn derive_sub_enc_key(sub_secret_bytes: &[u8; KEY_LEN]) -> Zeroizing<[u8; KEY_LEN]> {
    derive_hkdf_key(sub_secret_bytes, SUB_YAML_KEY_INFO)
}

pub fn sha256_hex(input: &[u8]) -> String {
    let digest = Sha256::digest(input);
    HEXLOWER.encode(&digest)
}

pub fn generate_session_id() -> String {
    let raw = random_bytes_32();
    BASE64URL_NOPAD.encode(&*raw)
}

pub fn generate_backup_codes(count: usize) -> (Vec<String>, Vec<String>) {
    let mut plain = Vec::with_capacity(count);
    let mut hashes = Vec::with_capacity(count);
    for _ in 0..count {
        let mut raw = [0u8; 5];
        rand::rngs::OsRng.fill_bytes(&mut raw);
        let code_raw = BASE32_NOPAD.encode(&raw);
        let formatted = format!("{}-{}", &code_raw[..4], &code_raw[4..]);
        hashes.push(sha256_hex(code_raw.as_bytes()));
        plain.push(formatted);
    }
    (plain, hashes)
}

pub fn normalize_backup_code(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_password_hash_and_kdf_roundtrip() {
        let phc = hash_auth_password("correct-horse-battery").unwrap();
        assert!(verify_auth_password("correct-horse-battery", &phc));
        assert!(!verify_auth_password("wrong-password", &phc));

        let salt = random_bytes_16();
        let kek1 = derive_password_kek("secret123", &salt).unwrap();
        let kek2 = derive_password_kek("secret123", &salt).unwrap();
        let kek3 = derive_password_kek("secret124", &salt).unwrap();
        assert_eq!(*kek1, *kek2);
        assert_ne!(*kek1, *kek3);
    }

    #[test]
    fn test_recovery_key_and_vault_roundtrip() {
        let (display, raw) = generate_recovery_key();
        let parsed = parse_recovery_key(&display).unwrap();
        assert_eq!(*raw, *parsed);
        assert!(parse_recovery_key("INVALID!!!").is_err());

        let dek = random_bytes_32();
        let kek = derive_recovery_kek(&*parsed);
        let wrapped = wrap_key_with_kek(&kek, "dek:rec:u1", &*dek).unwrap();
        let unwrapped = unwrap_key_with_kek(&kek, "dek:rec:u1", &wrapped).unwrap();
        assert_eq!(*dek, *unwrapped);
        assert!(unwrap_key_with_kek(&kek, "dek:rec:u2", &wrapped).is_err());

        let blob = wrap_vault_blob(&dek, "u1", b"{\"nodes\":[\"SecretNode\"]}").unwrap();
        assert!(!String::from_utf8_lossy(&blob).contains("SecretNode"));
        let pt = unwrap_vault_blob(&dek, "u1", &blob).unwrap();
        assert_eq!(&*pt, b"{\"nodes\":[\"SecretNode\"]}");
        let wrong_dek = random_bytes_32();
        assert!(unwrap_vault_blob(&wrong_dek, "u1", &blob).is_err());
    }

    #[test]
    fn test_x25519_seal_open_roundtrip() {
        let (priv_a, pub_a) = generate_x25519_keypair();
        let (priv_b, _) = generate_x25519_keypair();
        let sealed = seal_for_recipient(&pub_a, b"push:u1:u2", b"hello-node").unwrap();
        let opened = open_sealed(
            &priv_a,
            &sealed.eph_pub,
            &sealed.nonce,
            b"push:u1:u2",
            &sealed.ciphertext,
        )
        .unwrap();
        assert_eq!(&*opened, b"hello-node");
        assert!(open_sealed(
            &priv_b,
            &sealed.eph_pub,
            &sealed.nonce,
            b"push:u1:u2",
            &sealed.ciphertext,
        )
        .is_err());
    }

    #[test]
    fn test_sub_secret_derivation() {
        let token = generate_sub_secret();
        let raw = decode_sub_secret(&token).unwrap();
        let id1 = derive_sub_id(&raw);
        let id2 = derive_sub_id(&raw);
        assert_eq!(id1, id2);
        assert_eq!(
            derive_sub_key_hash(&raw, "active.yaml"),
            derive_sub_key_hash(&raw, "active")
        );
        let key = derive_sub_enc_key(&raw);
        let enc = aes_gcm_encrypt(&key, b"active", b"mixed-port: 7890").unwrap();
        let dec = aes_gcm_decrypt(&key, b"active", &enc).unwrap();
        assert_eq!(&*dec, b"mixed-port: 7890");
    }
}
