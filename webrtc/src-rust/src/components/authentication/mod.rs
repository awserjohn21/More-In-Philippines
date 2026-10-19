//! Authentication: signup, JWT (create/verify/refresh), challenge, Nostr signature verification, lawyer/client login, ID verification.

pub mod blossom_auth;
pub mod calendar_task_guard;
pub mod chat_auth;
pub mod client_auth;
pub mod global_auth;
pub mod lawyer_auth;
#[cfg(test)]
mod native_session_tests;
pub mod paralegal_auth;
pub mod room_auth;
pub mod super_admin_auth;
pub mod tab_guard;
pub mod unified_auth;
