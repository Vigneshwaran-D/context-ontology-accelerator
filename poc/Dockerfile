FROM python:3.12-slim

WORKDIR /app
COPY api/server.py /app/server.py

ENV POC_HOST=0.0.0.0
ENV POC_PORT=8008
ENV POC_DATA_DIR=/app/data

EXPOSE 8008
CMD ["python", "/app/server.py"]
