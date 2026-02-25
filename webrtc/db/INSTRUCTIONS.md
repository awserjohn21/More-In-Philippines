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
## Future Improvements

To further streamline testing and database management, consider setting up a dedicated test database solely for extracting fresh dumps. This database should be separate from the real development database, which already contains dummy data for manual testing. By isolating the test database, you can:

- Ensure test dumps are consistent and free from development artifacts.
- Avoid accidental modifications to the development database during dump extraction.
- Simplify automated testing workflows by resetting the test database as needed.

This approach will improve reliability and reproducibility for database-related tests.