use serde::{Deserialize, Serialize};
use chrono::{NaiveDate, DateTime, Utc};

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
    pub start_time: DateTime<Utc>,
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
    pub start_time: DateTime<Utc>,
    /// End time of the availability/booking.
    pub end_time: DateTime<Utc>,
    /// Current status (e.g., "unavailable", "booked").
    pub status: String,
    /// Optional reason for unavailability.
    pub reason: Option<String>,
    /// Whether the lawyer has confirmed this booking (if status='booked').
    pub attorney_confirmed: bool,
    /// Event type for calendar_events rows: 'unavailable' or 'note'. None for lawyer_time_slots rows.
    pub event_type: Option<String>,
    pub payment_tier: Option<String>,
    pub lightning_payment_hash: Option<String>,
    /// S3 key for a client-submitted payment-proof screenshot (lud16_manual_confirm
    /// fallback for wallets that never expose a preimage, e.g. Wallet of Satoshi).
    pub payment_proof_key: Option<String>,
}

/// A booked/unavailable time slot enriched with the client's npub, so the
/// lawyer-facing UI can resolve a display name via the same Nostr
/// kind-0-metadata lookup used everywhere else (clients have no separate
/// name column — npub is the only identity the backend holds for them).
#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerTimeSlotWithClientNpub {
    /// Unique identifier for the time slot.
    pub id: i64,
    /// ID of the lawyer.
    pub lawyer_id: i64,
    /// ID of the client, if any.
    pub client_id: Option<i64>,
    /// The client's Nostr public key, if the slot has a client and that user still exists.
    pub client_npub: Option<String>,
    /// Start time of the availability/booking.
    pub start_time: DateTime<Utc>,
    /// End time of the availability/booking.
    pub end_time: DateTime<Utc>,
    /// Current status (e.g., "unavailable", "booked").
    pub status: String,
    /// Optional reason for unavailability.
    pub reason: Option<String>,
    /// Whether the lawyer has confirmed this booking (if status='booked').
    pub attorney_confirmed: bool,
    pub payment_tier: Option<String>,
    pub lightning_payment_hash: Option<String>,
    /// S3 key for a client-submitted payment-proof screenshot (lud16_manual_confirm
    /// fallback for wallets that never expose a preimage, e.g. Wallet of Satoshi).
    pub payment_proof_key: Option<String>,
}

/// A client's own booking, enriched with the lawyer's npub so the client view can
/// resolve the lawyer's display name from Nostr without a second round trip.
///
/// Distinct from `LawyerTimeSlotWithClientNpub`, which is the mirror image used by
/// the lawyer's dashboard (that one carries the *client's* npub).
#[derive(Debug, Serialize, Deserialize)]
pub struct ClientBookingWithLawyerNpub {
    /// Unique identifier for the time slot.
    pub id: i64,
    /// ID of the lawyer this booking is with.
    pub lawyer_id: i64,
    /// The lawyer's Nostr public key, if that user still exists.
    pub lawyer_npub: Option<String>,
    /// Start time of the booking.
    pub start_time: DateTime<Utc>,
    /// End time of the booking.
    pub end_time: DateTime<Utc>,
    /// Current status (always 'booked' for this query, kept for symmetry).
    pub status: String,
    /// Optional reason/subject captured at booking time.
    pub reason: Option<String>,
    /// Whether the lawyer has confirmed this booking. False for the
    /// lud16_manual_confirm tier until the lawyer reviews the payment proof.
    pub attorney_confirmed: bool,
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

/// Data for creating a new unavailability period or personal note.
#[derive(Debug, Serialize, Deserialize)]
pub struct NewUnavailableSlot {
    /// Start of the period.
    pub start_time: DateTime<Utc>,
    /// End of the period.
    pub end_time: DateTime<Utc>,
    /// Reason for being unavailable.
    pub reason: Option<String>,
    /// Status description.
    pub status: String,
    /// Event type: 'unavailable' (blocks booking) or 'note' (personal reminder).
    pub event_type: Option<String>
}

/// Data for rescheduling an unavailability period.
#[derive(Debug, Serialize, Deserialize)]
pub struct RescheduleSlotRequest {
    /// New start time.
    pub start_time: DateTime<Utc>,
    /// New end time.
    pub end_time: DateTime<Utc>,
}

/// Data for a lawyer updating their own Lightning payment settings.
#[derive(Debug, Serialize, Deserialize)]
pub struct UpdatePaymentSettingsRequest {
    /// Lightning address / LNURL used as the payout destination (mirrors Nostr lud16).
    pub lightning_contact: Option<String>,
    /// DORMANT: legacy on-chain payout address. On-chain payments now redirect to the
    /// lawyer's own BTCPay store (see the `btcpay_*` fields below), so this is no longer
    /// used for forwarding. Kept for backward compatibility until a cleanup migration.
    pub onchain_address: Option<String>,
    /// Consultation fee in satoshis. When omitted, the existing fee is kept.
    pub consultation_fee_sats: Option<i32>,
    /// Lawyer's own BTCPay Server base URL (e.g. `https://btcpay.example.com`). On-chain
    /// booking invoices are created directly on this instance. Empty string clears it.
    pub btcpay_url: Option<String>,
    /// Store ID on the lawyer's BTCPay instance. Empty string clears it.
    pub btcpay_store_id: Option<String>,
    /// BTCPay Greenfield API key (bearer secret). Write-only: encrypted at rest and never
    /// returned by the API. Omit (or send empty) to leave the stored key unchanged.
    pub btcpay_api_key: Option<String>,
}

/// Data for booking a new time slot with a lawyer.
#[derive(Debug, Serialize, Deserialize)]
pub struct NewBookedSlot {
    /// Start time of the booking.
    pub start_time: DateTime<Utc>,
    /// End time of the booking.
    pub end_time: DateTime<Utc>,
    /// ID of the lawyer being booked.
    pub lawyer_id: i32,
    #[serde(default)]
    pub payment_tier: Option<String>,
    #[serde(default)]
    pub lightning_payment_hash: Option<String>,
    #[serde(default)]
    pub payment_proof_key: Option<String>,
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
