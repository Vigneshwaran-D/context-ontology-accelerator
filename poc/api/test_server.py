"""Focused tests for the local POC ingest and conversion flow."""

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import server
from server import _ApiError, _document_for, _parse_csv, _query_model


class ParseCsvTests(unittest.TestCase):
    """Verify CSV validation and local document ingestion."""

    def test_parses_mts_dialog_columns_case_insensitively(self):
        """Parse the MTS-Dialog schema without depending on header casing."""
        rows = _parse_csv(b"ID,section_header,section_text,dialogue\n42,CC,Headache,Doctor: Where does it hurt?\n")

        self.assertEqual(
            rows,
            [
                {
                    "id": "42",
                    "section_header": "CC",
                    "section_text": "Headache",
                    "dialogue": "Doctor: Where does it hurt?",
                }
            ],
        )

    def test_rejects_missing_required_columns(self):
        """Reject a CSV that cannot be converted to the POC schema."""
        with self.assertRaisesRegex(_ApiError, "missing required columns"):  # noqa: PT027
            _parse_csv(b"ID,dialogue\n1,Hello\n")

    def test_accepts_mts_training_rows_and_enforces_csv_row_limit(self):
        """Allow the local MTS training CSV while keeping a bounded row count."""
        header = "ID,section_header,section_text,dialogue\n"
        training_rows = "".join(
            f"{row},CC,Note,Doctor: Follow up.\n" for row in range(1201)
        )
        self.assertEqual(len(_parse_csv((header + training_rows).encode())), 1201)

        oversized_rows = "".join(
            f"{row},CC,Note,Doctor: Follow up.\n" for row in range(5001)
        )
        with self.assertRaisesRegex(_ApiError, "at most 5000 non-empty rows"):
            _parse_csv((header + oversized_rows).encode())

    def test_refuses_a_non_local_model_endpoint(self):
        """Prevent clinical dataset excerpts from being sent to hosted models."""
        environment = os.environ.copy()
        environment["OLLAMA_BASE_URL"] = "https://example.org:11434"
        result = subprocess.run(
            [sys.executable, "-c", "import server"],
            cwd=Path(__file__).parent,
            env=environment,
            capture_output=True,
            text=True,
            check=False,
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must point to local Ollama", result.stderr)

    def test_local_model_receives_retrieved_context_and_safety_instructions(self):
        """Send retrieved excerpts to local Ollama with the demo safety boundary."""
        response = io.BytesIO(json.dumps({"message": {"content": "The excerpt mentions a headache."}}).encode())
        documents = [
            {
                "title": "MTS-Dialog 42 — CC",
                "content": "The patient reports a headache.",
            }
        ]

        with patch("server.urlopen", return_value=response) as open_model:
            answer = _query_model("What does the excerpt mention?", documents)

        request = open_model.call_args.args[0]
        payload = json.loads(request.data)
        self.assertIn("headache", answer)
        self.assertIn("Do not diagnose", payload["messages"][0]["content"])
        self.assertIn("The patient reports a headache.", payload["messages"][1]["content"])

    def test_converts_a_row_to_a_markdown_document(self):
        """Render both structured note content and conversation as Markdown."""
        title, content = _document_for(
            {
                "id": "9",
                "section_header": "PLAN",
                "section_text": "Follow-up in one week.",
                "dialogue": "Doctor: We will arrange a follow-up.",
            }
        )

        self.assertIn("9", title)
        self.assertIn("## Clinical note section", content)
        self.assertIn("## Conversation", content)

    def test_ingestion_converts_indexes_and_tracks_job_completion(self):
        """Persist the record and document, then make it searchable."""
        original_paths = (server.DATA_DIR, server.DB_PATH, server.DOCUMENTS_DIR)
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            server.DATA_DIR = data_dir
            server.DB_PATH = data_dir / "poc.sqlite3"
            server.DOCUMENTS_DIR = data_dir / "documents"
            try:
                server._initialize_db()
                job_id = "integration-test-job"
                with server._db() as connection:
                    connection.execute(
                        """
                        INSERT INTO jobs
                            (id, filename, status, stage, total_rows, created_at, updated_at)
                        VALUES (?, ?, 'queued', 'queued', 1, ?, ?)
                        """,
                        (job_id, "sample.csv", server._now(), server._now()),
                    )
                rows = _parse_csv(
                    b"ID,section_header,section_text,dialogue\n7,CC,Headache,Doctor: Where does it hurt?\n"
                )
                server._process_job(job_id, rows)
                with server._db() as connection:
                    job = connection.execute(
                        "SELECT status, processed_rows, indexed_rows FROM jobs WHERE id = ?",
                        (job_id,),
                    ).fetchone()

                self.assertEqual(job["status"], "completed")
                self.assertEqual(job["processed_rows"], 1)
                self.assertEqual(job["indexed_rows"], 1)
                self.assertEqual(len(server._search_documents("headache")), 1)
                document = next((data_dir / "documents" / job_id).glob("record-*.md"))
                self.assertTrue(document.exists())
            finally:
                server.DATA_DIR, server.DB_PATH, server.DOCUMENTS_DIR = original_paths


if __name__ == "__main__":
    unittest.main()
