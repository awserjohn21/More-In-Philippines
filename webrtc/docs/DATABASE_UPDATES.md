# Database Updates
For every database schema changes, update sqlx cached schema files for offline execution of backend application.
under ```src-rust/```
run
```bash
cargo sqlx prepare
```
this will update the cached schema under .sqlx folder
