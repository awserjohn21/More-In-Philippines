use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct RoomInfo {
    pub room_id: i32,
    pub room_name: String,
    pub user_count: i32,
    pub active: bool    
}
