use serde::{Deserialize, Serialize};
use chrono::{DateTime, Utc, NaiveDate};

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
    pub ticket_number: i32,
    pub docs: Option<String>,
    pub image: Option<String>,
    pub created_at: Option<NaiveDate>
}
