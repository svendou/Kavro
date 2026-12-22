use crate::lock::MutexExt;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock},
};
use tokio::sync::Notify;

static ACTIVE_QUERIES: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();

fn registry() -> &'static Mutex<HashMap<String, Arc<Notify>>> {
    ACTIVE_QUERIES.get_or_init(Default::default)
}

pub struct QueryGuard {
    id: Option<String>,
}

impl Drop for QueryGuard {
    fn drop(&mut self) {
        if let Some(id) = self.id.take() {
            registry().lock_recover().remove(&id);
        }
    }
}

pub fn register(request_id: Option<String>) -> (QueryGuard, Option<Arc<Notify>>) {
    let Some(id) = request_id.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()) else {
        return (QueryGuard { id: None }, None);
    };
    let notify = Arc::new(Notify::new());
    registry().lock_recover().insert(id.clone(), notify.clone());
    (QueryGuard { id: Some(id) }, Some(notify))
}

pub fn cancel(request_id: &str) -> bool {
    let removed = registry().lock_recover().remove(request_id.trim());
    if let Some(notify) = removed {
        notify.notify_waiters();
        true
    } else {
        false
    }
}

#[tauri::command]
pub fn cancel_db_query(request_id: String) -> bool {
    cancel(&request_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn register_and_cancel_returns_true_once() {
        let (_guard, notify) = register(Some("req-test-1".into()));
        assert!(notify.is_some());
        assert!(cancel("req-test-1"));
        assert!(!cancel("req-test-1"));
    }

    #[test]
    fn guard_drop_cleans_up_registry() {
        {
            let (_guard, _notify) = register(Some("req-test-drop".into()));
        }
        assert!(!cancel("req-test-drop"));
    }
}
