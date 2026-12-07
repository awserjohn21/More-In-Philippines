//! Marmot/MLS WebAssembly bindings for the MoreInLaw - Online web chat (AD-65).
//!
//! `MlsEngine` is the per-user MLS engine: it wraps one `MDK<MdkMemoryStorage>`
//! plus the user's `nostr::Keys`, and exposes the real per-call MLS API (M4) to
//! JS through the `mlsEngine` TS facade. Every Nostr event crosses the wasm
//! boundary as a JSON string (serde ↔ `nostr` types); MLS group ids cross as hex.
//!
//! In-memory only (session-scoped) — snapshot/restore persistence is M2, relay
//! I/O is M3, and wiring into MlsChatSocket/useChat is M5.
//!
//! The engine holds only the user's PUBLIC key. Its one signature, the key-package
//! event, is returned unsigned and signed in JS by the chat signer, which may be a
//! NIP-07 browser extension that never reveals the secret. Extension calls are async
//! and this engine is deliberately sync (no `&self`-across-await at the wasm-bindgen
//! boundary), which is why signing stays outside it.

use wasm_bindgen::prelude::*;

use mdk_core::encrypted_media::{MediaProcessingOptions, MediaReference};
use mdk_core::messages::MessageProcessingResult;
use mdk_core::prelude::*;
use mdk_storage_traits::welcomes::types::WelcomeState;
use nostr::event::builder::EventBuilder;
use nostr::{Event, EventId, Kind, PublicKey, RelayUrl, Tag, TagKind, Timestamp, UnsignedEvent};
use serde_json::json;
use storage::MdkMemoryStorage;

// Vendored `mdk-memory-storage` 0.8.0 (MIT-licensed) source, with its two
// fields Arc-wrapped for shared-clone semantics (AD-65 M2) — the upstream crate
// keeps its `MDK::storage()` handle `pub(crate)`, so a caller outside mdk-core
// can't reach into an existing engine's storage to snapshot it; vendoring lets
// this crate hold its own extra handle to the same underlying state instead.
mod storage;

/// `mlsTransport.ts` matches "the person who sent it is not in the room" to drop such an
/// invitation quietly instead of reporting a failed join; keep that phrase.
const INVITER_NOT_IN_ROOM: &str = "invitation refused: the person who sent it is not in the room";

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

/// Name of a 1:1 Messages-chat group. Unchanged from before group kinds existed, so every
/// pre-existing DM group still carries it -- as do pre-existing video-room groups, which is
/// why the JS side still has to inspect a group's history to classify legacy ones.
pub const DM_GROUP_NAME: &str = "Direct message";
/// Name of a video-room chat line's group.
pub const ROOM_GROUP_NAME: &str = "Room chat";

/// Maps a `create_group` kind to the group name, or `None` for an unknown kind -- so a typo
/// on the JS side fails loudly instead of minting a name nothing recognises.
fn group_name_for_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "dm" => Some(DM_GROUP_NAME),
        "room" => Some(ROOM_GROUP_NAME),
        _ => None,
    }
}

/// A per-user MLS engine. Create one with the logged-in user's public key.
///
/// Holds its own `storage` handle alongside `mdk` (rather than reaching into
/// `mdk` for it) because `MDK::storage()` is `pub(crate)` upstream — a caller
/// outside mdk-core can't get to it. Since `MdkMemoryStorage` now derives
/// `Clone` over Arc-wrapped locks (AD-65 M2), both fields share the same
/// underlying state; `storage` exists solely so `export_snapshot` has
/// something to call `create_snapshot()` on.
#[wasm_bindgen]
pub struct MlsEngine {
    pubkey: PublicKey,
    mdk: MDK<MdkMemoryStorage>,
    storage: MdkMemoryStorage,
    /// This install's id among the account's devices; see `setDeviceId`.
    device_id: std::cell::RefCell<Option<String>>,
}

#[wasm_bindgen]
impl MlsEngine {
    /// Build an engine for the user's public key (hex or `npub`), with empty
    /// (session-only) storage.
    ///
    /// Named apart from the old secret-key `create` on purpose: a stale JS build
    /// calling this wasm fails loudly instead of having a 64-hex value read as the
    /// wrong kind of key.
    #[wasm_bindgen(js_name = createForPubkey)]
    pub fn create_for_pubkey(pubkey: &str) -> Result<MlsEngine, JsError> {
        Self::create_for_pubkey_with_snapshot(pubkey, "")
    }

    /// Build an engine restoring state from a previously exported snapshot
    /// (hex-encoded bytes from `exportSnapshot`) — the reload/persistence
    /// path (AD-65 M2). Falls back to empty storage if `snapshot_hex` is
    /// empty, so callers can pass through a possibly-absent cached snapshot
    /// without a separate branch. Snapshots never held keys, so ones saved by
    /// the secret-key engine restore unchanged.
    #[wasm_bindgen(js_name = createForPubkeyWithSnapshot)]
    pub fn create_for_pubkey_with_snapshot(
        pubkey: &str,
        snapshot_hex: &str,
    ) -> Result<MlsEngine, JsError> {
        let pubkey = PublicKey::parse(pubkey).map_err(err)?;
        let storage = MdkMemoryStorage::default();
        if !snapshot_hex.is_empty() {
            let bytes = hex::decode(snapshot_hex).map_err(err)?;
            storage::persist::import_snapshot_bytes(&storage, &bytes).map_err(err)?;
        }
        let mdk = MDK::new(storage.clone());
        Ok(MlsEngine {
            pubkey,
            mdk,
            storage,
            device_id: Default::default(),
        })
    }

    /// Which of the account's devices this is. Mailbox keys are posted with it as their `d`
    /// tag, and they are replaceable events, so relays keep exactly one current key per device
    /// and a room can be built with every device of a person. Not part of the snapshot: the
    /// caller keeps it with the chat keys and sets it on every start.
    /// Must be 64 hex characters (32 random bytes): MIP-00 requires that of a `d` tag, and mdk
    /// refuses a mailbox key with any other.
    #[wasm_bindgen(js_name = setDeviceId)]
    pub fn set_device_id(&self, device_id: &str) -> Result<(), JsError> {
        if device_id.len() != 64 || hex::decode(device_id).is_err() {
            return Err(JsError::new("a device id must be 64 hex characters"));
        }
        *self.device_id.borrow_mut() = Some(device_id.to_owned());
        Ok(())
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
        self.pubkey.to_hex()
    }

    /// Create this user's key-package event (kind 30443) so peers can add them
    /// to a group. Returns it UNSIGNED as JSON; the chat signer signs it before
    /// it is published.
    #[wasm_bindgen(js_name = createUnsignedKeyPackage)]
    pub fn create_unsigned_key_package(&self, relays: Vec<String>) -> Result<String, JsError> {
        let relays = parse_relays(relays)?;
        let data = self
            .mdk
            .create_key_package_for_event(&self.pubkey, relays)
            .map_err(err)?;
        let tags: Vec<Tag> = match self.device_id.borrow().as_deref() {
            Some(device_id) => data
                .tags_30443
                .into_iter()
                .filter(|tag| tag.as_slice().first().map(String::as_str) != Some("d"))
                .chain([
                    Tag::identifier(device_id),
                    // Marks a per-device key: older keys have a random 64-hex `d` too, and
                    // only this tells the two apart when fetching a person's devices.
                    Tag::custom(TagKind::Custom("device".into()), [device_id]),
                ])
                .collect(),
            None => data.tags_30443.into_iter().collect(),
        };
        let event = EventBuilder::new(Kind::Custom(KIND_KEY_PACKAGE_ADDRESSABLE), data.content)
            .tags(tags)
            .build(self.pubkey);
        serde_json::to_string(&event).map_err(err)
    }

