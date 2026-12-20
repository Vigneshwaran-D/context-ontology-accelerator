#!/usr/bin/env python3
"""Local-only API for the Context Ontology Accelerator proof of concept."""

from __future__ import annotations

import csv
import io
import json
import logging
import os
import re
import sqlite3
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

LOGGER = logging.getLogger("coa.local_poc")
MAX_CSV_BYTES = 5 * 1024 * 1024
MAX_ROWS = 5000
MAX_QUERY_LENGTH = 1000
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3-vl:4b-instruct")
OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
_OLLAMA_ENDPOINT = urlparse(OLLAMA_BASE_URL)
if (
    _OLLAMA_ENDPOINT.scheme != "http"
    or _OLLAMA_ENDPOINT.hostname not in {"127.0.0.1", "localhost", "::1", "ollama"}
    or _OLLAMA_ENDPOINT.port not in (None, 11434)
    or _OLLAMA_ENDPOINT.username is not None
    or _OLLAMA_ENDPOINT.password is not None
    or _OLLAMA_ENDPOINT.path not in ("", "/")
    or _OLLAMA_ENDPOINT.query
    or _OLLAMA_ENDPOINT.fragment
):
    raise ValueError("OLLAMA_BASE_URL must point to local Ollama on loopback or the Compose service named 'ollama'.")
SAMPLE_URL = (
    "https://raw.githubusercontent.com/abachaa/MTS-Dialog/3ff0801933608d6f570468c13125125fb5cabdea/"
    "Main-Dataset/MTS-Dialog-TestSet-1-MEDIQA-Chat-2023.csv"
)
DATA_DIR = Path(os.environ.get("POC_DATA_DIR", str(Path(__file__).resolve().parents[1] / "data"))).resolve()
DB_PATH = DATA_DIR / "poc.sqlite3"
DOCUMENTS_DIR = DATA_DIR / "documents"
REQUIRED_COLUMNS = {"id", "section_header", "section_text", "dialogue"}


class _ApiError(Exception):
    """Represent an expected API failure and its HTTP status."""

    def __init__(self, status: int, message: str):
        """Store the response status and user-facing message."""
        super().__init__(message)
        self.status = status
        self.message = message


def _connect_db() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


