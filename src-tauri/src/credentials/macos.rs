use security_framework::os::macos::{
    keychain::{SecKeychain, SecPreferencesDomain},
    keychain_item::SecKeychainItem,
};

use super::{
    forget_legacy_record, read_legacy_record, BatchResult, Passwords, Record, Reply, SSH_SERVICE,
};

const SERVICE: &str = "com.svendou.kavro.ssh.vault";
const ACCOUNT: &str = "SSH passwords";
const ITEM_NOT_FOUND: i32 = -25300;

pub(super) struct Store {
    keychain: SecKeychain,
    item: Option<SecKeychainItem>,
    passwords: Passwords,
}

impl Store {
    pub(super) fn open() -> Reply<Self> {
        let keychain = SecKeychain::default_for_domain(SecPreferencesDomain::User)
            .map_err(|_| "无法打开登录钥匙串，请解锁后重试")?;
        Self::load(keychain)
    }

    fn load(keychain: SecKeychain) -> Reply<Self> {
        let (item, passwords) = match keychain.find_generic_password(SERVICE, ACCOUNT) {
            Ok((data, item)) => {
                let passwords = serde_json::from_slice(&data)
                    .map_err(|_| "无法读取钥匙串中的 Kavro SSH 密码")?;
                (Some(item), passwords)
            }
            Err(error) if error.code() == ITEM_NOT_FOUND => (None, Passwords::new()),
            Err(_) => return Err("无法访问钥匙串中的 Kavro SSH 密码，请授权后重试".into()),
        };
        Ok(Self {
            keychain,
            item,
            passwords,
        })
    }

    fn save(self) -> Reply<()> {
        let data = serde_json::to_vec(&self.passwords).map_err(|_| "无法保存 SSH 凭据")?;
        match self.item {
            Some(mut item) => item.set_password(&data),
            None => self.keychain.add_generic_password(SERVICE, ACCOUNT, &data),
        }
        .map_err(|_| "无法写入 Kavro SSH 密码，请检查登录钥匙串是否已解锁".into())
    }

    pub(super) fn read(&self, profile: &str) -> Reply<Option<Record>> {
        match self.passwords.get(profile) {
            Some(record) => Ok(Some(record.clone())),
            None => read_legacy_record(profile),
        }
    }

    pub(super) fn remember(mut self, profile: String, record: Record) -> Reply<()> {
        if self.passwords.get(&profile) != Some(&record) {
            self.passwords.insert(profile, record);
            self.save()?;
        }
        Ok(())
    }

    pub(super) fn forget(mut self, profile: &str) -> Reply<()> {
        // Remove the old item first, so it cannot reappear through the read fallback.
        forget_legacy_record(profile)?;
        if !matches!(
            self.keychain.find_generic_password(SSH_SERVICE, profile),
            Err(error) if error.code() == ITEM_NOT_FOUND
        ) {
            return Err("无法清除旧版 SSH 凭据，请检查登录钥匙串是否已解锁".into());
        }
        if self.passwords.remove(profile).is_some() {
            self.save()?;
        }
        Ok(())
    }

    pub(super) fn restore(mut self, passwords: Passwords) -> Reply<BatchResult> {
        let mut saved = Vec::with_capacity(passwords.len());
        let mut changed = false;
        // Do not read the old per-host items here. Their individual access controls
        // can each prompt, and the restored values take precedence over those items.
        for (id, record) in passwords {
            if self.passwords.get(&id) != Some(&record) {
                self.passwords.insert(id.clone(), record);
                changed = true;
            }
            saved.push(id);
        }
        if changed {
            self.save()?;
        }
        Ok((saved, Vec::new()))
    }
}

#[cfg(test)]
mod tests {
    use security_framework::os::macos::keychain::CreateOptions;

    use super::*;
    use crate::credentials::Identity;

    #[test]
    fn restores_batch_into_one_keychain_item_and_preserves_existing_passwords() {
        let directory = tempfile::tempdir().unwrap();
        let keychain = CreateOptions::new()
            .password("kavro-test-only")
            .prompt_user(false)
            .create(directory.path().join("test.keychain"))
            .unwrap();
        let record = |index: usize| Record {
            identity: Identity {
                hostname: format!("host-{index}.example.com"),
                port: 22,
                username: "test".into(),
                fingerprint: None,
                key_file: None,
            },
            secret: format!("password-{index}"),
        };
        Store::load(keychain.clone())
            .unwrap()
            .remember("existing".into(), record(0))
            .unwrap();
        let passwords = || {
            (1..=16)
                .map(|index| (index.to_string(), record(index)))
                .collect()
        };
        for _ in 0..2 {
            let (saved, failed) = Store::load(keychain.clone())
                .unwrap()
                .restore(passwords())
                .unwrap();
            assert_eq!(saved.len(), 16);
            assert!(failed.is_empty());
        }
        let stored = Store::load(keychain).unwrap();
        assert_eq!(stored.passwords.len(), 17);
        assert_eq!(
            stored.read("existing").unwrap().unwrap().secret,
            "password-0"
        );
        assert_eq!(stored.read("16").unwrap().unwrap().secret, "password-16");
    }
}