    /// Create a group inviting the peer identified by their key-package event
    /// (JSON of a kind-30443/443 event). Returns `{ mlsGroupId, welcomeRumors }`,
    /// where each welcome rumor is a JSON kind-444 unsigned event to gift-wrap to
    /// the peer.
    ///
    /// `kind` is what the group is for -- `"dm"` (the 1:1 Messages chat) or
    /// `"room"` (a video-room chat line) -- and becomes the group's name (see
    /// [`group_name_for_kind`]). Both kinds are 2-member groups with the same two
    /// people, so the name is the only thing that tells them apart; the joiner
    /// receives it inside the welcome.
    #[wasm_bindgen(js_name = createGroup)]
    pub fn create_group(
        &self,
        peer_key_package_event_json: &str,
        relays: Vec<String>,
        kind: &str,
    ) -> Result<String, JsError> {
        let name = group_name_for_kind(kind).ok_or_else(|| {
            JsError::new(&format!(
                "unknown group kind {kind:?} (expected \"dm\" or \"room\")"
            ))
        })?;
        let peer_kp: Event = serde_json::from_str(peer_key_package_event_json).map_err(err)?;
        let relays = parse_relays(relays)?;
        let config = NostrGroupConfigData::new(
            name.to_owned(),
            String::new(),
            None,
            None,
            None,
            relays,
            vec![self.pubkey, peer_kp.pubkey],
        );
        let result = self
            .mdk
            .create_group(&self.pubkey, vec![peer_kp], config)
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

    /// A group with every device in `key_package_event_jsons` (one mailbox key per device, of
    /// either person, the builder's own other devices included), so each device reads every
    /// message. Returns `{ mlsGroupId, welcomeRumors }` with one welcome per key, in the same
    /// order. They all carry the same MLS Welcome, which any of the added devices can join from:
    /// send ONE per person. A second one to the same person makes their device join twice.
    ///
    /// Built in two steps because mdk refuses the builder's own identity among a new group's
    /// members: the builder alone first, then every device in one add, applied at once. That is
    /// race-free (nobody else is in the group yet), and since every device joins from that same
    /// add, none of them ever has a commit to process. Only the builder is an admin, so read
    /// membership from `getGroups`' `memberPubkeys`, never from the admin list.
    #[wasm_bindgen(js_name = createGroupWithMembers)]
    pub fn create_group_with_members(
        &self,
        key_package_event_jsons: Vec<String>,
        relays: Vec<String>,
        kind: &str,
    ) -> Result<String, JsError> {
        let name = group_name_for_kind(kind).ok_or_else(|| {
            JsError::new(&format!(
                "unknown group kind {kind:?} (expected \"dm\" or \"room\")"
            ))
        })?;
        let key_packages: Vec<Event> = key_package_event_jsons
            .iter()
            .map(|json| serde_json::from_str(json))
            .collect::<Result<_, _>>()
            .map_err(err)?;
        let relays = parse_relays(relays)?;
        let own = self.pubkey;
        let config = NostrGroupConfigData::new(
            name.to_owned(),
            String::new(),
            None,
            None,
            None,
            relays,
            vec![own],
        );
        let created = self
            .mdk
            .create_group(&own, Vec::new(), config)
            .map_err(err)?;
        let group_id = created.group.mls_group_id;
        let added = self
            .mdk
            .add_members(&group_id, &key_packages)
            .map_err(err)?;
        self.mdk.merge_pending_commit(&group_id).map_err(err)?;
        let welcome_rumors: Vec<String> = added
            .welcome_rumors
            .unwrap_or_default()
            .iter()
            .map(serde_json::to_string)
            .collect::<Result<_, _>>()
            .map_err(err)?;
        Ok(json!({
            "mlsGroupId": group_id_hex(&group_id),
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
    ///
    /// Refused with [`INVITER_NOT_IN_ROOM`] when the welcome's sender is not a member of the
    /// room it builds. The member list is whatever the builder wrote, so such a room can
    /// claim anyone (H-06). The caller must pass the rumor its gift wrap's seal authenticated:
    /// that is what makes the sender trustworthy.
    #[wasm_bindgen(js_name = joinGroup)]
    pub fn join_group(
        &self,
        welcome_rumor_json: &str,
        wrapper_event_id_hex: &str,
    ) -> Result<String, JsError> {
        self.join_welcome(welcome_rumor_json, wrapper_event_id_hex)
            .map_err(err)
    }

    /// Adds devices (one key package each) to an existing group: another device of either
    /// person, so every device of theirs reads the conversation from now on. Both people are
    /// admins of the groups this app creates, so either side may add. Returns
    /// `{ commitEventJson, welcomeRumors }`: publish the commit to the group and gift-wrap each
    /// welcome to its device. Then apply the commit when it comes back from the relay
    /// (`processMessage`), like anyone else's: only that path can roll it back if another
    /// device changed the group at the same moment and won (MIP-03). See
    /// `two_devices_adding_at_the_same_moment_still_agree_on_one_room`.
    #[wasm_bindgen(js_name = addMembers)]
    pub fn add_members(
        &self,
        mls_group_id: &str,
        key_package_event_jsons: Vec<String>,
    ) -> Result<String, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let key_packages: Vec<Event> = key_package_event_jsons
            .iter()
            .map(|json| serde_json::from_str(json))
            .collect::<Result<_, _>>()
            .map_err(err)?;
        let result = self
            .mdk
            .add_members(&group_id, &key_packages)
            .map_err(err)?;
        let welcome_rumors: Vec<String> = result
            .welcome_rumors
            .unwrap_or_default()
            .iter()
            .map(serde_json::to_string)
            .collect::<Result<_, _>>()
            .map_err(err)?;
        Ok(json!({
            "commitEventJson": serde_json::to_string(&result.evolution_event).map_err(err)?,
            "welcomeRumors": welcome_rumors,
        })
        .to_string())
    }

    /// Applies this device's own pending change (from `addMembers`) at once. Only safe when no
    /// other device can be changing the same group: a change applied this way can't be rolled
    /// back if a competing one wins, leaving this device on a group state nobody else has.
    /// Otherwise let the commit's relay echo apply it through `processMessage`.
    #[wasm_bindgen(js_name = mergePendingCommit)]
    pub fn merge_pending_commit(&self, mls_group_id: &str) -> Result<(), JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        self.mdk.merge_pending_commit(&group_id).map_err(err)
    }

    /// Encrypt a chat message (kind 9) into the group. `tags_json` is a JSON
    /// array of Nostr tags (e.g. `[["imeta", "url ...", "m ...", ...]]`) to
    /// attach to the INNER rumor -- not the outer kind:445 wrapper, which
    /// `mdk.create_message`'s own (unused here) third argument controls.
    /// Pass `"[]"` for a plain text message. Returns the MLS message event
    /// (JSON) to publish to relays.
    ///
    /// `sent_at_secs`, if given, becomes the rumor's own `created_at` (Unix
    /// seconds) in place of wall-clock now -- lets a caller that queued this
    /// message before a group existed yet (e.g. `MlsChatSocket.pending`)
    /// stamp it with when the user actually sent it, not whenever this call
    /// happens to finally run. A non-finite or negative value is ignored and
    /// falls back to `.build()`'s own default (now).
    #[wasm_bindgen(js_name = createMessage)]
    pub fn create_message(
        &self,
        mls_group_id: &str,
        text: &str,
        tags_json: &str,
        sent_at_secs: Option<f64>,
    ) -> Result<String, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let tags: Vec<Tag> = if tags_json.is_empty() {
            Vec::new()
        } else {
            serde_json::from_str(tags_json).map_err(err)?
        };
        let mut builder = EventBuilder::new(Kind::Custom(KIND_CHAT_MESSAGE), text).tags(tags);
        if let Some(secs) = sent_at_secs {
            if secs.is_finite() && secs >= 0.0 {
                builder = builder.custom_created_at(Timestamp::from_secs(secs as u64));
            }
        }
        let rumor = builder.build(self.pubkey);
        let event = self
            .mdk
            .create_message(&group_id, rumor, None)
            .map_err(err)?;
        serde_json::to_string(&event).map_err(err)
    }

    /// Whether this engine is already done with a group event, so a reload's replay of it can be
    /// skipped. Re-processing one does nothing useful yet costs a full save, and for a received
    /// message mdk marks it failed. These are the states mdk itself won't act on again; my own
    /// unechoed send and a message marked for retry still go through.
    #[wasm_bindgen(js_name = alreadyProcessed)]
    pub fn already_processed(&self, event_id_hex: &str) -> Result<bool, JsError> {
        use mdk_storage_traits::messages::types::ProcessedMessageState as State;
        use mdk_storage_traits::messages::MessageStorage;
        let id = EventId::from_hex(event_id_hex).map_err(err)?;
        let state = self
            .storage
            .find_processed_message_by_event_id(&id)
            .map_err(err)?
            .map(|p| p.state);
        Ok(matches!(
            state,
            Some(
                State::Processed | State::ProcessedCommit | State::Failed | State::EpochInvalidated
            )
        ))
    }

    /// Process an incoming MLS event (JSON). For an application (chat) message,
    /// returns `{ type: "message", sender, content, tags, createdAt }`; for
    /// control traffic (commits/proposals) returns `{ type: "control" }`.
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
                "tags": m.tags,
                "createdAt": m.created_at.as_secs(),
            }),
            _ => json!({ "type": "control" }),
        };
        Ok(out.to_string())
    }

    /// List this user's groups as `[{ mlsGroupId, nostrGroupId, name, memberPubkeys }]` (JSON).
    ///
    /// `name` says what the group is for: [`DM_GROUP_NAME`] or [`ROOM_GROUP_NAME`] (set by
    /// `create_group`'s `kind`, and carried to the joiner inside the welcome).
    ///
    /// `memberPubkeys` is `admin_pubkeys` (hex), not a dedicated membership
    /// field — this codebase only ever creates 2-person groups with
    /// BOTH parties passed as admins (see `create_group`), so for every group
    /// this app produces, admins == the full 2-person membership. Callers use
    /// this to find "the group with peer X" across a shared engine holding
    /// groups for multiple peers (AD-65 M2 phase 4/6) — if this app ever adds
    /// groups with non-admin members, this stops being a reliable membership
    /// signal and a real membership field would be needed instead.
    ///
    /// Leaves out rooms whose inviter is not a member (see `rooms_with_an_outside_inviter`):
    /// every chat path finds its room here, so a room someone built while posing as the peer
    /// is never adopted, and one planted before `join_group` refused them disappears.
    #[wasm_bindgen(js_name = getGroups)]
    pub fn get_groups(&self) -> Result<String, JsError> {
        let posed = self.rooms_with_an_outside_inviter();
        let groups: Vec<serde_json::Value> = self
            .mdk
            .get_groups()
            .map_err(err)?
            .into_iter()
            .filter(|g| !posed.contains(&group_id_hex(&g.mls_group_id)))
            .map(|g| {
                json!({
                    "mlsGroupId": group_id_hex(&g.mls_group_id),
                    "nostrGroupId": hex::encode(g.nostr_group_id),
                    "name": g.name,
                    "memberPubkeys": self
                        .mdk
                        .get_members(&g.mls_group_id)
                        .map(|members| members.iter().map(|pk| pk.to_hex()).collect::<Vec<_>>())
                        .unwrap_or_else(|_| g.admin_pubkeys.iter().map(|pk| pk.to_hex()).collect()),
                })
            })
            .collect();
        Ok(json!(groups).to_string())
    }

    /// List decrypted messages in a group as
    /// `[{ id, sender, content, tags, createdAt }]`.
    ///
    /// `id` is the message's real event id (hex) — needed so the JS side can
    /// give each history entry a stable identity for React keys and the
    /// dedup logic in `useChat.mergeMessage`, same as `processMessage`'s
    /// live-message path already provides. `tags` is included so an
    /// attachment's `imeta` tag survives history replay after a reload, not
    /// just the live receive path (AD-101 M1).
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
                    "tags": m.tags,
                    "createdAt": m.created_at.as_secs(),
                })
            })
            .collect();
        Ok(json!(messages).to_string())
    }

    /// Encrypt a file for upload to Blossom (AD-101 M1). Derives the file key
    /// from this group's MIP-04 exporter secret at the CURRENT epoch, so the
    /// resulting `imeta` tag is only decryptable while that epoch's secret is
    /// retained (see `find_message_epoch_by_tag_content` on the storage side
    /// for how a receiver later resolves the right historical epoch).
    ///
    /// `generate_blurhash` is deliberately forced off: mdk 0.8 still emits a
    /// blurhash for migration compatibility, but the current Marmot spec
    /// forbids it in `encrypted-media-v2` because a blurhash leaks the
    /// plaintext's rough appearance. Thumbhash is kept.
    #[wasm_bindgen(js_name = encryptAttachment)]
    pub fn encrypt_attachment(
        &self,
        mls_group_id: &str,
        bytes: &[u8],
        mime_type: &str,
        filename: &str,
        max_file_size: usize,
    ) -> Result<EncryptedAttachment, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let options = MediaProcessingOptions {
            sanitize_exif: true,
            generate_blurhash: false,
            generate_thumbhash: true,
            max_file_size: Some(max_file_size),
            ..MediaProcessingOptions::default()
        };
        let upload = self
            .mdk
            .media_manager(group_id)
            .encrypt_for_upload_with_options(bytes, mime_type, filename, &options)
            .map_err(err)?;
        Ok(EncryptedAttachment { upload })
    }

    /// Decrypt a downloaded Blossom blob (AD-101 M1). `imeta_tag_json` is the
    /// JSON array form of the `imeta` tag as carried on the message (i.e. one
    /// entry of that message's `tags`, matching what `processMessage` /
    /// `getMessages` now return). Verifies the AEAD tag and the plaintext
    /// SHA-256 internally; tries the epoch-hint path first via the stored
    /// message's `x` field, matching mdk's own `decrypt_from_download`.
    #[wasm_bindgen(js_name = decryptAttachment)]
    pub fn decrypt_attachment(
        &self,
        mls_group_id: &str,
        imeta_tag_json: &str,
        ciphertext: &[u8],
    ) -> Result<Vec<u8>, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let tag_values: Vec<String> = serde_json::from_str(imeta_tag_json).map_err(err)?;
        let tag = Tag::parse(tag_values).map_err(err)?;
        let manager = self.mdk.media_manager(group_id);
        let reference: MediaReference = manager.parse_imeta_tag(&tag).map_err(err)?;
        manager
            .decrypt_from_download(ciphertext, &reference)
            .map_err(err)
    }

    /// Builds the `imeta` tag (JSON array of strings) for a just-encrypted
    /// attachment, once the caller knows where the ciphertext was actually
    /// uploaded. Delegates to mdk's own `create_imeta_tag` rather than
    /// reformatting the fields by hand, so the wire format can never drift
    /// from what `decryptAttachment`/`parse_imeta_tag` expect.
    #[wasm_bindgen(js_name = imetaTag)]
    pub fn imeta_tag(
        &self,
        mls_group_id: &str,
        attachment: &EncryptedAttachment,
        url: &str,
    ) -> Result<String, JsError> {
        let group_id = group_id_from_hex(mls_group_id)?;
        let tag = self
            .mdk
            .media_manager(group_id)
            .create_imeta_tag(&attachment.upload, url);
        serde_json::to_value(&tag).map(|v| v.to_string()).map_err(err)
    }
}

