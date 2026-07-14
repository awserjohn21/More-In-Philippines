//! Snapshot export/import for `MdkMemoryStorage` (AD-65 M2 phase 2).
//!
//! Wraps the vendored, unmodified `create_snapshot()`/`restore_snapshot()` in
//! serde so a whole engine's state can cross the wasm boundary as bytes and
//! survive a page reload. `MemoryStorageSnapshot` itself can't derive
//! `Serialize`/`Deserialize` directly: one of its fields is keyed by
//! `mdk_storage_traits::mls_codec::GroupDataType`, an external enum that
//! doesn't implement serde. So this module mirrors that one field's key type
//! locally (`SerializableGroupDataType`) and converts through a DTO
//! (`SerializableSnapshot`) that otherwise matches `MemoryStorageSnapshot`
//! field-for-field — every other field type already derives serde (verified
//! against `mdk-storage-traits`' `Group`/`Welcome`/`Message`/etc. types).
//!
//! This file is new (not vendored) and never touches the ~90 security-critical
//! storage trait method bodies — it only reads/writes the snapshot DTO that
//! `create_snapshot`/`restore_snapshot` already produce/consume unchanged.

use std::collections::BTreeSet;

use mdk_storage_traits::GroupId;
use mdk_storage_traits::groups::types::{Group, GroupExporterSecret, GroupRelay};
use mdk_storage_traits::mls_codec::GroupDataType;
use mdk_storage_traits::messages::types::{Message, ProcessedMessage};
use mdk_storage_traits::welcomes::types::{ProcessedWelcome, Welcome};
use nostr::EventId;
use serde::{Deserialize, Serialize};

use super::MdkMemoryStorage;
use super::snapshot::MemoryStorageSnapshot;

/// Serde-able mirror of `GroupDataType`. Kept in exact sync with upstream by
/// the exhaustive match in the `From` impls below — if upstream adds a
/// variant, those matches stop compiling instead of silently losing data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
enum SerializableGroupDataType {
    JoinGroupConfig,
    Tree,
    InterimTranscriptHash,
    Context,
    ConfirmationTag,
    GroupState,
    MessageSecrets,
    ResumptionPskStore,
    OwnLeafIndex,
    GroupEpochSecrets,
}

impl From<GroupDataType> for SerializableGroupDataType {
    fn from(v: GroupDataType) -> Self {
        match v {
            GroupDataType::JoinGroupConfig => Self::JoinGroupConfig,
            GroupDataType::Tree => Self::Tree,
            GroupDataType::InterimTranscriptHash => Self::InterimTranscriptHash,
            GroupDataType::Context => Self::Context,
            GroupDataType::ConfirmationTag => Self::ConfirmationTag,
            GroupDataType::GroupState => Self::GroupState,
            GroupDataType::MessageSecrets => Self::MessageSecrets,
            GroupDataType::ResumptionPskStore => Self::ResumptionPskStore,
            GroupDataType::OwnLeafIndex => Self::OwnLeafIndex,
            GroupDataType::GroupEpochSecrets => Self::GroupEpochSecrets,
        }
    }
}

impl From<SerializableGroupDataType> for GroupDataType {
    fn from(v: SerializableGroupDataType) -> Self {
        match v {
            SerializableGroupDataType::JoinGroupConfig => Self::JoinGroupConfig,
            SerializableGroupDataType::Tree => Self::Tree,
            SerializableGroupDataType::InterimTranscriptHash => Self::InterimTranscriptHash,
            SerializableGroupDataType::Context => Self::Context,
            SerializableGroupDataType::ConfirmationTag => Self::ConfirmationTag,
            SerializableGroupDataType::GroupState => Self::GroupState,
            SerializableGroupDataType::MessageSecrets => Self::MessageSecrets,
            SerializableGroupDataType::ResumptionPskStore => Self::ResumptionPskStore,
            SerializableGroupDataType::OwnLeafIndex => Self::OwnLeafIndex,
            SerializableGroupDataType::GroupEpochSecrets => Self::GroupEpochSecrets,
        }
    }
}

