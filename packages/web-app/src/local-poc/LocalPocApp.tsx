import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import Table from "@cloudscape-design/components/table";
import Textarea from "@cloudscape-design/components/textarea";
import type {
  LocalGraphDocument,
  LocalGraphJob,
  LocalGraphRecord,
} from "./graphData";

const LocalPocGraph = lazy(() =>
  import("./LocalPocGraph").then(({ LocalPocGraph: Graph }) => ({
    default: Graph,
  })),
);

interface ModelStatus {
  connected: boolean;
  available: boolean;
  model: string;
  message: string;
}

interface Job extends LocalGraphJob {
  stage: string;
  error?: string;
  updated_at: string;
}

interface EventItem {
  id: number;
  job_id: string | null;
  kind: string;
  message: string;
  created_at: string;
}

interface StatusPayload {
  counts: { records: number; documents: number; queries: number };
  jobs: Job[];
  events: EventItem[];
  model: ModelStatus;
}

type DocumentItem = LocalGraphDocument;
type RecordItem = LocalGraphRecord;

interface QueryResult {
  answer: string;
  sources: Array<{
    title: string;
    sourceId: string;
    sectionHeader: string;
  }>;
}

const API = "/local-poc-api/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, init);
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error ?? `Request failed with HTTP ${response.status}`,
    );
  }
  return payload;
}