impl MlsEngine {
    fn join_welcome(
        &self,
        welcome_rumor_json: &str,
        wrapper_event_id_hex: &str,
    ) -> Result<String, String> {
        let rumor: UnsignedEvent =
            serde_json::from_str(welcome_rumor_json).map_err(|e| e.to_string())?;
        let wrapper_event_id = if wrapper_event_id_hex.is_empty() {
            EventId::all_zeros()
        } else {
            EventId::from_hex(wrapper_event_id_hex).map_err(|e| e.to_string())?
        };
        // Use the welcome `process_welcome` itself returns, rather than
        // re-querying the pending list and taking `first()`. That old approach
        // had two distinct failure modes, both observed live:
        //
        //  1. `first()` is not necessarily the welcome just processed -- with
        //     more than one welcome pending it would accept an unrelated
        //     conversation's welcome and return ITS group id, silently wiring
        //     this join to the wrong group.
        //  2. `process_welcome` is idempotent by wrapper event id: for a
        //     welcome it has already processed it returns the STORED welcome,
        //     which is no longer `Pending` (it was accepted the first time).
        //     The pending list is then empty and the old code failed with "no
        //     pending welcome" -- permanently, since the processed-welcome
        //     record is part of the persisted (IndexedDB snapshot) state, so
        //     every retry and every reload hit the same dead end. A welcome
        //     re-delivered from a relay's backlog is completely normal, so
        //     this made a duplicate delivery poison the conversation.
        //
        // Accepting only while still `Pending` keeps a re-delivered welcome
        // idempotent: it resolves to the group already joined instead of
        // erroring. A genuinely-failed welcome still surfaces as mdk's own
        // `WelcomePreviouslyFailed`, carrying the real reason, rather than
        // being masked as an empty-list error.
        let welcome = self
            .mdk
            .process_welcome(&wrapper_event_id, &rumor)
            .map_err(|e| e.to_string())?;
        if welcome.state == WelcomeState::Pending {
            self.mdk
                .accept_welcome(&welcome)
                .map_err(|e| e.to_string())?;
        }
        // Checked after accepting because mdk keeps its welcome preview private, so members
        // can't be read before. A refused room stays stored, and `get_groups` hides it.
        // A redelivery comes back Accepted and is refused again here.
        let members = self
            .mdk
            .get_members(&welcome.mls_group_id)
            .map_err(|e| e.to_string())?;
        if !members.contains(&welcome.welcomer) {
            return Err(INVITER_NOT_IN_ROOM.to_owned());
        }
        Ok(json!({ "mlsGroupId": group_id_hex(&welcome.mls_group_id) }).to_string())
    }