/// Serializable DTO mirroring `MemoryStorageSnapshot` field-for-field.
///
/// Every field is a `Vec` of pairs, not a `HashMap`: `serde_json` requires map
/// keys to serialize as strings, and these keys are tuples/byte arrays/
/// domain types, not strings. A `Vec<(K, V)>` serializes as a plain JSON
/// array regardless of key shape, then converts back to a `HashMap` on import.
#[derive(Serialize, Deserialize)]
struct SerializableSnapshot {
    mls_group_data: Vec<((Vec<u8>, SerializableGroupDataType), Vec<u8>)>,
    mls_own_leaf_nodes: Vec<(Vec<u8>, Vec<Vec<u8>>)>,
    mls_proposals: Vec<((Vec<u8>, Vec<u8>), Vec<u8>)>,
    mls_key_packages: Vec<(Vec<u8>, Vec<u8>)>,
    mls_psks: Vec<(Vec<u8>, Vec<u8>)>,
    mls_signature_keys: Vec<(Vec<u8>, Vec<u8>)>,
    mls_encryption_keys: Vec<(Vec<u8>, Vec<u8>)>,
    mls_epoch_key_pairs: Vec<((Vec<u8>, Vec<u8>, u32), Vec<u8>)>,
    groups: Vec<(GroupId, Group)>,
    groups_by_nostr_id: Vec<([u8; 32], Group)>,
    group_relays: Vec<(GroupId, BTreeSet<GroupRelay>)>,
    group_exporter_secrets: Vec<((GroupId, u64), GroupExporterSecret)>,
    group_legacy_exporter_secrets: Vec<((GroupId, u64), GroupExporterSecret)>,
    group_mip04_exporter_secrets: Vec<((GroupId, u64), GroupExporterSecret)>,
    welcomes: Vec<(EventId, Welcome)>,
    processed_welcomes: Vec<(EventId, ProcessedWelcome)>,
    messages: Vec<(EventId, Message)>,
    messages_by_group: Vec<(GroupId, Vec<(EventId, Message)>)>,
    processed_messages: Vec<(EventId, ProcessedMessage)>,
}

impl From<MemoryStorageSnapshot> for SerializableSnapshot {
    fn from(s: MemoryStorageSnapshot) -> Self {
        Self {
            mls_group_data: s
                .mls_group_data
                .into_iter()
                .map(|((id, ty), v)| ((id, ty.into()), v))
                .collect(),
            mls_own_leaf_nodes: s.mls_own_leaf_nodes.into_iter().collect(),
            mls_proposals: s.mls_proposals.into_iter().collect(),
            mls_key_packages: s.mls_key_packages.into_iter().collect(),
            mls_psks: s.mls_psks.into_iter().collect(),
            mls_signature_keys: s.mls_signature_keys.into_iter().collect(),
            mls_encryption_keys: s.mls_encryption_keys.into_iter().collect(),
            mls_epoch_key_pairs: s.mls_epoch_key_pairs.into_iter().collect(),
            groups: s.groups.into_iter().collect(),
            groups_by_nostr_id: s.groups_by_nostr_id.into_iter().collect(),
            group_relays: s.group_relays.into_iter().collect(),
            group_exporter_secrets: s.group_exporter_secrets.into_iter().collect(),
            group_legacy_exporter_secrets: s.group_legacy_exporter_secrets.into_iter().collect(),
            group_mip04_exporter_secrets: s.group_mip04_exporter_secrets.into_iter().collect(),
            welcomes: s.welcomes.into_iter().collect(),
            processed_welcomes: s.processed_welcomes.into_iter().collect(),
            messages: s.messages.into_iter().collect(),
            messages_by_group: s
                .messages_by_group
                .into_iter()
                .map(|(id, msgs)| (id, msgs.into_iter().collect()))
                .collect(),
            processed_messages: s.processed_messages.into_iter().collect(),
        }
    }
}

impl From<SerializableSnapshot> for MemoryStorageSnapshot {
    fn from(s: SerializableSnapshot) -> Self {
        Self {
            mls_group_data: s
                .mls_group_data
                .into_iter()
                .map(|((id, ty), v)| ((id, ty.into()), v))
                .collect(),
            mls_own_leaf_nodes: s.mls_own_leaf_nodes.into_iter().collect(),
            mls_proposals: s.mls_proposals.into_iter().collect(),
            mls_key_packages: s.mls_key_packages.into_iter().collect(),
            mls_psks: s.mls_psks.into_iter().collect(),
            mls_signature_keys: s.mls_signature_keys.into_iter().collect(),
            mls_encryption_keys: s.mls_encryption_keys.into_iter().collect(),
            mls_epoch_key_pairs: s.mls_epoch_key_pairs.into_iter().collect(),
            groups: s.groups.into_iter().collect(),
            groups_by_nostr_id: s.groups_by_nostr_id.into_iter().collect(),
            group_relays: s.group_relays.into_iter().collect(),
            group_exporter_secrets: s.group_exporter_secrets.into_iter().collect(),
            group_legacy_exporter_secrets: s.group_legacy_exporter_secrets.into_iter().collect(),
            group_mip04_exporter_secrets: s.group_mip04_exporter_secrets.into_iter().collect(),
            welcomes: s.welcomes.into_iter().collect(),
            processed_welcomes: s.processed_welcomes.into_iter().collect(),
            messages: s.messages.into_iter().collect(),
            messages_by_group: s
                .messages_by_group
                .into_iter()
                .map(|(id, msgs)| (id, msgs.into_iter().collect()))
                .collect(),
            processed_messages: s.processed_messages.into_iter().collect(),
        }
    }
}

