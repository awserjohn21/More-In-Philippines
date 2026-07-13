//! Marmot/MLS WebAssembly bindings for the MIL - Online web chat (AD-65).
//!
//! `MlsEngine` is the per-user MLS engine: it wraps one `MDK<MdkMemoryStorage>`
//! plus the user's `nostr::Keys`, and exposes the real per-call MLS API (M4) to
//! JS through the `mlsEngine` TS facade. Every Nostr event crosses the wasm
//! boundary as a JSON string (serde ↔ `nostr` types); MLS group ids cross as hex.
//!
//! In-memory only (session-scoped) — snapshot/restore persistence is M2, relay
//! I/O is M3, and wiring into MlsChatSocket/useChat is M5. Signing is synchronous
//! (`EventBuilder::sign_with_keys`), so the whole engine is sync — no async/futures
//! and no `&self`-across-await concerns at the wasm-bindgen boundary.

use wasm_bindgen::prelude::*;

use mdk_core::messages::MessageProcessingResult;
use mdk_core::prelude::*;
use nostr::event::builder::EventBuilder;
use nostr::{Event, EventId, Keys, Kind, RelayUrl, UnsignedEvent};
use serde_json::json;
use storage::MdkMemoryStorage;

// Vendored `mdk-memory-storage` 0.8.0 (MIT-licensed) source, with its two
// fields Arc-wrapped for shared-clone semantics (AD-65 M2) — the upstream crate
// keeps its `MDK::storage()` handle `pub(crate)`, so a caller outside mdk-core
// can't reach into an existing engine's storage to snapshot it; vendoring lets
// this crate hold its own extra handle to the same underlying state instead.
mod storage;

const KIND_KEY_PACKAGE_ADDRESSABLE: u16 = 30443;
const KIND_CHAT_MESSAGE: u16 = 9;

fn err(msg: impl std::fmt::Display) -> JsError {
    JsError::new(&msg.to_string())
}

fn parse_relays(relays: Vec<String>) -> Result<Vec<RelayUrl>, JsError> {
    relays
        .into_iter()
        .map(|r| RelayUrl::parse(&r).map_err(err))
        .collect()
}

fn group_id_hex(id: &GroupId) -> String {
    hex::encode(id.as_slice())
}

fn group_id_from_hex(s: &str) -> Result<GroupId, JsError> {
    Ok(GroupId::from_slice(&hex::decode(s).map_err(err)?))
}

/// A per-user MLS engine. Create one with the logged-in user's secret key.
///
/// Holds its own `storage` handle alongside `mdk` (rather than reaching into
/// `mdk` for it) because `MDK::storage()` is `pub(crate)` upstream — a caller
/// outside mdk-core can't get to it. Since `MdkMemoryStorage` now derives
/// `Clone` over Arc-wrapped locks (AD-65 M2), both fields share the same
/// underlying state; `storage` exists solely so `export_snapshot` has
/// something to call `create_snapshot()` on.
#[wasm_bindgen]
pub struct MlsEngine {
    keys: Keys,
    mdk: MDK<MdkMemoryStorage>,
    storage: MdkMemoryStorage,
}

#[wasm_bindgen]
impl MlsEngine {
    /// Build an engine from the user's secret key (hex, `nsec`, or bech32),
    /// with empty (session-only) storage.
    #[wasm_bindgen(js_name = create)]
    pub fn create(secret_key: &str) -> Result<MlsEngine, JsError> {
        let keys = Keys::parse(secret_key).map_err(err)?;
        let storage = MdkMemoryStorage::default();
        let mdk = MDK::new(storage.clone());
        Ok(MlsEngine { keys, mdk, storage })
    }

    /// Build an engine restoring state from a previously exported snapshot
    /// (hex-encoded bytes from `exportSnapshot`) — the reload/persistence
    /// path (AD-65 M2). Falls back to empty storage if `snapshot_hex` is
    /// empty, so callers can pass through a possibly-absent cached snapshot
    /// without a separate branch.
    #[wasm_bindgen(js_name = createWithSnapshot)]
    pub fn create_with_snapshot(
        secret_key: &str,
        snapshot_hex: &str,
    ) -> Result<MlsEngine, JsError> {
        let keys = Keys::parse(secret_key).map_err(err)?;
        let storage = MdkMemoryStorage::default();
        if !snapshot_hex.is_empty() {
            let bytes = hex::decode(snapshot_hex).map_err(err)?;
            storage::persist::import_snapshot_bytes(&storage, &bytes).map_err(err)?;
        }
        let mdk = MDK::new(storage.clone());
        Ok(MlsEngine { keys, mdk, storage })
    }

