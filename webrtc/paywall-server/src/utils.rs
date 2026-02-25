use bech32;
use chrono::Datelike;
use hex;
use rand::Rng;

pub fn generate_pro_bono_code() -> String {
    let mut rng = rand::thread_rng();
    let bytes: Vec<u8> = (0..32).map(|_| rng.gen()).collect();
    hex::encode(bytes)
}

pub fn get_month_name(month: i32) -> &'static str {
    match month {
        1 => "January",
        2 => "February",
        3 => "March",
        4 => "April",
        5 => "May",
        6 => "June",
        7 => "July",
        8 => "August",
        9 => "September",
        10 => "October",
        11 => "November",
        12 => "December",
        _ => "Invalid",
    }
}

pub fn is_code_valid_for_current_period(code_month: i32, code_year: i32) -> bool {
    let now = chrono::Utc::now().naive_utc();
    let current_month = now.month() as i32;
    let current_year = now.year();

    code_month == current_month && code_year == current_year
}

pub fn decode_lnurl(lnurl: &str) -> Option<String> {
    if let Ok((_hrp, data, _variant)) = bech32::decode(lnurl) {
        if let Ok(bytes) = bech32::convert_bits(&data, 5, 8, false) {
            return String::from_utf8(bytes).ok();
        }
    }
    None
}

pub fn to_lnurl_endpoint(wallet: &str) -> Option<String> {
    if wallet.contains('@') {
        let parts: Vec<&str> = wallet.split('@').collect();
        if parts.len() == 2 {
            return Some(format!(
                "https://{}/.well-known/lnurlp/{}",
                parts[1], parts[0]
            ));
        }
    }
    if wallet.starts_with("http://") || wallet.starts_with("https://") {
        return Some(wallet.to_string());
    }
    decode_lnurl(wallet)
}

pub fn validate_hex_string(s: &str, expected_len: usize) -> bool {
    s.len() == expected_len && s.chars().all(|c| c.is_ascii_hexdigit())
}
