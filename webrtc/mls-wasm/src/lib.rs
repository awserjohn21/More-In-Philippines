use wasm_bindgen::prelude::*;

use mdk_core::key_packages::KeyPackageEventData;
use mdk_core::prelude::*;
use mdk_memory_storage::MdkMemoryStorage;
use nostr::event::builder::EventBuilder;
use nostr::{EventId, Keys, Kind, RelayUrl};

/// Stage-1 pipeline smoke export (AD-65 / M1): proves the wasm-pack -> Vite
/// `?url` load path. Kept as a trivial liveness check.
#[wasm_bindgen]
pub fn ping(x: u32) -> u32 {
    x.wrapping_add(1)
}

/// Runs a full 1:1 MLS round-trip entirely in-process (AD-65 / M1 smoke test):
/// Alice creates a group inviting Bob, sends "Hi Bob!", Bob joins and decrypts.
/// Returns Bob's decrypted message content (expected: "Hi Bob!").
///
/// This mirrors `mdk-core`'s own `examples/mls_memory.rs`, trimmed to the 1:1
/// path, and is the M1 proof that MLS works through `mdk-core` — first natively
/// (`cargo test`), then compiled to wasm and driven from JS via `mlsEngine`.
pub async fn run_round_trip() -> Result<String, Box<dyn std::error::Error>> {
    let relay_url = RelayUrl::parse("ws://localhost:8080")?;

    let alice_keys = Keys::generate();
    let alice_mdk = MDK::new(MdkMemoryStorage::default());
    let bob_keys = Keys::generate();
    let bob_mdk = MDK::new(MdkMemoryStorage::default());

    // Bob publishes a key package (kind 30443) for Alice to find.
    let KeyPackageEventData {
        content: bob_kp_content,
        tags_30443,
        ..
    } = bob_mdk.create_key_package_for_event(&bob_keys.public_key(), [relay_url.clone()])?;
    let bob_kp_event = EventBuilder::new(Kind::Custom(30443), bob_kp_content)
        .tags(tags_30443)
        .build(bob_keys.public_key())
        .sign(&bob_keys)
        .await?;

    // Alice creates the group with Bob in it (no group image → None x3).
    let config = NostrGroupConfigData::new(
        "Bob & Alice".to_owned(),
        "M1 smoke test".to_owned(),
        None,
        None,
        None,
        vec![relay_url.clone()],
        vec![alice_keys.public_key(), bob_keys.public_key()],
    );
    let created = alice_mdk.create_group(&alice_keys.public_key(), vec![bob_kp_event], config)?;
    let alice_group = created.group;
    let welcome_rumor = created
        .welcome_rumors
        .first()
        .ok_or("no welcome rumor")?
        .clone();

    // Alice sends the first message (kind 9 rumor) before Bob has even joined.
    let rumor = EventBuilder::new(Kind::Custom(9), "Hi Bob!").build(alice_keys.public_key());
    let message_event = alice_mdk.create_message(&alice_group.mls_group_id, rumor, None)?;

    // Bob receives the welcome, joins, then decrypts Alice's message.
    bob_mdk.process_welcome(&EventId::all_zeros(), &welcome_rumor)?;
    let welcomes = bob_mdk.get_pending_welcomes(None)?;
    let welcome = welcomes.first().ok_or("no pending welcome")?;
    bob_mdk.accept_welcome(welcome)?;
    let bobs_group = bob_mdk.get_groups()?.first().ok_or("bob has no group")?.clone();

    bob_mdk.process_message(&message_event)?;
    let messages = bob_mdk
        .get_messages(&bobs_group.mls_group_id, None)
        .map_err(|e| e.to_string())?;
    let first = messages.first().ok_or("bob received no message")?;
    Ok(first.content.clone())
}

/// wasm entry point for the M1 smoke test — runs the full 1:1 MLS round-trip in
/// the browser and returns Bob's decrypted message ("Hi Bob!"). Driven from JS
/// via `mlsEngine.selfTest()`.
#[wasm_bindgen]
pub async fn mls_self_test() -> Result<String, JsError> {
    run_round_trip()
        .await
        .map_err(|e| JsError::new(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mls_round_trip_hi_bob() {
        let decrypted = run_round_trip().await.expect("round trip should succeed");
        assert_eq!(decrypted, "Hi Bob!");
    }
}