function LocalPocApp() {
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<QueryResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, nextDocuments, nextRecords] = await Promise.all([
        request<StatusPayload>("/status"),
        request<{ documents: DocumentItem[] }>("/documents"),
        request<{ records: RecordItem[] }>("/records"),
      ]);
      setStatus(nextStatus);
      setDocuments(nextDocuments.documents);
      setRecords(nextRecords.records);
      setError(null);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not reach the local POC API.",
      );
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const loadSample = async () => {
    setBusy(true);
    setError(null);
    try {
      await request("/sample", { method: "POST" });
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not load the sample dataset.",
      );
    } finally {
      setBusy(false);
    }
  };

  const uploadFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await request("/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          content: await file.text(),
        }),
      });
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not upload the CSV.",
      );
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const submitQuestion = async () => {
    if (!question.trim()) return;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      const result = await request<QueryResult>("/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      setAnswer(result);
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "The local query failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const activeJob = status?.jobs.find(
    (job) =>
      job.status === "queued" ||
      job.status === "processing" ||
      job.status === "indexing",
  );
  const model = status?.model;

  return (
    <main style={{ maxWidth: 1320, margin: "0 auto", padding: "24px" }}>
      <SpaceBetween size="l">
        <Header
          variant="h1"
          description="Local-only sample pipeline: upload → transform → index → retrieve and inspect."
          actions={
            <Button iconName="refresh" onClick={() => void refresh()}>
              Refresh
            </Button>
          }
        >
          Context Ontology Accelerator — Local POC
        </Header>

        <Alert type="warning" header="Demo data boundary">
          MTS-Dialog contains clinical conversations. This local demo is for
          software workflow and dataset analysis only—not medical advice or
          healthcare use. Data is stored on this machine and is not sent to an
          external model API.
        </Alert>

        {error && (
          <Alert type="error" dismissible onDismiss={() => setError(null)}>
            {error}
          </Alert>
        )}

        <ColumnLayout columns={4} variant="text-grid">
          <Container>
            <Box variant="awsui-key-label">Structured records</Box>
            <Box variant="h2">{status?.counts.records ?? "—"}</Box>
          </Container>
          <Container>
            <Box variant="awsui-key-label">Markdown documents indexed</Box>
            <Box variant="h2">{status?.counts.documents ?? "—"}</Box>
          </Container>
          <Container>
            <Box variant="awsui-key-label">Local model</Box>
            <StatusIndicator type={model?.available ? "success" : "warning"}>
              {model?.message ?? "Checking local model…"}
            </StatusIndicator>
          </Container>
          <Container>
            <Box variant="awsui-key-label">Queries</Box>
            <Box variant="h2">{status?.counts.queries ?? "—"}</Box>
          </Container>
        </ColumnLayout>

        <Container header={<Header variant="h2">Load data</Header>}>
          <SpaceBetween size="m" direction="horizontal">
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void loadSample()}
            >
              Download MTS-Dialog test sample
            </Button>
            <Button loading={busy} onClick={() => fileInput.current?.click()}>
              Upload CSV
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(event) => void uploadFile(event.target.files?.[0])}
            />
            <Box color="text-body-secondary">
              Select one CSV file, not the extracted folder. It must have ID,
              section_header, section_text, and dialogue columns; maximum 5 MB
              and 5,000 rows.
            </Box>
          </SpaceBetween>
          {activeJob && (
            <div style={{ marginTop: 16 }}>
              <StatusIndicator type="in-progress">
                {activeJob.filename}: {activeJob.stage} — converted{" "}
                {activeJob.processed_rows}/{activeJob.total_rows}, indexed{" "}
                {activeJob.indexed_rows}/{activeJob.total_rows}
              </StatusIndicator>
            </div>
          )}
        </Container>

        <ColumnLayout columns={2}>
          <Container header={<Header variant="h2">Ask the local model</Header>}>
            <SpaceBetween size="m">
              <Textarea
                value={question}
                onChange={({ detail }) => setQuestion(detail.value)}
                placeholder="For example: Which section headers occur in the sample?"
                rows={3}
              />
              <Button
                variant="primary"
                loading={busy}
                disabled={!model?.available || !status?.counts.documents}
                onClick={() => void submitQuestion()}
              >
                Retrieve and ask
              </Button>
              {answer && (
                <Container
                  header={<Header variant="h3">Answer (local model)</Header>}
                >
                  <SpaceBetween size="s">
                    <Box>{answer.answer}</Box>
                    <Box variant="small" color="text-body-secondary">
                      Sources:{" "}
                      {answer.sources.map((source) => source.title).join("; ")}
                    </Box>
                  </SpaceBetween>
                </Container>
              )}
            </SpaceBetween>
          </Container>

          <Container header={<Header variant="h2">Live activity</Header>}>
            <div style={{ maxHeight: 360, overflowY: "auto" }}>
              <SpaceBetween size="s">
                {(status?.events ?? []).map((event) => (
                  <Box key={event.id}>
                    <StatusIndicator
                      type={
                        event.kind === "failed" || event.kind === "query_failed"
                          ? "error"
                          : event.kind === "complete" ||
                              event.kind === "query_completed"
                            ? "success"
                            : "in-progress"
                      }
                    >
                      {event.message}
                    </StatusIndicator>
                    <Box variant="small" color="text-body-secondary">
                      {new Date(event.created_at).toLocaleTimeString()}
                    </Box>
                  </Box>
                ))}
                {!status?.events.length && (
                  <Box color="text-body-secondary">No activity yet.</Box>
                )}
              </SpaceBetween>
            </div>
          </Container>
        </ColumnLayout>

        <Suspense
          fallback={
            <Box color="text-body-secondary">
              Loading interactive data graph…
            </Box>
          }
        >
          <LocalPocGraph
            records={records}
            documents={documents}
            jobs={status?.jobs ?? []}
          />
        </Suspense>

        <Container header={<Header variant="h2">Structured records</Header>}>
          <Table
            items={records}
            empty="No structured records yet."
            columnDefinitions={[
              {
                id: "source_id",
                header: "Source ID",
                cell: (item) => item.source_id,
              },
              {
                id: "section_header",
                header: "Section",
                cell: (item) => item.section_header,
              },
              {
                id: "section_text",
                header: "Note text",
                cell: (item) => item.section_text,
              },
              {
                id: "dialogue_preview",
                header: "Dialogue preview",
                cell: (item) => item.dialogue_preview,
              },
            ]}
            trackBy="id"
          />
        </Container>

        <Container header={<Header variant="h2">Processed documents</Header>}>
          <Table
            items={documents}
            empty="No documents indexed yet."
            columnDefinitions={[
              {
                id: "source_id",
                header: "Source ID",
                cell: (item) => item.source_id,
              },
              {
                id: "section_header",
                header: "Section",
                cell: (item) => item.section_header,
              },
              { id: "title", header: "Document", cell: (item) => item.title },
              {
                id: "excerpt",
                header: "Preview",
                cell: (item) => item.excerpt,
              },
            ]}
            trackBy="id"
          />
        </Container>

        <Box variant="small" color="text-body-secondary">
          Data source:{" "}
          <a
            href="https://github.com/abachaa/MTS-Dialog"
            target="_blank"
            rel="noreferrer"
          >
            MTS-Dialog
          </a>{" "}
          (repository states CC BY 4.0; see local POC guide for attribution).
        </Box>
      </SpaceBetween>
    </main>
  );
}

export { LocalPocApp };
