//! Database handlers: rooms (join/leave), users, lawyers, calendar slots, bookings, approvals, pro bono docs.

pub mod booking_reschedule;
pub mod database_admin;
pub mod database_query;
pub mod refund_actions;

#[cfg(test)]
mod lawyers_list_tests;