    /// Export this engine's full storage state as hex-encoded bytes, to be
    /// cached (e.g. IndexedDB) and passed to `createWithSnapshot` on the next
    /// reload.
    #[wasm_bindgen(js_name = exportSnapshot)]
    pub fn export_snapshot(&self) -> Result<String, JsError> {
        let bytes = storage::persist::export_snapshot_bytes(&self.storage).map_err(err)?;
        Ok(hex::encode(bytes))
    }

    /// This user's public key (hex).
    #[wasm_bindgen(js_name = publicKeyHex)]
    pub fn public_key_hex(&self) -> String {
        self.keys.public_key().to_hex()
    }

    /// Create + sign this user's key-package event (kind 30443) to publish so
    /// peers can add them to a group. Returns the signed Nostr event as JSON.
    #[wasm_bindgen(js_name = createKeyPackage)]
    pub fn create_key_package(&self, relays: Vec<String>) -> Result<String, JsError> {
        let relays = parse_relays(relays)?;
        let data = self
            .mdk
            .create_key_package_for_event(&self.keys.public_key(), relays)
            .map_err(err)?;
        let event = EventBuilder::new(Kind::Custom(KIND_KEY_PACKAGE_ADDRESSABLE), data.content)
            .tags(data.tags_30443)
            .build(self.keys.public_key())
            .sign_with_keys(&self.keys)
            .map_err(err)?;
        serde_json::to_string(&event).map_err(err)
    }

    /// Create a group inviting the peer identified by their key-package event
    /// (JSON of a kind-30443/443 event). Returns `{ mlsGroupId, welcomeRumors }`,
    /// where each welcome rumor is a JSON kind-444 unsigned event to gift-wrap to
    /// the peer.
    #[wasm_bindgen(js_name = createGroup)]
    pub fn create_group(
        &self,
        peer_key_package_event_json: &str,
        relays: Vec<String>,
    ) -> Result<String, JsError> {
        let peer_kp: Event = serde_json::from_str(peer_key_package_event_json).map_err(err)?;
        let relays = parse_relays(relays)?;
        let config = NostrGroupConfigData::new(
            "Direct message".to_owned(),
            String::new(),
            None,
            None,
            None,
            relays,
            vec![self.keys.public_key(), peer_kp.pubkey],
        );
        let result = self
            .mdk
            .create_group(&self.keys.public_key(), vec![peer_kp], config)
            .map_err(err)?;
        let welcome_rumors: Vec<String> = result
            .welcome_rumors
            .iter()
            .map(|r| serde_json::to_string(r))
            .collect::<Result<_, _>>()
            .map_err(err)?;
        Ok(json!({
            "mlsGroupId": group_id_hex(&result.group.mls_group_id),
            "welcomeRumors": welcome_rumors,
        })
        .to_string())
    }

    /// Join a group from a received welcome rumor (JSON kind-444 unsigned event).
    /// Processes and accepts it in one step. Returns `{ mlsGroupId }`.
    ///
    /// `wrapper_event_id_hex` should be the REAL kind-1059 gift-wrap event's id
    /// (hex) when this welcome came from a relay; pass `""` only for a
    /// directly-passed rumor with no real wrapper (e.g. a same-process test).
    ///
    /// This id is NOT cosmetic: mdk-core's `process_welcome` treats it as the
    /// de-duplication key ("has this exact welcome delivery already been
    /// processed?") via `find_processed_welcome_by_event_id`. Passing the same
    /// id (e.g. always `EventId::all_zeros()`) for every call makes every call
    /// AFTER THE FIRST on a given engine silently return the first welcome's
    /// stored result (or its stored failure) instead of processing the new
    /// rumor — invisible with a fresh throwaway engine per conversation, but a
    /// real and severe bug now that engines are shared across conversations
    /// and persisted across reloads (AD-65 M2): the very first welcome this
    /// engine EVER processes permanently decides the outcome of every later
    /// one, for the lifetime of the persisted snapshot.
    ///
    /// (Combines `process_welcome` + `accept_welcome`: the intermediate `Welcome`
    /// is an internal MDK type that would otherwise have to cross the wasm
    /// boundary, so joining in one call keeps the boundary to Nostr JSON only.)
    #[wasm_bindgen(js_name = joinGroup)]
    pub fn join_group(
        &self,
        welcome_rumor_json: &str,
        wrapper_event_id_hex: &str,
    ) -> Result<String, JsError> {
        let rumor: UnsignedEvent = serde_json::from_str(welcome_rumor_json).map_err(err)?;
        let wrapper_event_id = if wrapper_event_id_hex.is_empty() {
            EventId::all_zeros()
        } else {
            EventId::from_hex(wrapper_event_id_hex).map_err(err)?
        };
        self.mdk
            .process_welcome(&wrapper_event_id, &rumor)
            .map_err(err)?;
        let welcomes = self.mdk.get_pending_welcomes(None).map_err(err)?;
        let welcome = welcomes.first().ok_or_else(|| err("no pending welcome"))?;
        self.mdk.accept_welcome(welcome).map_err(err)?;
        Ok(json!({ "mlsGroupId": group_id_hex(&welcome.mls_group_id) }).to_string())
    }

