FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/backend \
    PIP_NO_CACHE_DIR=1 \
    TMPDIR=/tmp

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssh-client ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt /app/backend/requirements.txt
RUN python -m pip install --no-cache-dir -r /app/backend/requirements.txt

COPY app /app/backend/app
COPY hpc /app/backend/hpc
COPY docker-entrypoint.sh /usr/local/bin/spi-backend-entrypoint
RUN chmod 0755 /usr/local/bin/spi-backend-entrypoint \
    && chmod 0755 /app/backend/app/services/hpc/ssh_askpass.py \
    && mkdir -p /app/database

WORKDIR /app/backend
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/spi-backend-entrypoint"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
