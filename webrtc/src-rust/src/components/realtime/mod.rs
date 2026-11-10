//! Tells an open page the moment one of its bookings or bell items changes, so it updates without
//! a reload. It fails as screens that only show a new booking, reschedule, cancellation or alert
//! after the user reloads. This runs when the user has the app open while signed in; they would
//! report "the other side changed it but my page still shows the old status".

pub mod listener;
pub mod stream;

use actix_web::web::Bytes;
use serde::Deserialize;
use serde_json::{Map, Value};
use tokio::sync::broadcast;

/// Must match the channel the migration's `notify_app_event` sends on.
pub const APP_EVENTS_CHANNEL: &str = "app_events";

/// One change announced by a database trigger: what kind of data changed, whose, and any detail
/// a page needs to decide whether it cares (e.g. `booking_id`).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct AppEvent {
    #[serde(rename = "type")]
    pub kind: String,
    pub user_ids: Vec<i64>,
    #[serde(flatten)]
    pub data: Map<String, Value>,
}

#[derive(Clone, Debug)]
pub enum HubMessage {
    Event(AppEvent),
    /// Events may have been lost (listener reconnected), so every page should refetch.
    ResyncAll,
}

pub fn parse_notification(payload: &str) -> Option<AppEvent> {
    serde_json::from_str(payload).ok()
}

/// `user_ids` decides who receives the frame and is deliberately not part of it: a page has no
/// business learning which other accounts a booking involves.
pub fn sse_frame(event: &AppEvent) -> Bytes {
    // A line break in the name would end the field early and let the rest pose as another field.
    let name: String = event
        .kind
        .chars()
        .filter(|c| *c != '\n' && *c != '\r')
        .collect();
    let data = serde_json::to_string(&event.data).unwrap_or_else(|_| "{}".to_string());
    Bytes::from(format!("event: {name}\ndata: {data}\n\n"))
}

pub fn resync_frame() -> Bytes {
    Bytes::from_static(b"event: resync\ndata: {}\n\n")
}

/// Fan-out from the single database listener to every open stream. Each stream filters by its
/// own user, which costs one check per open stream per event; fine at our scale, and simpler
/// than a per-user registry that must be cleaned up when tabs close.
#[derive(Clone)]
pub struct EventHub {
    tx: broadcast::Sender<HubMessage>,
}

impl EventHub {
    pub fn new(capacity: usize) -> Self {
        let (tx, _) = broadcast::channel(capacity);
        Self { tx }
    }

    pub fn publish(&self, message: HubMessage) {
        // An error only means no stream is open right now, which is not a failure.
        let _ = self.tx.send(message);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<HubMessage> {
        self.tx.subscribe()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_notification_reads_type_users_and_data() {
        let event =
            parse_notification(r#"{"type":"booking.updated","user_ids":[24,81],"booking_id":123}"#)
                .expect("valid payload");
        assert_eq!(event.kind, "booking.updated");
        assert_eq!(event.user_ids, vec![24, 81]);
        assert_eq!(event.data.get("booking_id"), Some(&Value::from(123)));
        assert!(!event.data.contains_key("user_ids"));
    }

    #[test]
    fn parse_notification_rejects_garbage() {
        assert_eq!(parse_notification("x"), None);
        assert_eq!(parse_notification("{}"), None);
        assert_eq!(parse_notification(r#"{"type":"booking.updated"}"#), None);
        assert_eq!(parse_notification(r#"{"user_ids":[1]}"#), None);
    }

    #[test]
    fn sse_frame_names_event_and_omits_user_ids() {
        let event =
            parse_notification(r#"{"type":"booking.updated","user_ids":[24,81],"booking_id":123}"#)
                .unwrap();
        assert_eq!(
            sse_frame(&event),
            Bytes::from_static(b"event: booking.updated\ndata: {\"booking_id\":123}\n\n")
        );
    }

    #[test]
    fn sse_frame_strips_line_breaks_from_the_event_name() {
        let event = parse_notification(r#"{"type":"a\nb","user_ids":[1]}"#).unwrap();
        assert_eq!(
            sse_frame(&event),
            Bytes::from_static(b"event: ab\ndata: {}\n\n")
        );
    }

    #[test]
    fn resync_frame_is_a_named_empty_event() {
        assert_eq!(
            resync_frame(),
            Bytes::from_static(b"event: resync\ndata: {}\n\n")
        );
    }
}
