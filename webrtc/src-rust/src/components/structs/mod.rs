//! Shared request/response and DB structs: AI chat, auth (claims, challenges, Nostr events), database (rooms, slots, approvals).

pub mod affidavit;
pub mod aichat;
pub mod auth;
pub mod database;
pub mod aws;
pub mod screening;
pub mod support_ticket;
pub mod user_invites;
pub mod tab_permissions;
pub mod audit_log;
pub mod lawyer_cleanup;