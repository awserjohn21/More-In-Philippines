use serde::{Deserialize, Serialize};
use chrono::{NaiveDate};
use crate::components::structs::auth::LawyerInfo;

/// Information about a chat or conference room.
#[derive(Serialize, Deserialize)]
pub struct RoomInfo {
    /// Unique identifier for the room.
    pub room_id: i32,
    /// Human-readable name of the room.
    pub room_name: String,
    /// Number of users currently in the room.
    pub user_count: i32,
    /// Whether the room is currently active.
    pub active: bool    
}

/// Generic data record information (e.g., tickets, cases).
#[derive(Serialize, Deserialize)]
pub struct DataInfo {
    /// Unique identifier for the data record.
    pub id: i32,
    /// Associated ticket number, if any.
    pub ticket_number: Option<i32>,
    /// Name or title of the record.
    pub name: Option<String>,
    /// Detailed description of the record.
    pub description: Option<String>,
    /// Path or link to associated documentation.
    pub docs: Option<String>,
    /// Path or link to an associated image.
    pub image: Option<String>,
    /// ID of the lawyer assigned to this record.
    pub lawyer_id: Option<i32>,
    /// Date when the record was created.
    pub created_at: Option<NaiveDate>
}

/// Representation of a basic calendar slot.
#[derive(Debug, Serialize, Deserialize)]
pub struct CalendarSlot {
    /// Unique identifier for the slot.
    pub id: i32,
    /// ID of the lawyer who owns the slot.
    pub lawyer_id: i32,
    /// ID of the client who booked the slot, if booked.
    pub client_id: Option<i32>,
    /// Start time of the slot.
    pub start_time: chrono::NaiveDateTime,
    /// Status of the slot (e.g., "available", "booked").
    pub status: String,
}

/// Detailed time slot information for lawyer availability.
#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerTimeSlot {
    /// Unique identifier for the time slot.
    pub id: i64,
    /// ID of the lawyer.
    pub lawyer_id: i64,
    /// ID of the client, if any.
    pub client_id: Option<i64>,
    /// Start time of the availability/booking.
    pub start_time: chrono::NaiveDateTime,
    /// End time of the availability/booking.
    pub end_time: chrono::NaiveDateTime,
    /// Current status (e.g., "unavailable", "booked").
    pub status: String,
    /// Optional reason for unavailability.
    pub reason: Option<String>,
    /// Linked split-payment session ID, if this was a Lightning booking.
    pub payment_session_id: Option<i32>,
    /// Whether the attorney has confirmed the booking (None when no payment session).
    pub attorney_confirmed: Option<bool>,
}

/// Wrapper for a lawyer's Nostr public key.
#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerNpub {
    /// The npub string.
    pub npub: String,
}

/// A lawyer's availability profile including their npub and slots.
#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerTimeSlotWithNpub {
    /// The lawyer's npub info.
    pub npub: LawyerNpub,
    /// List of time slots for this lawyer.
    pub slots: Vec<LawyerTimeSlot>,
}

/// Data for creating a new unavailability period.
#[derive(Debug, Serialize, Deserialize)]
pub struct NewUnavailableSlot {
    /// Start of the period.
    pub start_time: chrono::NaiveDateTime,
    /// End of the period.
    pub end_time: chrono::NaiveDateTime,
    /// Reason for being unavailable.
    pub reason: Option<String>,
    /// Status description.
    pub status: String
}

/// Data for booking a new time slot with a lawyer.
#[derive(Debug, Serialize, Deserialize)]
pub struct NewBookedSlot {
    /// Start time of the booking.
    pub start_time: chrono::NaiveDateTime,
    /// End time of the booking.
    pub end_time: chrono::NaiveDateTime,
    /// ID of the lawyer being booked.
    pub lawyer_id: i32,
    /// Optional split-payment session linking this booking to its Lightning payment.
    /// `None` for pro-bono / on-chain / legacy bookings.
    #[serde(default)]
    pub payment_session_id: Option<i32>,
}

/// A booking as seen by the lawyer, enriched with payment + confirmation status
/// from the linked `split_payment_sessions` row.
#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerBookingWithPayment {
    pub id: i64,
    pub client_id: Option<i64>,
    pub client_npub: Option<String>,
    pub start_time: chrono::NaiveDateTime,
    pub end_time: chrono::NaiveDateTime,
    pub status: String,
    pub payment_session_id: Option<i32>,
    /// Payment status (from split_payment_sessions); all None when no payment session.
    pub platform_paid: Option<bool>,
    pub attorney_paid: Option<bool>,
    pub attorney_verify: Option<bool>,
    pub attorney_confirmed: Option<bool>,
    pub attorney_declined: Option<bool>,
}

/// Body for confirming or declining a paid booking (by its payment session).
#[derive(Debug, Serialize, Deserialize)]
pub struct BookingConfirmRequest {
    pub payment_session_id: i32,
}

/// Information about a request for lawyer approval.
#[derive(Debug, Serialize, Deserialize)]
pub struct RequestApproval {
    /// Unique identifier for the approval request.
    pub id: i64,
    /// ID of the lawyer seeking approval.
    pub lawyer_id: i64,
    /// Path to the first supporting document.
    pub document1: Option<String>,
    /// Path to the second supporting document.
    pub document2: Option<String>,
    /// Current status of the request (e.g., "pending", "approved").
    pub status: String,
    /// Date when the request was created.
    pub created_at: Option<NaiveDate>,
    /// Date when the request status was last updated.
    pub updated_at:Option<NaiveDate>
}

/// Payload for storing pro bono documentation.
#[derive(Debug, Serialize, Deserialize)]
pub struct ProBonoDocs {
    /// ID of the lawyer submitting docs.
    pub lawyer_id: i64,
    /// Key or path to the first document.
    pub document1: Option<String>,
    /// Key or path to the second document.
    pub document2: Option<String>,
}