    /// Rooms joined from a welcome whose sender is not among the members: built by someone
    /// posing as a member, whether refused by `join_welcome` or planted before that check.
    /// Read from the stored welcomes, an LRU of `DEFAULT_CACHE_SIZE`: after that many later
    /// invitations an old planted room's record can be evicted and the room listed again.
    fn rooms_with_an_outside_inviter(&self) -> std::collections::HashSet<String> {
        self.storage
            .all_welcomes()
            .into_iter()
            .filter(|w| w.state == WelcomeState::Accepted)
            .filter(|w| {
                matches!(self.mdk.get_members(&w.mls_group_id), Ok(members) if !members.contains(&w.welcomer))
            })
            .map(|w| group_id_hex(&w.mls_group_id))
            .collect()
    }
}

/// Wraps mdk's `EncryptedMediaUpload` for the wasm boundary: the ciphertext
/// crosses as a real `Uint8Array` (not base64-in-JSON), everything else as
/// JSON metadata, and the `imeta` tag is built on demand once the caller
/// knows the blob's uploaded URL.
#[wasm_bindgen]
pub struct EncryptedAttachment {
    upload: mdk_core::encrypted_media::EncryptedMediaUpload,
}

#[wasm_bindgen]
impl EncryptedAttachment {
    /// The encrypted bytes to PUT to Blossom.
    #[wasm_bindgen(getter)]
    pub fn ciphertext(&self) -> Vec<u8> {
        self.upload.encrypted_data.clone()
    }

    /// Hex-encoded SHA-256 of the ciphertext -- the Blossom content address
    /// (`x` tag on the BUD-11 upload auth event).
    #[wasm_bindgen(js_name = ciphertextSha256)]
    pub fn ciphertext_sha256(&self) -> String {
        hex::encode(self.upload.encrypted_hash)
    }

    /// Non-secret metadata (sizes, mime type, dimensions, thumbhash) as JSON,
    /// for UI use before the `imeta` tag exists.
    #[wasm_bindgen(js_name = metaJson)]
    pub fn meta_json(&self) -> String {
        json!({
            "mimeType": self.upload.mime_type,
            "filename": self.upload.filename,
            "originalSize": self.upload.original_size,
            "encryptedSize": self.upload.encrypted_size,
            "dimensions": self.upload.dimensions,
            "thumbhash": self.upload.thumbhash,
        })
        .to_string()
    }

}

#[cfg(test)]
mod tests {
    use super::*;
    use nostr::Keys;

    /// An engine plus the keys that sign for it, standing in for the app's chat signer: the
    /// engine itself never holds a secret key.
    struct TestEngine {
        engine: MlsEngine,
        keys: Keys,
    }

    impl TestEngine {
        fn new(keys: Keys) -> Self {
            let engine = MlsEngine::create_for_pubkey(&keys.public_key().to_hex()).unwrap();
            TestEngine { engine, keys }
        }

        /// The engine's unsigned mailbox, signed the way the app's signer does it.
        fn create_key_package(&self, relays: Vec<String>) -> Result<String, JsError> {
            let unsigned: UnsignedEvent =
                serde_json::from_str(&self.engine.create_unsigned_key_package(relays)?).unwrap();
            Ok(serde_json::to_string(&unsigned.sign_with_keys(&self.keys).unwrap()).unwrap())
        }
    }

    impl std::ops::Deref for TestEngine {
        type Target = MlsEngine;
        fn deref(&self) -> &MlsEngine {
            &self.engine
        }
    }

    // The engine holds only a public key; whoever holds the secret (the app's signer, possibly a
    // browser extension) signs its mailbox. A peer must be able to build a room from that
    // externally signed mailbox, and the pubkey-only engine must join, read, and survive a
    // snapshot restore.
    #[test]
    fn a_pubkey_only_engine_joins_from_an_externally_signed_mailbox() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob_keys = Keys::generate();
        let bob = MlsEngine::create_for_pubkey(&bob_keys.public_key().to_hex()).unwrap();
        assert_eq!(bob.public_key_hex(), bob_keys.public_key().to_hex());

        let unsigned: UnsignedEvent =
            serde_json::from_str(&bob.create_unsigned_key_package(relays.clone()).unwrap())
                .unwrap();
        assert_eq!(unsigned.pubkey, bob_keys.public_key());
        assert_eq!(unsigned.kind, Kind::Custom(KIND_KEY_PACKAGE_ADDRESSABLE));
        let signed = serde_json::to_string(&unsigned.sign_with_keys(&bob_keys).unwrap()).unwrap();

        let group = alice.create_group(&signed, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let message = alice
            .create_message(&group_id, "Hi Bob!", "[]", None)
            .unwrap();
        bob.join_group(group["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();
        let processed: serde_json::Value =
            serde_json::from_str(&bob.process_message(&message).unwrap()).unwrap();
        assert_eq!(processed["content"], "Hi Bob!");

        let restored = MlsEngine::create_for_pubkey_with_snapshot(
            &bob_keys.public_key().to_hex(),
            &bob.export_snapshot().unwrap(),
        )
        .unwrap();
        let history: serde_json::Value =
            serde_json::from_str(&restored.get_messages(&group_id).unwrap()).unwrap();
        assert_eq!(history[0]["content"], "Hi Bob!");
    }

    // Drives the per-call MlsEngine API through a full 1:1 flow, mirroring
    // mdk-core's own example: Alice creates a group from Bob's key package,
    // sends "Hi Bob!", Bob joins from the welcome and decrypts it.
    #[test]
    fn per_call_round_trip_hi_bob() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());

        // Bob publishes a key package; Alice creates the group with it.
        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();

        // Alice sends a message before Bob has joined.
        let message_event = alice
            .create_message(&group_id, "Hi Bob!", "[]", None)
            .unwrap();

        // Bob joins and decrypts.
        bob.join_group(&welcome, "").unwrap();
        let processed = bob.process_message(&message_event).unwrap();
        let processed: serde_json::Value = serde_json::from_str(&processed).unwrap();
        assert_eq!(processed["type"], "message");
        assert_eq!(processed["content"], "Hi Bob!");
        assert_eq!(processed["sender"], alice.public_key_hex());
    }

    // The 1:1 chat and the video-room chat both create 2-member groups with the same two
    // people; the group name is the only thing telling them apart. Both sides must see it --
    // the joiner's copy comes from inside the welcome, so this checks Bob's view, not just
    // Alice's.
    #[test]
    fn group_kind_name_reaches_the_joiner() {
        for (kind, expected) in [("dm", DM_GROUP_NAME), ("room", ROOM_GROUP_NAME)] {
            let relays = vec!["ws://localhost:8080".to_owned()];
            let alice = TestEngine::new(Keys::generate());
            let bob = TestEngine::new(Keys::generate());

            let bob_kp = bob.create_key_package(relays.clone()).unwrap();
            let group = alice.create_group(&bob_kp, relays, kind).unwrap();
            let group: serde_json::Value = serde_json::from_str(&group).unwrap();
            let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();
            bob.join_group(&welcome, "").unwrap();

            for (who, engine) in [("creator", &alice), ("joiner", &bob)] {
                let groups: serde_json::Value =
                    serde_json::from_str(&engine.get_groups().unwrap()).unwrap();
                assert_eq!(groups.as_array().unwrap().len(), 1, "{kind}/{who}");
                assert_eq!(groups[0]["name"], expected, "{kind}/{who}");
            }
        }
    }

    // `create_group` rejects an unknown kind through this mapping. Tested directly because
    // building the `JsError` it returns can't run outside a wasm runtime.
    #[test]
    fn unknown_group_kind_has_no_name() {
        assert_eq!(group_name_for_kind("dm"), Some(DM_GROUP_NAME));
        assert_eq!(group_name_for_kind("room"), Some(ROOM_GROUP_NAME));
        for bad in ["", "DM", "Room", "direct", "Direct message"] {
            assert_eq!(group_name_for_kind(bad), None, "{bad:?}");
        }
    }

