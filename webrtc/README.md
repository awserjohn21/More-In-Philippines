**SET UP ENV FILE**

DATABASE_URL=postgres://postgres:yourpassword@localhost:5432/your_db_name
JWT_SECRET_KEY=[redacted]

## TESTING

### Set up test env
create a file named .env.test and paste:
```
USE_HTTPS=false
DATABASE_URL=postgres://test_user:test_pass@test-db:5432/auto_drafter_test
JWT_SECRET=[redacted]
POSTGRES_DB=auto_drafter_test
POSTGRES_USER=test_user
POSTGRES_PASSWORD=test_pass
```

### Run the container
build docker-compose.yaml
```bash
    docker compose build
```

start testing using .env.test
```bash
    docker compose --env-file .env.test up
```