    /// Encrypt a chat message (kind 9) into the group. Returns the MLS message
    /// event (JSON) to publish to relays.
    #[wasm_bindgen(js_name = createMessage)]
    pub fn create_message(&self, mls_group_id: &str, text: &str) -> Result<String, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let rumor =
            EventBuilder::new(Kind::Custom(KIND_CHAT_MESSAGE), text).build(self.keys.public_key());
        let event = self
            .mdk
            .create_message(&group_id, rumor, None)
            .map_err(err)?;
        serde_json::to_string(&event).map_err(err)
    }

    /// Process an incoming MLS event (JSON). For an application (chat) message,
    /// returns `{ type: "message", sender, content, createdAt }`; for control
    /// traffic (commits/proposals) returns `{ type: "control" }`.
    #[wasm_bindgen(js_name = processMessage)]
    pub fn process_message(&self, message_event_json: &str) -> Result<String, JsError> {
        let event: Event = serde_json::from_str(message_event_json).map_err(err)?;
        let result = self.mdk.process_message(&event).map_err(err)?;
        let out = match result {
            MessageProcessingResult::ApplicationMessage(m) => json!({
                "type": "message",
                "id": m.id.to_hex(),
                "sender": m.pubkey.to_hex(),
                "content": m.content,
                "createdAt": m.created_at.as_secs(),
            }),
            _ => json!({ "type": "control" }),
        };
        Ok(out.to_string())
    }

    /// List this user's groups as `[{ mlsGroupId, name, memberPubkeys }]` (JSON).
    ///
    /// `memberPubkeys` is `admin_pubkeys` (hex), not a dedicated membership
    /// field — this codebase only ever creates 1:1 direct-message groups with
    /// BOTH parties passed as admins (see `create_group`), so for every group
    /// this app produces, admins == the full 2-person membership. Callers use
    /// this to find "the group with peer X" across a shared engine holding
    /// groups for multiple peers (AD-65 M2 phase 4/6) — if this app ever adds
    /// groups with non-admin members, this stops being a reliable membership
    /// signal and a real membership field would be needed instead.
    #[wasm_bindgen(js_name = getGroups)]
    pub fn get_groups(&self) -> Result<String, JsError> {
        let groups: Vec<serde_json::Value> = self
            .mdk
            .get_groups()
            .map_err(err)?
            .into_iter()
            .map(|g| {
                json!({
                    "mlsGroupId": group_id_hex(&g.mls_group_id),
                    "nostrGroupId": hex::encode(g.nostr_group_id),
                    "name": g.name,
                    "memberPubkeys": g.admin_pubkeys.iter().map(|pk| pk.to_hex()).collect::<Vec<_>>(),
                })
            })
            .collect();
        Ok(json!(groups).to_string())
    }

    /// List decrypted messages in a group as `[{ id, sender, content, createdAt }]`.
    ///
    /// `id` is the message's real event id (hex) — needed so the JS side can
    /// give each history entry a stable identity for React keys and the
    /// dedup logic in `useChat.mergeMessage`, same as `processMessage`'s
    /// live-message path already provides.
    #[wasm_bindgen(js_name = getMessages)]
    pub fn get_messages(&self, mls_group_id: &str) -> Result<String, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let messages: Vec<serde_json::Value> = self
            .mdk
            .get_messages(&group_id, None)
            .map_err(err)?
            .into_iter()
            .map(|m| {
                json!({
                    "id": m.id.to_hex(),
                    "sender": m.pubkey.to_hex(),
                    "content": m.content,
                    "createdAt": m.created_at.as_secs(),
                })
            })
            .collect();
        Ok(json!(messages).to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Drives the per-call MlsEngine API through a full 1:1 flow, mirroring
    // mdk-core's own example: Alice creates a group from Bob's key package,
    // sends "Hi Bob!", Bob joins from the welcome and decrypts it.
    #[test]
    fn per_call_round_trip_hi_bob() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();
        let bob = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();

        // Bob publishes a key package; Alice creates the group with it.
        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays).unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();

        // Alice sends a message before Bob has joined.
        let message_event = alice.create_message(&group_id, "Hi Bob!").unwrap();

        // Bob joins and decrypts.
        bob.join_group(&welcome, "").unwrap();
        let processed = bob.process_message(&message_event).unwrap();
        let processed: serde_json::Value = serde_json::from_str(&processed).unwrap();
        assert_eq!(processed["type"], "message");
        assert_eq!(processed["content"], "Hi Bob!");
        assert_eq!(processed["sender"], alice.public_key_hex());
    }

    // Guards the "message history is empty after a reload" bug: getMessages()
    // must include each message's real event id (not just sender/content/
    // createdAt), matching what processMessage's live-message path already
    // returns -- the JS side needs a stable id for React keys and dedup.
    #[test]
    fn get_messages_includes_real_event_id() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();
        let bob = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();

        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays).unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();

        let message_event = alice.create_message(&group_id, "Hi Bob!").unwrap();
        bob.join_group(&welcome, "").unwrap();
        let processed = bob.process_message(&message_event).unwrap();
        let processed: serde_json::Value = serde_json::from_str(&processed).unwrap();
        let processed_id = processed["id"].as_str().unwrap().to_owned();

        let messages: serde_json::Value = serde_json::from_str(&bob.get_messages(&group_id).unwrap()).unwrap();
        let messages = messages.as_array().unwrap();
        assert_eq!(messages.len(), 1, "expected exactly one message in history");
        let history_id = messages[0]["id"].as_str().unwrap();
        assert!(!history_id.is_empty(), "history entry must have a non-empty id");
        assert_eq!(
            history_id, processed_id,
            "history's id must match the same message's id from live processing"
        );
    }

    // Guards the live-test bug (AD-65 M2): mdk-core's `process_welcome` treats
    // its wrapper_event_id argument as a dedup key ("already processed this
    // exact delivery?"), so passing the same id for every welcome silently
    // makes every call after the first return the first welcome's stored
    // result. With a shared engine (Phase 4) receiving welcomes for MULTIPLE
    // different groups, this must not happen -- each welcome needs its own
    // real wrapper id (mirroring what mlsTransport.ts now passes: the real
    // kind-1059 gift-wrap event's own id).
    #[test]
    fn shared_engine_joins_multiple_distinct_welcomes() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();
        let carol = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();
        // Bob is the one shared engine, joining groups from two different peers.
        let bob = MlsEngine::create(&Keys::generate().secret_key().to_secret_hex()).unwrap();

        let bob_kp_for_alice = bob.create_key_package(relays.clone()).unwrap();
        let group_with_alice = alice
            .create_group(&bob_kp_for_alice, relays.clone())
            .unwrap();
        let group_with_alice: serde_json::Value = serde_json::from_str(&group_with_alice).unwrap();
        let welcome_from_alice = group_with_alice["welcomeRumors"][0]
            .as_str()
            .unwrap()
            .to_owned();

        let bob_kp_for_carol = bob.create_key_package(relays.clone()).unwrap();
        let group_with_carol = carol.create_group(&bob_kp_for_carol, relays).unwrap();
        let group_with_carol: serde_json::Value = serde_json::from_str(&group_with_carol).unwrap();
        let welcome_from_carol = group_with_carol["welcomeRumors"][0]
            .as_str()
            .unwrap()
            .to_owned();

        // Two distinct real event ids, exactly as mlsTransport.ts would supply
        // from two different kind-1059 gift-wrap events.
        bob.join_group(
            &welcome_from_alice,
            "1111111111111111111111111111111111111111111111111111111111111111",
        )
        .unwrap();
        let carol_join_result = bob.join_group(
            &welcome_from_carol,
            "2222222222222222222222222222222222222222222222222222222222222222",
        );

        assert!(
            carol_join_result.is_ok(),
            "joining a second, distinct welcome must succeed, not silently reuse the first: {:?}",
            carol_join_result.err()
        );

        let groups: serde_json::Value = serde_json::from_str(&bob.get_groups().unwrap()).unwrap();
        assert_eq!(
            groups.as_array().unwrap().len(),
            2,
            "bob must be in both groups, not just the first"
        );
    }
}
