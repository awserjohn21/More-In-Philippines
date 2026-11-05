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

/// A code stays usable until its month ends, so a past month no longer counts as active.
pub fn is_active_period(valid_month: i32, valid_year: i32, now_month: i32, now_year: i32) -> bool {
    (valid_year, valid_month) >= (now_year, now_month)
}

#[cfg(test)]
mod tests {
    use super::is_active_period;

    #[test]
    fn current_month_is_active() {
        assert!(is_active_period(11, 2026, 11, 2026));
    }

    #[test]
    fn future_month_is_active() {
        assert!(is_active_period(12, 2026, 11, 2026));
        assert!(is_active_period(1, 2027, 11, 2026));
    }

    #[test]
    fn past_month_is_not_active() {
        assert!(!is_active_period(10, 2026, 11, 2026));
        assert!(!is_active_period(12, 2025, 11, 2026));
    }

    #[test]
    fn year_boundary_counts_january_as_next_year() {
        assert!(!is_active_period(12, 2026, 1, 2027));
        assert!(is_active_period(1, 2027, 12, 2026));
    }
}
