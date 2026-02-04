use serde::{Deserialize, Serialize};

#[derive(Debug)]
pub enum TokenType {
    Access,
    Refresh,
}