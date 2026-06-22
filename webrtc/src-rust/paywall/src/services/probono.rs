// src/services/probono.rs
use chrono::Datelike;
use sqlx::{Pool, Postgres, Row};

pub async fn has_user_used_probono_this_month(
    db: &Pool<Postgres>,
    user_id: i32,
) -> Result<Option<(i32, String)>, sqlx::Error> {
    let now = chrono::Utc::now().naive_utc();
    let current_month = now.month() as i32;
    let current_year = now.year();

    let result = sqlx::query(
        r#"
        SELECT pbu.lawyer_id, u.npub as lawyer_name
        FROM pro_bono_monthly_usage pbu
        JOIN users u ON pbu.lawyer_id = u.id
        WHERE pbu.user_id = $1 
          AND pbu.booking_month = $2
          AND pbu.booking_year = $3
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .bind(current_month)
    .bind(current_year)
    .fetch_optional(db)
    .await?;

    if let Some(row) = result {
        let lawyer_id: i32 = row.get("lawyer_id");
        let lawyer_name: String = row.get("lawyer_name");
        Ok(Some((lawyer_id, lawyer_name)))
    } else {
        Ok(None)
    }
}
