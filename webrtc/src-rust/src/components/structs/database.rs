use serde::{Deserialize, Serialize};
use chrono::{NaiveDate};
use crate::components::structs::auth::LawyerInfo;

#[derive(Serialize, Deserialize)]
pub struct RoomInfo {
    pub room_id: i32,
    pub room_name: String,
    pub user_count: i32,
    pub active: bool    
}

#[derive(Serialize, Deserialize)]
pub struct DataInfo {
    pub id: i32,
    pub ticket_number: Option<i32>,
    pub name: Option<String>,
    pub description: Option<String>,
    pub docs: Option<String>,
    pub image: Option<String>,
    pub lawyer_id: Option<i32>,
    pub created_at: Option<NaiveDate>
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CalendarSlot {
    pub id: i32,
    pub lawyer_id: i32,
    pub client_id: Option<i32>,
    pub start_time: chrono::NaiveDateTime,
    pub status: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerTimeSlot {
    pub id: i64,
    pub lawyer_id: i64,
    pub client_id: Option<i64>,
    pub start_time: chrono::NaiveDateTime,
    pub end_time: chrono::NaiveDateTime,
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerNpub {
    pub npub: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LawyerTimeSlotWithNpub {
    pub npub: LawyerNpub,
    pub slots: Vec<LawyerTimeSlot>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NewUnavailableSlot {
    pub start_time: chrono::NaiveDateTime,
    pub end_time: chrono::NaiveDateTime,
    pub reason: Option<String>,
    pub status: String
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NewBookedSlot {
    pub start_time: chrono::NaiveDateTime,
    pub end_time: chrono::NaiveDateTime,
    pub lawyer_id: i32
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RequestApproval {
    pub id: i64,
    pub lawyer_id: i64,
    pub document1: Option<String>,
    pub document2: Option<String>,
    pub status: String,
    pub created_at: Option<NaiveDate>,
    pub updated_at:Option<NaiveDate>
}

#[derive(Serialize, Deserialize)]
pub struct GetLawyersResult {
    pub lawyers: Vec<LawyerInfo>,
    pub country: String
}