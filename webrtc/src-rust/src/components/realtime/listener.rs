//! Hears the database announce a change to a booking or a bell item and passes it to every open
//! page. If it stops, pages stop updating by themselves until it reconnects, then they all reload.
//! This runs when the server starts and lasts while it is up; users would report screens that
//! need a reload.

use std::time::Duration;

use sqlx::postgres::PgListener;
use sqlx::PgPool;

use super::{parse_notification, EventHub, HubMessage, APP_EVENTS_CHANNEL};

const MAX_BACKOFF: Duration = Duration::from_secs(30);

/// The first connection is made before returning so a database that refuses LISTEN fails
/// startup loudly; after that, losses are retried forever because a handler-time problem must
/// never take the process down.
pub async fn start_listener(pool: &PgPool, hub: EventHub) -> Result<(), sqlx::Error> {
    let listener = connect(pool).await?;
    let pool = pool.clone();
    tokio::spawn(run(pool, hub, listener));
    Ok(())
}

async fn connect(pool: &PgPool) -> Result<PgListener, sqlx::Error> {
    let mut listener = PgListener::connect_with(pool).await?;
    listener.listen(APP_EVENTS_CHANNEL).await?;
    Ok(listener)
}

async fn run(pool: PgPool, hub: EventHub, mut listener: PgListener) {
    loop {
        match listener.try_recv().await {
            Ok(Some(notification)) => match parse_notification(notification.payload()) {
                Some(event) => hub.publish(HubMessage::Event(event)),
                None => tracing::warn!(
                    payload = notification.payload(),
                    "ignoring unreadable app_events payload"
                ),
            },
            // `try_recv` returns None when the connection dropped. sqlx would silently reconnect
            // on the next call, but anything sent in between is gone, so pages must be told.
            Ok(None) => {
                tracing::warn!("app_events listener lost its connection; pages will resync");
                hub.publish(HubMessage::ResyncAll);
            }
            Err(e) => {
                tracing::warn!(error = %e, "app_events listener failed; reconnecting");
                listener = reconnect(&pool).await;
                hub.publish(HubMessage::ResyncAll);
            }
        }
    }
}

async fn reconnect(pool: &PgPool) -> PgListener {
    let mut delay = Duration::from_secs(1);
    loop {
        tokio::time::sleep(delay).await;
        match connect(pool).await {
            Ok(listener) => return listener,
            Err(e) => {
                tracing::warn!(error = %e, retry_in_s = delay.as_secs(), "app_events reconnect failed");
                delay = (delay * 2).min(MAX_BACKOFF);
            }
        }
    }
}
