//! The live connection a signed-in page keeps open to hear about changes to its own bookings and
//! bell. If it fails, the page stops updating by itself and only shows changes after a reload.
//! This runs when the user signs in, and stays open until they close the tab or sign out.

use std::time::Duration;

use actix_web::{web, web::Bytes, HttpResponse};
use futures::Stream;
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::time::{interval_at, Instant, Interval};

use super::{resync_frame, sse_frame, EventHub, HubMessage};
use crate::components::structs::auth::Claims;

/// Under the idle timeouts of the proxies in front of us, so a quiet connection is not cut.
const HEARTBEAT: Duration = Duration::from_secs(25);

struct StreamState {
    rx: broadcast::Receiver<HubMessage>,
    ticker: Interval,
    user_id: i64,
    opened: bool,
}

pub fn event_stream(
    rx: broadcast::Receiver<HubMessage>,
    user_id: i64,
    heartbeat: Duration,
) -> impl Stream<Item = Result<Bytes, actix_web::Error>> {
    let state = StreamState {
        rx,
        // First tick one period out: `interval` alone fires immediately.
        ticker: interval_at(Instant::now() + heartbeat, heartbeat),
        user_id,
        opened: false,
    };
    futures::stream::unfold(state, |mut s| async move {
        // Sent at once so proxies and the browser see the response start, rather than waiting
        // for the first event to commit headers.
        if !s.opened {
            s.opened = true;
            return Some((Ok(Bytes::from_static(b": connected\n\n")), s));
        }
        loop {
            tokio::select! {
                msg = s.rx.recv() => match msg {
                    Ok(HubMessage::Event(e)) if e.user_ids.contains(&s.user_id) => {
                        return Some((Ok(sse_frame(&e)), s));
                    }
                    Ok(HubMessage::Event(_)) => continue,
                    // Lagged means this stream skipped events it may have needed: the page
                    // refetches everything instead of trusting what it has.
                    Ok(HubMessage::ResyncAll) | Err(RecvError::Lagged(_)) => {
                        return Some((Ok(resync_frame()), s));
                    }
                    Err(RecvError::Closed) => return None,
                },
                _ = s.ticker.tick() => {
                    return Some((Ok(Bytes::from_static(b": ping\n\n")), s));
                }
            }
        }
    })
}

/// `GET /api/events`: the caller's own change feed. No role guard, because every event names the
/// accounts it concerns and a stream only ever carries the caller's.
pub async fn app_events(claims: Claims, hub: web::Data<EventHub>) -> HttpResponse {
    HttpResponse::Ok()
        .content_type("text/event-stream")
        .insert_header(("Cache-Control", "no-cache"))
        // Nginx-style proxies buffer responses unless told not to; buffering holds events back.
        .insert_header(("X-Accel-Buffering", "no"))
        .streaming(event_stream(
            hub.subscribe(),
            i64::from(claims.user_id),
            HEARTBEAT,
        ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::components::realtime::parse_notification;
    use futures::StreamExt;
    use std::pin::pin;

    const LONG: Duration = Duration::from_secs(3600);

    fn event(json: &str) -> HubMessage {
        HubMessage::Event(parse_notification(json).unwrap())
    }

    async fn next_frame<S>(stream: &mut S) -> String
    where
        S: Stream<Item = Result<Bytes, actix_web::Error>> + Unpin,
    {
        let bytes = tokio::time::timeout(Duration::from_secs(2), stream.next())
            .await
            .expect("a frame within 2s")
            .expect("stream still open")
            .expect("no error");
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    #[tokio::test]
    async fn stream_opens_with_a_connected_comment() {
        let hub = EventHub::new(8);
        let mut stream = pin!(event_stream(hub.subscribe(), 8, LONG));
        assert_eq!(next_frame(&mut stream).await, ": connected\n\n");
    }

    #[tokio::test]
    async fn stream_delivers_only_events_naming_the_user() {
        let hub = EventHub::new(8);
        let mut stream = pin!(event_stream(hub.subscribe(), 8, LONG));
        assert_eq!(next_frame(&mut stream).await, ": connected\n\n");

        hub.publish(event(
            r#"{"type":"booking.updated","user_ids":[9],"booking_id":1}"#,
        ));
        hub.publish(event(
            r#"{"type":"booking.updated","user_ids":[7,8],"booking_id":2}"#,
        ));

        assert_eq!(
            next_frame(&mut stream).await,
            "event: booking.updated\ndata: {\"booking_id\":2}\n\n"
        );
    }

    #[tokio::test]
    async fn stream_sends_resync_on_resync_all() {
        let hub = EventHub::new(8);
        let mut stream = pin!(event_stream(hub.subscribe(), 8, LONG));
        next_frame(&mut stream).await;

        hub.publish(HubMessage::ResyncAll);
        assert_eq!(next_frame(&mut stream).await, "event: resync\ndata: {}\n\n");
    }

    #[tokio::test]
    async fn stream_sends_resync_when_lagged() {
        let hub = EventHub::new(1);
        let mut stream = pin!(event_stream(hub.subscribe(), 8, LONG));
        next_frame(&mut stream).await;

        // Capacity 1: the first two are overwritten before the stream reads, so it has lagged.
        for id in 1..=3 {
            hub.publish(event(&format!(
                r#"{{"type":"booking.updated","user_ids":[8],"booking_id":{id}}}"#
            )));
        }
        assert_eq!(next_frame(&mut stream).await, "event: resync\ndata: {}\n\n");
        // And it keeps going rather than ending.
        assert_eq!(
            next_frame(&mut stream).await,
            "event: booking.updated\ndata: {\"booking_id\":3}\n\n"
        );
    }

    #[tokio::test]
    async fn stream_sends_heartbeat() {
        let hub = EventHub::new(8);
        let mut stream = pin!(event_stream(hub.subscribe(), 8, Duration::from_millis(10)));
        next_frame(&mut stream).await;
        assert_eq!(next_frame(&mut stream).await, ": ping\n\n");
    }

    #[tokio::test]
    async fn stream_ends_when_the_hub_is_gone() {
        let hub = EventHub::new(8);
        let rx = hub.subscribe();
        drop(hub);
        let mut stream = pin!(event_stream(rx, 8, LONG));
        next_frame(&mut stream).await;
        let end = tokio::time::timeout(Duration::from_secs(2), stream.next())
            .await
            .expect("ends within 2s");
        assert!(end.is_none());
    }
}
