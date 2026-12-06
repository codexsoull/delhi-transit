# Delhi Transit — PostgreSQL + PostGIS Database Foundation

This directory contains the PostgreSQL + PostGIS schema migrations and automated SQL integrity tests for **Delhi Transit**, supporting multi-operator Delhi NCR metro transit data (**DMRC**, **NMRC Aqua Line**, and **Gurugram Rapid Metro**) and future FastAPI backend services.

> **Verification Status Notice**
> Local PostgreSQL (`psql`) and Docker were **not available** on the development workstation during Milestone 04B (`2026-12-06`). Live SQL migrations have **not** been executed locally yet. An isolated GitHub Actions PostGIS CI workflow ([.github/workflows/database-verification.yml](../.github/workflows/database-verification.yml)) is configured to execute all migrations and SQL tests automatically.

---

## Directory Structure

```text
database/
  migrations/
    001_initial_schema.sql       # Initial 15-table PostgreSQL + PostGIS schema
    002_integrity_hardening.sql  # Operator-transfer FKs, strict geo sync, overlap exclusions, RESTRICT hardening
  tests/
    01_verify_schema.sql         # Verifies extensions, 15 tables, triggers, indexes, and constraints
    02_test_integrity_constraints.sql  # Rolled-back synthetic constraint & PostGIS verification suite
  README.md                      # Setup, migration, and verification instructions
```

---

## Prerequisites

- **PostgreSQL 16+** with **PostGIS 3.4+**, `pgcrypto`, `pg_trgm`, and `btree_gist` (or Docker with `postgis/postgis:16-3.4`)
- `psql` CLI client

---

## Option A: Run with Docker (Recommended)

```bash
# 1. Start isolated PostgreSQL 16 + PostGIS container
docker run --name delhi-transit-pg-test \
  -e POSTGRES_DB=delhi_transit_test \
  -e POSTGRES_USER=delhi_transit_admin \
  -e POSTGRES_PASSWORD=change_me_local_only \
  -p 5432:5432 \
  -d postgis/postgis:16-3.4

# 2. Apply migrations in order
docker exec -i delhi-transit-pg-test \
  psql -U delhi_transit_admin -d delhi_transit_test -v ON_ERROR_STOP=1 \
  < database/migrations/001_initial_schema.sql

docker exec -i delhi-transit-pg-test \
  psql -U delhi_transit_admin -d delhi_transit_test -v ON_ERROR_STOP=1 \
  < database/migrations/002_integrity_hardening.sql

# 3. Run automated schema & integrity verification tests
docker exec -i delhi-transit-pg-test \
  psql -U delhi_transit_admin -d delhi_transit_test -v ON_ERROR_STOP=1 \
  < database/tests/01_verify_schema.sql

docker exec -i delhi-transit-pg-test \
  psql -U delhi_transit_admin -d delhi_transit_test -v ON_ERROR_STOP=1 \
  < database/tests/02_test_integrity_constraints.sql
```

---

## Option B: Run with Native PostgreSQL + PostGIS

```bash
createdb -U postgres delhi_transit_test

psql -U postgres -d delhi_transit_test -v ON_ERROR_STOP=1 -f database/migrations/001_initial_schema.sql
psql -U postgres -d delhi_transit_test -v ON_ERROR_STOP=1 -f database/migrations/002_integrity_hardening.sql
psql -U postgres -d delhi_transit_test -v ON_ERROR_STOP=1 -f database/tests/01_verify_schema.sql
psql -U postgres -d delhi_transit_test -v ON_ERROR_STOP=1 -f database/tests/02_test_integrity_constraints.sql
```

---

## Strict Data Policy

- Never run `database/tests/02_test_integrity_constraints.sql` against a production database (even though it ends with `ROLLBACK;`, always isolate test runs).
- Never commit restricted or scraped transit datasets into `database/` or `etl/`.
- Production tables remain empty until legal clearance and official dataset QA are completed per [docs/data-integration-roadmap.md](../docs/data-integration-roadmap.md).
