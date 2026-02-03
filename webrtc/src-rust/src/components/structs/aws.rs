use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct GeocodeRequest {
    pub address: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct GeocodeResponse {
    pub latitude: f64,
    pub longitude: f64,
    pub label: String,
    pub geohash: String,
}