use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct GeocodeRequest {
    pub address: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct GeocodeResponse {
    pub latitude: f64,
    pub longitude: f64,
    pub label: PlaceType,
    pub geohash: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct PlaceType {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub_region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub municipality: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub neighborhood: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub street: Option<String>,
}