/// Export a storage's full state as JSON bytes (a "snapshot" surviving a
/// reload, unlike the in-memory-only `MdkMemoryStorage` itself).
pub(crate) fn export_snapshot_bytes(
    storage: &MdkMemoryStorage,
) -> Result<Vec<u8>, serde_json::Error> {
    let dto: SerializableSnapshot = storage.create_snapshot().into();
    serde_json::to_vec(&dto)
}

/// Restore a storage's full state from bytes produced by `export_snapshot_bytes`.
pub(crate) fn import_snapshot_bytes(
    storage: &MdkMemoryStorage,
    bytes: &[u8],
) -> Result<(), serde_json::Error> {
    let dto: SerializableSnapshot = serde_json::from_slice(bytes)?;
    storage.restore_snapshot(dto.into());
    Ok(())
}

#[cfg(test)]
mod tests {
    use mdk_core::prelude::*;
    use nostr::event::builder::EventBuilder;
    use nostr::{Keys, Kind, RelayUrl};

    use super::*;

    /// The scenario that actually matters: export Alice's storage mid-
    /// conversation (simulating a reload), rebuild a fresh `MDK` from only the
    /// exported bytes, and confirm it can still decrypt a NEW message sent by
    /// Bob — who was never reloaded — after the "reload". Also checks the
    /// already-known groups/messages survive intact.
    #[test]
    fn snapshot_round_trip_survives_reload_and_decrypts_new_message() {
        let relays = vec![RelayUrl::parse("ws://localhost:8080").unwrap()];
        let alice_keys = Keys::generate();
        let bob_keys = Keys::generate();

        let alice_storage = MdkMemoryStorage::default();
        let alice_mdk = MDK::new(alice_storage.clone());
        let bob_mdk = MDK::new(MdkMemoryStorage::default());

        // Bob publishes a key package; Alice creates the group with it and
        // sends a first message before any snapshotting happens.
        let bob_kp_data = bob_mdk
            .create_key_package_for_event(&bob_keys.public_key(), relays.clone())
            .unwrap();
        let bob_kp_event = EventBuilder::new(Kind::Custom(30443), bob_kp_data.content)
            .tags(bob_kp_data.tags_30443)
            .build(bob_keys.public_key())
            .sign_with_keys(&bob_keys)
            .unwrap();

        let config = NostrGroupConfigData::new(
            "Direct message".to_owned(),
            String::new(),
            None,
            None,
            None,
            relays,
            vec![alice_keys.public_key(), bob_keys.public_key()],
        );
        let create_result = alice_mdk
            .create_group(&alice_keys.public_key(), vec![bob_kp_event], config)
            .unwrap();
        let group_id = create_result.group.mls_group_id.clone();
        let welcome_rumor = create_result.welcome_rumors[0].clone();

        bob_mdk
            .process_welcome(&EventId::all_zeros(), &welcome_rumor)
            .unwrap();
        let pending = bob_mdk.get_pending_welcomes(None).unwrap();
        bob_mdk.accept_welcome(pending.first().unwrap()).unwrap();

        let first_rumor =
            EventBuilder::new(Kind::Custom(9), "before reload").build(alice_keys.public_key());
        let first_message = alice_mdk.create_message(&group_id, first_rumor, None).unwrap();
        bob_mdk.process_message(&first_message).unwrap();

        // --- "reload": export Alice's storage, then build a brand-new
        // storage + MDK from only the exported bytes (Alice's old engine is
        // dropped entirely, mirroring what a page reload does today).
        let exported = export_snapshot_bytes(&alice_storage).unwrap();
        let restored_storage = MdkMemoryStorage::default();
        import_snapshot_bytes(&restored_storage, &exported).unwrap();
        let reloaded_alice_mdk = MDK::new(restored_storage);

        // (a) Known state survived the reload.
        let groups = reloaded_alice_mdk.get_groups().unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].mls_group_id, group_id);
        let messages = reloaded_alice_mdk.get_messages(&group_id, None).unwrap();
        assert_eq!(messages.len(), 1);

        // (b) The real-world case: Bob (never reloaded) sends a NEW message
        // after Alice's reload, and reloaded Alice can still decrypt it —
        // proving the restored key material is actually usable, not just
        // metadata.
        let second_rumor =
            EventBuilder::new(Kind::Custom(9), "after reload").build(bob_keys.public_key());
        let second_message = bob_mdk.create_message(&group_id, second_rumor, None).unwrap();
        let processed = reloaded_alice_mdk.process_message(&second_message).unwrap();
        match processed {
            MessageProcessingResult::ApplicationMessage(m) => {
                assert_eq!(m.content, "after reload");
                assert_eq!(m.pubkey, bob_keys.public_key());
            }
            other => panic!("expected an application message, got {other:?}"),
        }
    }
}