@contextmanager
def _db() -> Iterator[sqlite3.Connection]:
    connection = _connect_db()
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def _initialize_db() -> None:
    with _db() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                status TEXT NOT NULL,
                stage TEXT NOT NULL,
                total_rows INTEGER NOT NULL,
                processed_rows INTEGER NOT NULL DEFAULT 0,
                indexed_rows INTEGER NOT NULL DEFAULT 0,
                error TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id TEXT,
                kind TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id TEXT NOT NULL REFERENCES jobs(id),
                source_id TEXT NOT NULL,
                section_header TEXT NOT NULL,
                section_text TEXT NOT NULL,
                dialogue TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS records_job_id ON records(job_id);
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                record_id INTEGER NOT NULL UNIQUE REFERENCES records(id),
                job_id TEXT NOT NULL REFERENCES jobs(id),
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                file_path TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
                row_id UNINDEXED,
                title,
                content
            );
            """
        )


def _parse_csv(content: bytes) -> list[dict[str, str]]:
    if not content:
        raise _ApiError(400, "The CSV file is empty.")
    if len(content) > MAX_CSV_BYTES:
        raise _ApiError(413, "CSV files must be 5 MB or smaller.")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise _ApiError(400, "The CSV must be UTF-8 encoded.") from error

    reader = csv.DictReader(io.StringIO(text, newline=""))
    columns = {column.strip().lower() for column in (reader.fieldnames or []) if column is not None}
    missing = REQUIRED_COLUMNS - columns
    if missing:
        raise _ApiError(
            400,
            "CSV is missing required columns: " + ", ".join(sorted(missing)),
        )

    original_names = {column.strip().lower(): column for column in reader.fieldnames or []}
    rows: list[dict[str, str]] = []
    for row in reader:
        normalized = {key: (row.get(original_names[key]) or "").strip() for key in REQUIRED_COLUMNS}
        if not any(normalized.values()):
            continue
        if not normalized["id"] or not normalized["section_header"]:
            raise _ApiError(400, "Every non-empty CSV row needs an ID and section header.")
        if len(normalized["dialogue"]) > 50_000 or len(normalized["section_text"]) > 50_000:
            raise _ApiError(400, "Dialogue and section text must each be 50,000 characters or less.")
        rows.append(normalized)
        if len(rows) > MAX_ROWS:
            raise _ApiError(413, f"CSV files may contain at most {MAX_ROWS} non-empty rows.")

    if not rows:
        raise _ApiError(400, "The CSV does not contain any data rows.")
    return rows


def _document_for(row: dict[str, str]) -> tuple[str, str]:
    title = f"MTS-Dialog {row['id']} — {row['section_header']}"
    content = (
        f"# {title}\n\n## Clinical note section\n\n{row['section_text']}\n\n## Conversation\n\n{row['dialogue']}\n"
    )
    return title, content


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _add_event(connection: sqlite3.Connection, job_id: str | None, kind: str, message: str) -> None:
    connection.execute(
        "INSERT INTO events (job_id, kind, message, created_at) VALUES (?, ?, ?, ?)",
        (job_id, kind, message, _now()),
    )


def _set_job(
    job_id: str,
    *,
    status: str | None = None,
    stage: str | None = None,
    processed_rows: int | None = None,
    indexed_rows: int | None = None,
    error: str | None = None,
) -> None:
    fields: list[str] = ["updated_at = ?"]
    values: list[object] = [_now()]
    for column, value in (
        ("status", status),
        ("stage", stage),
        ("processed_rows", processed_rows),
        ("indexed_rows", indexed_rows),
        ("error", error),
    ):
        if value is not None:
            fields.append(f"{column} = ?")
            values.append(value)
    values.append(job_id)
    with _db() as connection:
        connection.execute(f"UPDATE jobs SET {', '.join(fields)} WHERE id = ?", values)


def _record_event(job_id: str | None, kind: str, message: str) -> None:
    with _db() as connection:
        _add_event(connection, job_id, kind, message)


def _process_job(job_id: str, rows: list[dict[str, str]]) -> None:
    job_dir = DOCUMENTS_DIR / job_id
    try:
        _set_job(job_id, status="processing", stage="converting", processed_rows=0)
        _record_event(job_id, "processing", "Converting source rows to local records and Markdown.")
        job_dir.mkdir(parents=True, exist_ok=True)

        processed = 0
        for start in range(0, len(rows), 25):
            batch = rows[start : start + 25]
            with _db() as connection:
                for row in batch:
                    cursor = connection.execute(
                        """
                        INSERT INTO records
                            (job_id, source_id, section_header, section_text, dialogue)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (
                            job_id,
                            row["id"],
                            row["section_header"],
                            row["section_text"],
                            row["dialogue"],
                        ),
                    )
                    record_id = int(cursor.lastrowid)
                    title, content = _document_for(row)
                    path = job_dir / f"record-{record_id}.md"
                    path.write_text(content, encoding="utf-8")
                    connection.execute(
                        """
                        INSERT INTO documents (record_id, job_id, title, content, file_path)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (record_id, job_id, title, content, str(path)),
                    )
                processed += len(batch)
                connection.execute(
                    "UPDATE jobs SET processed_rows = ?, updated_at = ? WHERE id = ?",
                    (processed, _now(), job_id),
                )
            _record_event(job_id, "processing", f"Converted {processed} of {len(rows)} rows.")

        _set_job(job_id, status="indexing", stage="search_index", indexed_rows=0)
        _record_event(job_id, "indexing", "Building the local full-text search index.")
        indexed = 0
        for start in range(0, len(rows), 25):
            with _db() as connection:
                documents = connection.execute(
                    """
                    SELECT id, title, content FROM documents
                    WHERE job_id = ? ORDER BY id LIMIT 25 OFFSET ?
                    """,
                    (job_id, start),
                ).fetchall()
                for document in documents:
                    connection.execute(
                        "INSERT INTO documents_fts (row_id, title, content) VALUES (?, ?, ?)",
                        (document["id"], document["title"], document["content"]),
                    )
                indexed += len(documents)
                connection.execute(
                    "UPDATE jobs SET indexed_rows = ?, updated_at = ? WHERE id = ?",
                    (indexed, _now(), job_id),
                )
            _record_event(job_id, "indexing", f"Indexed {indexed} of {len(rows)} documents.")

        _record_event(job_id, "complete", f"Ready: {len(rows)} records and Markdown documents.")
        _set_job(job_id, status="completed", stage="complete")
    except Exception as error:
        LOGGER.exception("Local POC ingestion job %s failed", job_id)
        with _db() as connection:
            record_ids = [
                row["id"] for row in connection.execute("SELECT id FROM documents WHERE job_id = ?", (job_id,))
            ]
            if record_ids:
                connection.executemany(
                    "DELETE FROM documents_fts WHERE row_id = ?",
                    [(record_id,) for record_id in record_ids],
                )
            connection.execute("DELETE FROM documents WHERE job_id = ?", (job_id,))
            connection.execute("DELETE FROM records WHERE job_id = ?", (job_id,))
            connection.execute(
                "UPDATE jobs SET status = 'failed', stage = 'failed', error = ?, updated_at = ? WHERE id = ?",
                (str(error)[:500], _now(), job_id),
            )
            _add_event(connection, job_id, "failed", f"Ingestion failed: {error}")
        if job_dir.exists():
            for path in job_dir.iterdir():
                path.unlink()
            job_dir.rmdir()


def _start_job(filename: str, rows: list[dict[str, str]]) -> str:
    job_id = str(uuid.uuid4())
    with _db() as connection:
        connection.execute(
            """
            INSERT INTO jobs (id, filename, status, stage, total_rows, created_at, updated_at)
            VALUES (?, ?, 'queued', 'queued', ?, ?, ?)
            """,
            (job_id, filename, len(rows), _now(), _now()),
        )
        _add_event(connection, job_id, "uploaded", f"Accepted {filename} ({len(rows)} rows).")
    thread = threading.Thread(target=_process_job, args=(job_id, rows), daemon=True)
    thread.start()
    return job_id


def _model_status() -> dict[str, object]:
    try:
        with urlopen(f"{OLLAMA_BASE_URL}/api/tags", timeout=2) as response:
            payload = json.loads(response.read())
    except (OSError, URLError, TimeoutError):
        return {
            "connected": False,
            "available": False,
            "model": OLLAMA_MODEL,
            "message": "Ollama is not reachable.",
        }
    except json.JSONDecodeError:
        return {
            "connected": True,
            "available": False,
            "model": OLLAMA_MODEL,
            "message": "Ollama returned an invalid model list.",
        }
    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        return {
            "connected": True,
            "available": False,
            "model": OLLAMA_MODEL,
            "message": "Ollama returned an invalid model list.",
        }
    models = payload.get("models", [])
    downloaded = any(isinstance(item, dict) and item.get("name") == OLLAMA_MODEL for item in models)
    return {
        "connected": True,
        "available": downloaded,
        "model": OLLAMA_MODEL,
        "message": (
            "Local model is ready." if downloaded else f"Model is not downloaded. Pull {OLLAMA_MODEL} in Ollama."
        ),
    }


def _status_payload() -> dict[str, object]:
    with _db() as connection:
        counts = connection.execute(
            """
            SELECT (SELECT COUNT(*) FROM records) AS records,
                   (SELECT COUNT(*) FROM documents) AS documents,
                   (SELECT COUNT(*) FROM events WHERE kind = 'query_started') AS queries
            """
        ).fetchone()
        jobs = connection.execute(
            """
            SELECT id, filename, status, stage, total_rows, processed_rows,
                   indexed_rows, error, created_at, updated_at
            FROM jobs ORDER BY created_at DESC LIMIT 10
            """
        ).fetchall()
        events = connection.execute(
            """
            SELECT id, job_id, kind, message, created_at FROM events
            ORDER BY id DESC LIMIT 30
            """
        ).fetchall()
    return {
        "counts": dict(counts),
        "jobs": [dict(row) for row in jobs],
        "events": [dict(row) for row in events],
        "model": _model_status(),
    }


def _search_documents(question: str, limit: int = 5) -> list[sqlite3.Row]:
    terms = re.findall(r"\w+", question, flags=re.UNICODE)[:12]
    if not terms:
        return []
    match_query = " OR ".join(f'"{term.replace(chr(34), chr(34) * 2)}"' for term in terms)
    with _db() as connection:
        return connection.execute(
            """
            SELECT d.id, d.title, d.content, r.source_id, r.section_header
            FROM documents_fts AS f
            JOIN documents AS d ON d.id = f.row_id
            JOIN records AS r ON r.id = d.record_id
            WHERE documents_fts MATCH ?
            ORDER BY bm25(documents_fts)
            LIMIT ?
            """,
            (match_query, limit),
        ).fetchall()


def _query_model(question: str, documents: list[sqlite3.Row]) -> str:
    context = "\n\n---\n\n".join(
        f"Source {index}: {document['title']}\n{document['content'][:2500]}"
        for index, document in enumerate(documents, start=1)
    )
    payload = {
        "model": OLLAMA_MODEL,
        "stream": False,
        "options": {"temperature": 0.2},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are a local POC dataset analysis assistant. Answer only from "
                    "the supplied retrieved dataset excerpts, clearly distinguish what "
                    "is present from what is unknown, and cite source numbers. This "
                    "dataset contains clinical conversations for software demonstration "
                    "only. Do not diagnose, recommend treatment, or present the output "
                    "as medical advice. If asked for care guidance, say this demo cannot "
                    "provide it."
                ),
            },
            {
                "role": "user",
                "content": f"Question: {question}\n\nRetrieved dataset excerpts:\n{context}",
            },
        ],
    }
    request = Request(
        f"{OLLAMA_BASE_URL}/api/chat",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=180) as response:
            result = json.loads(response.read())
    except HTTPError as error:
        detail = error.read(1000).decode("utf-8", errors="replace")
        raise _ApiError(502, f"Ollama returned HTTP {error.code}: {detail}") from error
    except (OSError, URLError, TimeoutError) as error:
        raise _ApiError(
            503,
            "Ollama is unavailable. Start the local model service and pull "
            f"{OLLAMA_MODEL}; no external model API is used.",
        ) from error
    except json.JSONDecodeError as error:
        raise _ApiError(502, "Ollama returned an invalid JSON response.") from error
    if not isinstance(result, dict):
        raise _ApiError(502, "Ollama returned an invalid response.")
    answer = result.get("message", {}).get("content", "").strip()
    if not answer:
        raise _ApiError(502, "Ollama returned an empty response.")
    return answer


class _Handler(BaseHTTPRequestHandler):
    server_version = "COA-Local-POC/1.0"

    def log_message(self, format_string: str, *args: object) -> None:
        """Write access logs through the standard application logger."""
        LOGGER.info("%s - %s", self.address_string(), format_string % args)

    def send_json(self, status: int, payload: dict[str, object]) -> None:
        """Send a JSON response with explicit caching and content headers."""
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict[str, object]:
        """Read a bounded JSON object from the request body."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise _ApiError(400, "Invalid Content-Length.") from error
        if length <= 0 or length > MAX_CSV_BYTES + 1024:
            raise _ApiError(413, "Request body is empty or exceeds the 5 MB upload limit.")
        try:
            payload = json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise _ApiError(400, "Request body must be valid JSON.") from error
        if not isinstance(payload, dict):
            raise _ApiError(400, "Request body must be a JSON object.")
        return payload

    def do_GET(self) -> None:
        """Serve health, status, and processed data reads."""
        path = urlparse(self.path).path
        try:
            if path == "/api/health":
                self.send_json(
                    200,
                    {
                        "status": "ok",
                        "database": str(DB_PATH.name),
                        "model": _model_status(),
                    },
                )
            elif path == "/api/status":
                self.send_json(200, _status_payload())
            elif path == "/api/documents":
                with _db() as connection:
                    rows = connection.execute(
                        """
                        SELECT d.id, d.record_id, d.job_id, d.title,
                               r.source_id, r.section_header,
                               substr(d.content, 1, 260) AS excerpt
                        FROM documents AS d JOIN records AS r ON r.id = d.record_id
                        ORDER BY d.id DESC LIMIT 30
                        """
                    ).fetchall()
                self.send_json(200, {"documents": [dict(row) for row in rows]})
            elif path == "/api/records":
                with _db() as connection:
                    rows = connection.execute(
                        """
                        SELECT id, job_id, source_id, section_header, section_text,
                               substr(dialogue, 1, 180) AS dialogue_preview
                        FROM records ORDER BY id DESC LIMIT 30
                        """
                    ).fetchall()
                self.send_json(200, {"records": [dict(row) for row in rows]})
            else:
                self.send_json(404, {"error": "Route not found."})
        except sqlite3.Error as error:
            LOGGER.exception("Local POC read failed")
            self.send_json(500, {"error": f"Local POC storage error: {error}"})

    def do_POST(self) -> None:
        """Accept uploads and dataset queries."""
        path = urlparse(self.path).path
        try:
            if path == "/api/upload":
                payload = self.read_json()
                filename = payload.get("filename")
                content = payload.get("content")
                if not isinstance(filename, str) or not filename.lower().endswith(".csv"):
                    raise _ApiError(400, "Choose a .csv file.")
                if not isinstance(content, str):
                    raise _ApiError(400, "CSV content is required.")
                rows = _parse_csv(content.encode("utf-8"))
                job_id = _start_job(Path(filename).name[:120], rows)
                self.send_json(202, {"jobId": job_id, "status": "queued"})
            elif path == "/api/sample":
                try:
                    request = Request(SAMPLE_URL, headers={"User-Agent": "COA-local-POC/1.0"})
                    with urlopen(request, timeout=20) as response:
                        content = response.read(MAX_CSV_BYTES + 1)
                except (OSError, URLError, TimeoutError) as error:
                    raise _ApiError(502, f"Could not download the public sample: {error}") from error
                rows = _parse_csv(content)
                job_id = _start_job(Path(SAMPLE_URL).name, rows)
                self.send_json(202, {"jobId": job_id, "status": "queued"})
            elif path == "/api/query":
                payload = self.read_json()
                question = payload.get("question")
                if not isinstance(question, str) or not question.strip():
                    raise _ApiError(400, "Enter a question.")
                question = question.strip()
                if len(question) > MAX_QUERY_LENGTH:
                    raise _ApiError(400, f"Questions must be {MAX_QUERY_LENGTH} characters or less.")
                _record_event(None, "query_started", f"Query submitted: {question[:180]}")
                documents = _search_documents(question)
                if not documents:
                    _record_event(None, "query_failed", "No indexed excerpts matched the query.")
                    raise _ApiError(
                        409, "No matching documents are indexed yet. Load the sample or upload a CSV first."
                    )
                try:
                    answer = _query_model(question, documents)
                except _ApiError as error:
                    _record_event(None, "query_failed", error.message)
                    raise
                _record_event(None, "query_completed", "Local model answered from retrieved dataset excerpts.")
                self.send_json(
                    200,
                    {
                        "answer": answer,
                        "sources": [
                            {
                                "title": document["title"],
                                "sourceId": document["source_id"],
                                "sectionHeader": document["section_header"],
                            }
                            for document in documents
                        ],
                    },
                )
            else:
                self.send_json(404, {"error": "Route not found."})
        except _ApiError as error:
            self.send_json(error.status, {"error": error.message})
        except (OSError, sqlite3.Error) as error:
            LOGGER.exception("Local POC request failed")
            self.send_json(500, {"error": f"Local POC storage error: {error}"})


def main() -> None:
    """Start the loopback-only local POC HTTP API."""
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    _initialize_db()
    host = os.environ.get("POC_HOST", "127.0.0.1")
    port = int(os.environ.get("POC_PORT", "8008"))
    server = ThreadingHTTPServer((host, port), _Handler)
    LOGGER.info("Local POC API listening on http://%s:%s", host, port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        LOGGER.info("Stopping local POC API.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