    // Guards the "queued message shows the flush time, not the send time" bug:
    // a message sent while the group handshake hasn't finished yet sits queued
    // client-side and only actually calls create_message() once it does, which
    // can be well after the user hit send. `sent_at_secs` exists so a caller
    // can stamp the ORIGINAL send time onto the event instead of whatever time
    // `create_message` happens to run at.
    //
    // Checked via the DECRYPTED `createdAt` (processMessage's/getMessages'
    // JSON field, sourced from mdk-core's stored message record's
    // `created_at`, i.e. the inner rumor's timestamp) -- not the outer kind:445
    // wrapper event's own top-level `created_at`, which `build_message_event`
    // always signs with a fresh ephemeral key at wall-clock now regardless of
    // this parameter. The decrypted `createdAt` is what `toChatMessage()`
    // actually displays, so it's the one this fix needs to affect.
    #[test]
    fn create_message_honors_custom_sent_at() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());

        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();

        // An arbitrary point well in the past -- if this weren't honored, the
        // decrypted createdAt would be wall-clock now instead.
        let sent_at_secs = 1_700_000_000_f64;
        let message_event = alice
            .create_message(&group_id, "queued while ago", "[]", Some(sent_at_secs))
            .unwrap();

        bob.join_group(&welcome, "").unwrap();
        let processed = bob.process_message(&message_event).unwrap();
        let processed: serde_json::Value = serde_json::from_str(&processed).unwrap();
        assert_eq!(processed["createdAt"], sent_at_secs as u64);
    }

    // Guards the "no pending welcome" bug: a welcome re-delivered under the
    // same wrapper event id (a relay replaying its backlog -- entirely normal)
    // must resolve to the group already joined, not fail. `process_welcome` is
    // idempotent and hands back the stored, already-accepted welcome, so the
    // old "re-query pending welcomes and take first()" approach saw an empty
    // list and errored -- permanently, because the processed-welcome record is
    // part of the persisted snapshot state, so reloads and retries all hit the
    // same dead end and the conversation could never be joined on that device.
    #[test]
    fn join_group_is_idempotent_for_a_redelivered_welcome() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());

        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();

        // A real wrapper event id, since the dedup this guards is keyed on it.
        let wrapper_id = EventId::all_zeros().to_hex();

        let first = bob.join_group(&welcome, &wrapper_id).unwrap();
        let first: serde_json::Value = serde_json::from_str(&first).unwrap();

        // Same welcome, same wrapper id -- must succeed and name the same group.
        let second = bob
            .join_group(&welcome, &wrapper_id)
            .expect("a re-delivered welcome must not fail to join");
        let second: serde_json::Value = serde_json::from_str(&second).unwrap();

        assert_eq!(first["mlsGroupId"], second["mlsGroupId"]);
        // Still exactly one group -- the redelivery didn't create a duplicate.
        let groups: serde_json::Value = serde_json::from_str(&bob.get_groups().unwrap()).unwrap();
        assert_eq!(groups.as_array().unwrap().len(), 1);
    }

    // Guards the "message history is empty after a reload" bug: getMessages()
    // must include each message's real event id (not just sender/content/
    // createdAt), matching what processMessage's live-message path already
    // returns -- the JS side needs a stable id for React keys and dedup.
    #[test]
    fn get_messages_includes_real_event_id() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());

        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let welcome = group["welcomeRumors"][0].as_str().unwrap().to_owned();

        let message_event = alice
            .create_message(&group_id, "Hi Bob!", "[]", None)
            .unwrap();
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
        let alice = TestEngine::new(Keys::generate());
        let carol = TestEngine::new(Keys::generate());
        // Bob is the one shared engine, joining groups from two different peers.
        let bob = TestEngine::new(Keys::generate());

        let bob_kp_for_alice = bob.create_key_package(relays.clone()).unwrap();
        let group_with_alice = alice
            .create_group(&bob_kp_for_alice, relays.clone(), "dm")
            .unwrap();
        let group_with_alice: serde_json::Value = serde_json::from_str(&group_with_alice).unwrap();
        let welcome_from_alice = group_with_alice["welcomeRumors"][0]
            .as_str()
            .unwrap()
            .to_owned();

        let bob_kp_for_carol = bob.create_key_package(relays.clone()).unwrap();
        let group_with_carol = carol.create_group(&bob_kp_for_carol, relays, "dm").unwrap();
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

    // AD-101 M1: core attachment round trip -- encrypt, build the imeta tag,
    // parse it back, decrypt, and recover byte-identical plaintext.
    #[test]
    fn encrypt_decrypt_attachment_round_trip() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());

        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();

        let plaintext = b"a small fake pdf, just for the round trip";
        let attachment = alice
            .encrypt_attachment(&group_id, plaintext, "application/pdf", "doc.pdf", 25_000_000)
            .unwrap();
        assert_ne!(
            attachment.ciphertext(),
            plaintext,
            "encryption must actually change the bytes"
        );

        let imeta_tag_json = alice
            .imeta_tag(&group_id, &attachment, "https://blossom.example/blob")
            .unwrap();
        // imetaTag returns the tag as a JSON array of strings (mirroring how
        // processMessage/getMessages already emit tags), so it round-trips
        // straight into decryptAttachment without extra wrapping.
        let decrypted = alice
            .decrypt_attachment(&group_id, &imeta_tag_json, &attachment.ciphertext())
            .unwrap();
        assert_eq!(decrypted, plaintext);
    }

    // AD-101 M1: the epoch-hint path. Encrypt+send an attachment, advance the
    // group epoch further (self_update + merge, mirroring mdk's own
    // `advance_epochs` test helper), then decrypt using a key derived at an
    // OLDER epoch than the group's current one -- this only succeeds if
    // decryptAttachment resolves the historical exporter secret via the
    // stored message's epoch hint rather than assuming "current epoch".
    #[test]
    fn decrypt_attachment_after_epoch_advance() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());

        let bob_kp = bob.create_key_package(relays.clone()).unwrap();
        let group = alice.create_group(&bob_kp, relays, "dm").unwrap();
        let group: serde_json::Value = serde_json::from_str(&group).unwrap();
        let group_id = group["mlsGroupId"].as_str().unwrap().to_owned();
        let group_id_typed = group_id_from_hex(&group_id).unwrap();

        // mdk-core only PERSISTS an epoch's MIP-04 exporter secret at the
        // moment it merges INTO that epoch (`merge_pending_commit`). The
        // epoch produced by `create_group`'s own initial commit is never
        // persisted on the creator's side (only a peer who *receives* and
        // processes a commit caches that commit's resulting epoch). Advance
        // once before sending so the send epoch's secret is actually cached
        // and available for the later historical lookup -- this mirrors
        // real usage, where a fresh group either receives a peer commit or
        // rotates via self-update long before real attachment traffic.
        alice.mdk.self_update(&group_id_typed).unwrap();
        alice.mdk.merge_pending_commit(&group_id_typed).unwrap();

        let plaintext = b"attachment sent before the epoch moved on";
        let attachment = alice
            .encrypt_attachment(&group_id, plaintext, "application/pdf", "doc.pdf", 25_000_000)
            .unwrap();
        let imeta_tag_json = alice
            .imeta_tag(&group_id, &attachment, "https://blossom.example/blob")
            .unwrap();

        // Send the imeta tag as a real chat message so mdk records this
        // attachment's source epoch against a stored message -- that record
        // is exactly what the epoch-hint lookup searches.
        let tags_json = json!([serde_json::from_str::<Vec<String>>(&imeta_tag_json).unwrap()])
            .to_string();
        alice
            .create_message(&group_id, "", &tags_json, None)
            .unwrap();

        // Advance the epoch twice more, same pattern as mdk-core's own
        // `advance_epochs` helper in encrypted_media/manager.rs tests.
        for _ in 0..2 {
            alice.mdk.self_update(&group_id_typed).unwrap();
            alice.mdk.merge_pending_commit(&group_id_typed).unwrap();
        }

        let decrypted = alice
            .decrypt_attachment(&group_id, &imeta_tag_json, &attachment.ciphertext())
            .unwrap();
        assert_eq!(
            decrypted, plaintext,
            "decryption must still succeed after the group epoch has moved on"
        );
    }

    // A file sent while the other person was logged out. Their logout erased the keys to the
    // old room, so the sender re-locks the file for the new room from the copy it can still
    // open. Only the encrypted file and the old room's keys are needed, never the original.
    #[test]
    fn a_file_from_the_old_room_can_be_relocked_for_the_new_room() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob_keys = Keys::generate();
        let bob = TestEngine::new(bob_keys.clone());

        let old_room = alice
            .create_group(
                &bob.create_key_package(relays.clone()).unwrap(),
                relays.clone(),
                "dm",
            )
            .unwrap();
        let old_room: serde_json::Value = serde_json::from_str(&old_room).unwrap();
        let old_room_id = old_room["mlsGroupId"].as_str().unwrap().to_owned();
        bob.join_group(old_room["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();

        let plaintext = b"signed contract, sent while Bob was logged out";
        let sent = alice
            .encrypt_attachment(
                &old_room_id,
                plaintext,
                "application/pdf",
                "contract.pdf",
                25_000_000,
            )
            .unwrap();
        let sent_tag = alice
            .imeta_tag(&old_room_id, &sent, "https://blossom.example/old")
            .unwrap();
        let tags_json =
            json!([serde_json::from_str::<Vec<String>>(&sent_tag).unwrap()]).to_string();
        alice
            .create_message(&old_room_id, "here it is", &tags_json, None)
            .unwrap();

        // Bob logs out and back in: same identity, a brand-new engine with no rooms.
        let bob_again = TestEngine::new(bob_keys.clone());
        let new_room = alice
            .create_group(
                &bob_again.create_key_package(relays.clone()).unwrap(),
                relays,
                "dm",
            )
            .unwrap();
        let new_room: serde_json::Value = serde_json::from_str(&new_room).unwrap();
        let new_room_id = new_room["mlsGroupId"].as_str().unwrap().to_owned();
        bob_again
            .join_group(new_room["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();

        let recovered = alice
            .decrypt_attachment(&old_room_id, &sent_tag, &sent.ciphertext())
            .unwrap();
        let relocked = alice
            .encrypt_attachment(
                &new_room_id,
                &recovered,
                "application/pdf",
                "contract.pdf",
                25_000_000,
            )
            .unwrap();
        let relocked_tag = alice
            .imeta_tag(&new_room_id, &relocked, "https://blossom.example/new")
            .unwrap();

        let opened = bob_again
            .decrypt_attachment(&new_room_id, &relocked_tag, &relocked.ciphertext())
            .unwrap();
        assert_eq!(opened, plaintext);
    }

    // Multi-device: the same person on two devices (an office PC and a phone) must be two
    // separate members of the same room, so each device reads everything sent after it joined.

    #[test]
    fn a_reload_skips_events_this_device_already_finished() {
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());
        let room = room_between(&alice, &bob);
        let sent = alice.create_message(&room, "hello", "[]", None).unwrap();
        let event: Event = serde_json::from_str(&sent).unwrap();
        let id = event.id.to_hex();

        assert!(
            !alice.already_processed(&id).unwrap(),
            "my own send still needs its echo"
        );
        assert!(!bob.already_processed(&id).unwrap());
        bob.process_message(&sent).unwrap();
        assert!(bob.already_processed(&id).unwrap());
        // Earlier builds replayed it on every reload, which marks it failed: still finished.
        bob.mdk.process_message(&event).unwrap();
        assert!(bob.already_processed(&id).unwrap());
        alice.mdk.process_message(&event).unwrap();
        assert!(
            alice.already_processed(&id).unwrap(),
            "finished once its echo is seen"
        );
    }

    /// Run with `cargo test --release measure_ -- --ignored --nocapture`. Prints what a long chat
    /// costs: one save of the store, one restore, and a page reload's replay of known events.
    #[test]
    #[ignore]
    fn measure_a_long_conversation() {
        use std::time::Instant;
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());
        let room = room_between(&alice, &bob);
        let text = "A typical line about the hearing on Thursday, the documents, and the fee.";
        let mut from_alice = Vec::new();
        let mut from_bob = Vec::new();
        for _ in 0..1000 {
            let sent = alice.create_message(&room, text, "[]", None).unwrap();
            let id =
                serde_json::from_str::<serde_json::Value>(&bob.process_message(&sent).unwrap())
                    .unwrap()["id"]
                    .as_str()
                    .unwrap()
                    .to_owned();
            let receipt = bob
                .create_message(&room, "", &json!([["ack-of", id]]).to_string(), None)
                .unwrap();
            alice.process_message(&receipt).unwrap();
            from_alice.push(sent);
            from_bob.push(receipt);
        }

        let started = Instant::now();
        let saved = bob.export_snapshot().unwrap();
        let save_ms = started.elapsed().as_millis();
        let started = Instant::now();
        let restored =
            MlsEngine::create_for_pubkey_with_snapshot(&bob.keys.public_key().to_hex(), &saved)
                .unwrap();
        let restore_ms = started.elapsed().as_millis();
        drop(restored);
        println!(
            "store after 1000 messages + 1000 receipts: {} hex chars ({:.1} MB)",
            saved.len(),
            saved.len() as f64 / 1e6
        );
        println!("one save (export + hex): {save_ms} ms; one restore: {restore_ms} ms");

        let replay = |events: &[String], label: &str| {
            use mdk_core::messages::MessageProcessingResult as R;
            use mdk_storage_traits::messages::MessageStorage;
            let mut results = std::collections::BTreeMap::<String, usize>::new();
            let mut states = std::collections::BTreeMap::<String, usize>::new();
            let started = Instant::now();
            for json in events {
                let event: Event = serde_json::from_str(json).unwrap();
                let name = match bob.mdk.process_message(&event) {
                    Ok(R::ApplicationMessage(_)) => "Ok message".to_owned(),
                    Ok(R::Unprocessable { .. }) => "Ok unprocessable".to_owned(),
                    Ok(_) => "Ok other".to_owned(),
                    Err(e) => format!("Err {e}"),
                };
                *results.entry(name).or_default() += 1;
            }
            let ms = started.elapsed().as_millis();
            for json in events {
                let event: Event = serde_json::from_str(json).unwrap();
                let state = bob
                    .storage
                    .find_processed_message_by_event_id(&event.id)
                    .unwrap()
                    .map(|p| p.state.to_string())
                    .unwrap_or_else(|| "none".to_owned());
                *states.entry(state).or_default() += 1;
            }
            println!("reload replay of {} {label}: {ms} ms, results {results:?}, record states after {states:?}", events.len());
            results
                .iter()
                .filter(|(k, _)| k.starts_with("Ok"))
                .map(|(_, v)| v)
                .sum::<usize>()
        };
        let ok_received = replay(&from_alice, "messages already received");
        let ok_own = replay(&from_bob, "own sends, first relay echo");
        let ok_own_again = replay(&from_bob, "own sends, echo replayed on a later reload");
        println!(
            "saves a reload triggers today: about {} x {save_ms} ms = {} ms",
            ok_received + ok_own_again,
            (ok_received + ok_own_again) as u128 * save_ms
        );
        let _ = ok_own;
    }

    /// A room an outsider built while claiming `lawyer_hex`, holding `victim`, and its welcome
    /// re-authored to the outsider's own key, as the sealed gift wrap forces it to be.
    fn forged_room_for(victim: &TestEngine, lawyer_hex: &str) -> (MlsEngine, String, String) {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let fake_lawyer = MlsEngine::create_for_pubkey(lawyer_hex).unwrap();
        let built = fake_lawyer
            .create_group(
                &victim.create_key_package(relays.clone()).unwrap(),
                relays,
                "dm",
            )
            .unwrap();
        let built: serde_json::Value = serde_json::from_str(&built).unwrap();
        let mut rumor: UnsignedEvent =
            serde_json::from_str(built["welcomeRumors"][0].as_str().unwrap()).unwrap();
        rumor.pubkey = Keys::generate().public_key();
        rumor.id = None;
        rumor.ensure_id();
        (
            fake_lawyer,
            built["mlsGroupId"].as_str().unwrap().to_owned(),
            serde_json::to_string(&rumor).unwrap(),
        )
    }

    fn listed_group_ids(engine: &MlsEngine) -> Vec<String> {
        let groups: serde_json::Value =
            serde_json::from_str(&engine.get_groups().unwrap()).unwrap();
        groups
            .as_array()
            .unwrap()
            .iter()
            .map(|g| g["mlsGroupId"].as_str().unwrap().to_owned())
            .collect()
    }

    // H-06: the welcome's sender is authenticated by its seal, but the member list is whatever
    // the builder wrote. A sender who is not a member is an outsider posing as a member.
    #[test]
    fn a_welcome_from_someone_who_is_not_in_the_room_is_not_a_room_with_the_claimed_peer() {
        let victim = TestEngine::new(Keys::generate());
        let lawyer_hex = Keys::generate().public_key().to_hex();
        let (_, group_id, welcome) = forged_room_for(&victim, &lawyer_hex);

        let refused = victim
            .join_welcome(&welcome, &EventId::all_zeros().to_hex())
            .expect_err("an outsider's room must not be joined");
        assert_eq!(refused, INVITER_NOT_IN_ROOM);
        // mlsTransport.ts matches this phrase to skip the invitation quietly.
        assert!(refused.contains("the person who sent it is not in the room"));
        assert!(!listed_group_ids(&victim).contains(&group_id));
    }

    #[test]
    fn the_same_refused_welcome_delivered_again_is_still_refused() {
        let victim = TestEngine::new(Keys::generate());
        let lawyer_hex = Keys::generate().public_key().to_hex();
        let (_, group_id, welcome) = forged_room_for(&victim, &lawyer_hex);
        let wrapper = Keys::generate().public_key().to_hex();

        assert_eq!(
            victim.join_welcome(&welcome, &wrapper),
            Err(INVITER_NOT_IN_ROOM.to_owned())
        );
        assert_eq!(
            victim.join_welcome(&welcome, &wrapper),
            Err(INVITER_NOT_IN_ROOM.to_owned())
        );
        assert!(!listed_group_ids(&victim).contains(&group_id));
    }

    // A room planted before this check existed was accepted without it; it must stop being a
    // room the app can find, including after the engine is restored from a snapshot.
    #[test]
    fn a_room_joined_before_this_check_is_hidden_after_a_reload() {
        let victim_keys = Keys::generate();
        let victim = TestEngine::new(victim_keys.clone());
        let lawyer_hex = Keys::generate().public_key().to_hex();
        let (_, group_id, welcome) = forged_room_for(&victim, &lawyer_hex);
        let rumor: UnsignedEvent = serde_json::from_str(&welcome).unwrap();
        let planted = victim
            .mdk
            .process_welcome(&EventId::all_zeros(), &rumor)
            .unwrap();
        victim.mdk.accept_welcome(&planted).unwrap();

        let restored = MlsEngine::create_for_pubkey_with_snapshot(
            &victim_keys.public_key().to_hex(),
            &victim.export_snapshot().unwrap(),
        )
        .unwrap();
        assert!(!listed_group_ids(&victim).contains(&group_id));
        assert!(!listed_group_ids(&restored).contains(&group_id));
    }

    #[test]
    fn a_room_built_by_the_other_person_is_still_listed_for_the_joiner() {
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());
        let room = room_between(&alice, &bob);

        let groups: serde_json::Value = serde_json::from_str(&bob.get_groups().unwrap()).unwrap();
        let listed = groups
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["mlsGroupId"] == room.as_str())
            .expect("the other person's room is listed");
        let mut members: Vec<&str> = listed["memberPubkeys"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m.as_str().unwrap())
            .collect();
        members.sort();
        let (a, b) = (alice.public_key_hex(), bob.public_key_hex());
        let mut expected = vec![a.as_str(), b.as_str()];
        expected.sort();
        assert_eq!(members, expected);
    }

    fn content_of(processed: &str) -> String {
        let value: serde_json::Value = serde_json::from_str(processed).unwrap();
        assert_eq!(
            value["type"], "message",
            "expected a chat message, got {value}"
        );
        value["content"].as_str().unwrap().to_owned()
    }

    /// A 1:1 room between `alice_pc` and `bob`; returns its id.
    fn room_between(alice_pc: &TestEngine, bob: &TestEngine) -> String {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let room = alice_pc
            .create_group(
                &bob.create_key_package(relays.clone()).unwrap(),
                relays,
                "dm",
            )
            .unwrap();
        let room: serde_json::Value = serde_json::from_str(&room).unwrap();
        bob.join_group(room["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();
        room["mlsGroupId"].as_str().unwrap().to_owned()
    }

    /// `adder` adds `device` to `room`; everyone in `others` applies the change; `device` joins.
    fn add_device(adder: &TestEngine, room: &str, device: &TestEngine, others: &[&TestEngine]) {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let added = adder
            .add_members(room, vec![device.create_key_package(relays).unwrap()])
            .unwrap();
        let added: serde_json::Value = serde_json::from_str(&added).unwrap();
        adder.merge_pending_commit(room).unwrap();
        for other in others {
            other
                .process_message(added["commitEventJson"].as_str().unwrap())
                .unwrap();
        }
        device
            .join_group(added["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();
    }

    fn assert_everyone_reads_everyone(
        alice_pc: &MlsEngine,
        alice_phone: &MlsEngine,
        bob: &MlsEngine,
        room: &str,
    ) {
        let from_bob = bob.create_message(room, "from Bob", "[]", None).unwrap();
        assert_eq!(
            content_of(&alice_pc.process_message(&from_bob).unwrap()),
            "from Bob"
        );
        assert_eq!(
            content_of(&alice_phone.process_message(&from_bob).unwrap()),
            "from Bob"
        );

        let from_phone = alice_phone
            .create_message(room, "from the phone", "[]", None)
            .unwrap();
        assert_eq!(
            content_of(&bob.process_message(&from_phone).unwrap()),
            "from the phone"
        );
        assert_eq!(
            content_of(&alice_pc.process_message(&from_phone).unwrap()),
            "from the phone"
        );

        let from_pc = alice_pc
            .create_message(room, "from the PC", "[]", None)
            .unwrap();
        assert_eq!(
            content_of(&bob.process_message(&from_pc).unwrap()),
            "from the PC"
        );
        assert_eq!(
            content_of(&alice_phone.process_message(&from_pc).unwrap()),
            "from the PC"
        );
    }

    #[test]
    fn a_second_device_added_by_the_first_reads_and_is_read_by_everyone() {
        let alice_keys = Keys::generate();
        let alice_pc = TestEngine::new(alice_keys.clone());
        let alice_phone = TestEngine::new(alice_keys.clone());
        let bob = TestEngine::new(Keys::generate());
        let room = room_between(&alice_pc, &bob);

        add_device(&alice_pc, &room, &alice_phone, &[&bob]);

        assert_everyone_reads_everyone(&alice_pc, &alice_phone, &bob, &room);
        let members = alice_pc
            .mdk
            .get_members(&group_id_from_hex(&room).unwrap())
            .unwrap();
        assert_eq!(
            members.len(),
            2,
            "two devices of one person are still one person"
        );
    }

    #[test]
    fn the_other_person_can_add_your_second_device() {
        let alice_keys = Keys::generate();
        let alice_pc = TestEngine::new(alice_keys.clone());
        let alice_phone = TestEngine::new(alice_keys.clone());
        let bob = TestEngine::new(Keys::generate());
        let room = room_between(&alice_pc, &bob);

        add_device(&bob, &room, &alice_phone, &[&alice_pc]);

        assert_everyone_reads_everyone(&alice_pc, &alice_phone, &bob, &room);
    }

    #[test]
    fn two_devices_adding_at_the_same_moment_still_agree_on_one_room() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice_keys = Keys::generate();
        let alice_pc = TestEngine::new(alice_keys.clone());
        let alice_phone = TestEngine::new(alice_keys.clone());
        let alice_tablet = TestEngine::new(alice_keys.clone());
        let bob = TestEngine::new(Keys::generate());
        let room = room_between(&alice_pc, &bob);
        add_device(&alice_pc, &room, &alice_phone, &[&bob]);

        // Both of Alice's devices add the tablet before seeing each other's change.
        let tablet_kp_for_pc = alice_tablet.create_key_package(relays.clone()).unwrap();
        let tablet_kp_for_phone = alice_tablet.create_key_package(relays).unwrap();
        let by_pc: serde_json::Value =
            serde_json::from_str(&alice_pc.add_members(&room, vec![tablet_kp_for_pc]).unwrap())
                .unwrap();
        let by_phone: serde_json::Value = serde_json::from_str(
            &alice_phone
                .add_members(&room, vec![tablet_kp_for_phone])
                .unwrap(),
        )
        .unwrap();
        let commit_by_pc = by_pc["commitEventJson"].as_str().unwrap();
        let commit_by_phone = by_phone["commitEventJson"].as_str().unwrap();

        // Neither device applies its own change on the spot: each applies changes as they come
        // back from the relay, its own included, so a loser can be rolled back (MIP-03). Both
        // devices see their own change first, so whichever lost has to roll back. Straight to
        // mdk: a losing change is an error, and the wrapper's JsError can't exist off-browser.
        let commit_by_pc: Event = serde_json::from_str(commit_by_pc).unwrap();
        let commit_by_phone: Event = serde_json::from_str(commit_by_phone).unwrap();
        let _ = bob.mdk.process_message(&commit_by_pc);
        let _ = bob.mdk.process_message(&commit_by_phone);
        let _ = alice_pc.mdk.process_message(&commit_by_pc);
        let _ = alice_pc.mdk.process_message(&commit_by_phone);
        let _ = alice_phone.mdk.process_message(&commit_by_phone);
        let _ = alice_phone.mdk.process_message(&commit_by_pc);

        // The tablet joins from the kept change: earliest, then the smallest event id.
        let pc_wins = (commit_by_pc.created_at, commit_by_pc.id)
            <= (commit_by_phone.created_at, commit_by_phone.id);
        let winner = if pc_wins { &by_pc } else { &by_phone };
        alice_tablet
            .join_group(winner["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();

        assert_everyone_reads_everyone(&alice_pc, &alice_phone, &bob, &room);
        let from_bob = bob
            .create_message(&room, "to all three", "[]", None)
            .unwrap();
        assert_eq!(
            content_of(&alice_tablet.process_message(&from_bob).unwrap()),
            "to all three"
        );
    }

    // Every device of both people in one room: each install has a device id, posted as its
    // mailbox key's `d` tag so relays keep one current key per device.

    /// A valid device id (64 hex characters), distinct per `n`.
    fn device_id(n: u8) -> String {
        format!("{n:02x}").repeat(32)
    }

    fn d_tag_of(key_package_json: &str) -> String {
        let event: serde_json::Value = serde_json::from_str(key_package_json).unwrap();
        event["tags"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t[0] == "d")
            .map(|t| t[1].as_str().unwrap().to_owned())
            .expect("a mailbox key has a d tag")
    }

    #[test]
    fn a_mailbox_key_carries_the_device_id_and_still_builds_a_room() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob = TestEngine::new(Keys::generate());
        bob.set_device_id(&device_id(1)).unwrap();

        let first = bob.create_key_package(relays.clone()).unwrap();
        let second = bob.create_key_package(relays.clone()).unwrap();
        assert_eq!(d_tag_of(&first), device_id(1));
        assert_eq!(
            d_tag_of(&second),
            device_id(1),
            "the same device always posts under the same d"
        );
        let event: serde_json::Value = serde_json::from_str(&second).unwrap();
        assert!(
            event["tags"]
                .as_array()
                .unwrap()
                .iter()
                .any(|t| t[0] == "device" && t[1] == device_id(1)),
            "a per-device key is marked as one"
        );

        let room = alice.create_group(&second, relays, "dm").unwrap();
        let room: serde_json::Value = serde_json::from_str(&room).unwrap();
        let room_id = room["mlsGroupId"].as_str().unwrap().to_owned();
        bob.join_group(room["welcomeRumors"][0].as_str().unwrap(), "")
            .unwrap();
        let hello = alice.create_message(&room_id, "hello", "[]", None).unwrap();
        assert_eq!(content_of(&bob.process_message(&hello).unwrap()), "hello");
    }

    #[test]
    fn one_invitation_serves_every_device_and_a_device_not_in_it_is_told_so() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice = TestEngine::new(Keys::generate());
        let bob_keys = Keys::generate();
        let bob_pc = TestEngine::new(bob_keys.clone());
        let bob_phone = TestEngine::new(bob_keys.clone());
        bob_pc.set_device_id(&device_id(3)).unwrap();
        bob_phone.set_device_id(&device_id(4)).unwrap();
        let room = alice
            .create_group_with_members(
                vec![
                    bob_pc.create_key_package(relays.clone()).unwrap(),
                    bob_phone.create_key_package(relays.clone()).unwrap(),
                ],
                relays,
                "dm",
            )
            .unwrap();
        let room: serde_json::Value = serde_json::from_str(&room).unwrap();
        let welcomes: Vec<UnsignedEvent> = room["welcomeRumors"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| serde_json::from_str(w.as_str().unwrap()).unwrap())
            .collect();
        // One MLS Welcome holds the secrets of every new member, so the app sends one invitation
        // per person: a second one would make a device join the same room twice.
        assert_eq!(welcomes[0].content, welcomes[1].content);
        let first = serde_json::to_string(&welcomes[0]).unwrap();
        bob_pc.join_group(&first, "").unwrap();
        bob_phone.join_group(&first, "").unwrap();

        // The builder receives the invitation it sent to its own account's other devices.
        let wrapper = EventId::all_zeros();
        let once = alice
            .mdk
            .process_welcome(&wrapper, &welcomes[0])
            .unwrap_err()
            .to_string();
        let replayed = alice
            .mdk
            .process_welcome(&wrapper, &welcomes[0])
            .unwrap_err()
            .to_string();
        // The app matches this text to skip it quietly rather than report a failed join.
        assert!(once.contains("No matching key package"), "{once}");
        assert!(replayed.contains("No matching key package"), "{replayed}");
    }

    #[test]
    fn a_room_built_with_every_device_lets_each_device_read_every_other() {
        let relays = vec!["ws://localhost:8080".to_owned()];
        let alice_keys = Keys::generate();
        let bob_keys = Keys::generate();
        let device = |keys: &Keys, n: u8| {
            let engine = TestEngine::new(keys.clone());
            engine.set_device_id(&device_id(n)).unwrap();
            engine
        };
        let alice_pc = device(&alice_keys, 1);
        let alice_phone = device(&alice_keys, 2);
        let bob_pc = device(&bob_keys, 3);
        let bob_phone = device(&bob_keys, 4);

        let room = alice_pc
            .create_group_with_members(
                vec![
                    bob_pc.create_key_package(relays.clone()).unwrap(),
                    bob_phone.create_key_package(relays.clone()).unwrap(),
                    alice_phone.create_key_package(relays.clone()).unwrap(),
                ],
                relays,
                "dm",
            )
            .unwrap();
        let room: serde_json::Value = serde_json::from_str(&room).unwrap();
        let room_id = room["mlsGroupId"].as_str().unwrap().to_owned();
        let welcomes = room["welcomeRumors"].as_array().unwrap();
        assert_eq!(welcomes.len(), 3, "one invitation per mailbox key");
        // Invitation i belongs to key i: each device joins from its own.
        bob_pc
            .join_group(welcomes[0].as_str().unwrap(), "")
            .unwrap();
        bob_phone
            .join_group(welcomes[1].as_str().unwrap(), "")
            .unwrap();
        alice_phone
            .join_group(welcomes[2].as_str().unwrap(), "")
            .unwrap();

        let devices = [&alice_pc, &alice_phone, &bob_pc, &bob_phone];
        for (i, sender) in devices.iter().enumerate() {
            let text = format!("from device {i}");
            let event = sender.create_message(&room_id, &text, "[]", None).unwrap();
            for (j, reader) in devices.iter().enumerate() {
                if i != j {
                    assert_eq!(content_of(&reader.process_message(&event).unwrap()), text);
                }
            }
        }
        let members = alice_pc
            .mdk
            .get_members(&group_id_from_hex(&room_id).unwrap())
            .unwrap();
        assert_eq!(members.len(), 2, "four devices, still two people");
        // The app's "is this our 1:1 room" checks read getGroups; every device must see both.
        let mut both = vec![
            alice_keys.public_key().to_hex(),
            bob_keys.public_key().to_hex(),
        ];
        both.sort();
        for device in devices {
            let groups: serde_json::Value =
                serde_json::from_str(&device.get_groups().unwrap()).unwrap();
            let room = groups
                .as_array()
                .unwrap()
                .iter()
                .find(|g| g["mlsGroupId"] == room_id)
                .unwrap();
            let mut listed: Vec<String> = room["memberPubkeys"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p.as_str().unwrap().to_owned())
                .collect();
            listed.sort();
            assert_eq!(listed, both);
        }
    }
}
