# How to update database entry point for database container on CI
## 1. Delete the old sql file
select and delete dump.sql

## 2. Extract latest schema and contents from the database
```bash
pg_dump -U auto_admin -h 192.168.1.105 -p 5432 -d auto_db -F p -f dump.sql
```

## 3. Replace user and role in sql file
- ctrl + f then type ``` auto_admin ``` and replace it all with ``` test_user ```
- ctrl + f then type ``` postgres ``` and replace it all with ``` test_user ```
