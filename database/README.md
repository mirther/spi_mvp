# SPI database directory

This directory is intentionally tracked by Git so Docker Compose has a host-side directory to mount at `/app/database`.

## Runtime database

SPI creates and manages its SQLite database at runtime. With the default Docker Compose configuration, the database file is:

```text
database/spi.db
```

The backend creates the database tables from its SQLAlchemy models when it starts. The model definitions live in `backend/app/models/`; this directory is not a place to store a manually maintained copy of the schema.
