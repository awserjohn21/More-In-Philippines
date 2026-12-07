//! What a server answers when asked who it is: its short name, operator key and directory name.
//! Another server compares this with an organization's signed registration, so a wrong answer
//! leaves that organization unproved or unlisted.
//!
//! This runs when the user's organization applies to the directory or is proved by another
//! organization. Users would report "address check failed" or a missing organization header.

pub use moreinlaw_kernel::proof::HostIdentityResponse;
