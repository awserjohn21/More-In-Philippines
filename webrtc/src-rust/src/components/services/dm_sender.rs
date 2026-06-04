use nostr_sdk::prelude::*;

const RELAYS: &[&str] = &[
    "wss://relay.damus.io",
    "wss://nos.lol",
    "wss://relay.nostr.band",
];

/// Spawns a background task that sends a NIP04 DM to the lawyer's NPub.
/// Best-effort: errors are logged, the approval result is unaffected.
pub fn spawn_approval_dm(recipient_npub: String, message: String) {
    tokio::spawn(async move {
        if let Err(e) = send_dm(&recipient_npub, &message).await {
            eprintln!("DM send failed for {}: {:?}", recipient_npub, e);
        }
    });
}

async fn send_dm(
    recipient_npub: &str,
    message: &str,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let secret_hex = std::env::var("AUTODRAFTER_SECRET")?;
    let secret_key = SecretKey::from_hex(&secret_hex)?;
    let keys = Keys::new(secret_key);

    let recipient_pk = PublicKey::from_bech32(recipient_npub)?;

    let client = Client::new(keys);
    for relay in RELAYS {
        client.add_relay(*relay).await?;
    }
    client.connect().await;

    client
        .send_private_msg(recipient_pk, message, Vec::<Tag>::new())
        .await?;

    client.disconnect().await;
    Ok(())
}
