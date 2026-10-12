// src/utils.rs
use chrono::Datelike;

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
    let now = chrono::Utc::now();
    let current_month = now.month() as i32;
    let current_year = now.year();
    code_month == current_month && code_year == current_year
}
