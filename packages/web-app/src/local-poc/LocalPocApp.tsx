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
import "./LocalPocApp.css";

const LocalPocGraph = lazy(() =>
  import("./LocalPocGraph").then(({ LocalPocGraph: Graph }) => ({
    default: Graph,
  })),
);

const LocalPocArchitecture = lazy(() =>
  import("./LocalPocArchitecture").then(({ LocalPocArchitecture: View }) => ({
    default: View,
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
const SUGGESTED_QUESTIONS = [
  "Which note sections appear in these records?",
  "What is mentioned in the conversation?",
];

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
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [apiConnected, setApiConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<QueryResult | null>(null);
  const [datasetView, setDatasetView] = useState<"records" | "documents">(
    "records",
  );
  const [architectureLoaded, setArchitectureLoaded] = useState(false);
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
      setApiConnected(true);
      setApiError(null);
    } catch (caught) {
      setApiConnected(false);
      setApiError(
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
    setActionError(null);
    try {
      await request("/sample", { method: "POST" });
      await refresh();
    } catch (caught) {
      setActionError(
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
    setActionError(null);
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
      setActionError(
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
    setActionError(null);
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
      setActionError(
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
  const recordCount = status?.counts.records ?? 0;
  const documentCount = status?.counts.documents ?? 0;
  const queryCount = status?.counts.queries ?? 0;
  const latestJob = status?.jobs[0];
  const activeJobProgress = activeJob?.total_rows
    ? Math.min(
        100,
        Math.round(
          ((activeJob.processed_rows + activeJob.indexed_rows) /
            (activeJob.total_rows * 2)) *
            100,
        ),
      )
    : 0;
  const workflowSteps = [
    {
      title: "Load a dataset",
      description: recordCount
        ? `${recordCount.toLocaleString()} records ready`
        : "Load the sample or upload one CSV",
      state: recordCount ? "complete" : "active",
    },
    {
      title: "Convert and index",
      description: activeJob
        ? `${activeJob.stage}: ${activeJob.indexed_rows}/${activeJob.total_rows} indexed`
        : latestJob?.status === "failed"
          ? "Last job failed — inspect live activity"
          : documentCount
            ? `${documentCount.toLocaleString()} documents indexed`
            : "Runs automatically after upload",
      state: activeJob
        ? "active"
        : latestJob?.status === "failed" && !documentCount
          ? "failed"
          : documentCount
            ? "complete"
            : "upcoming",
    },
    {
      title: "Explore and ask",
      description: queryCount
        ? `${queryCount.toLocaleString()} local questions submitted`
        : documentCount
          ? "Ready to query and inspect the graph"
          : "Search and visualize your data",
      state: queryCount ? "complete" : documentCount ? "active" : "upcoming",
    },
  ];

  return (
    <main className="poc-page">
      <div className="poc-layout">
        <SpaceBetween size="l">
          <header className="poc-hero" aria-labelledby="poc-title">
            <div className="poc-hero__copy">
              <span className="poc-eyebrow">LOCAL-FIRST PROOF OF CONCEPT</span>
              <h1 id="poc-title">Context Ontology Accelerator</h1>
              <p>
                Turn a dataset into searchable records, inspect its lineage, and
                ask a model running on your machine.
              </p>
              <div className="poc-hero__status" aria-label="Service status">
                <span
                  className={`poc-status-chip ${apiConnected === true ? "is-ready" : apiConnected === false ? "is-error" : "is-waiting"}`}
                  role="status"
                >
                  <span className="poc-status-dot" aria-hidden="true" />
                  {apiConnected === true
                    ? "Local API connected"
                    : apiConnected === false
                      ? "Local API unavailable"
                      : "Connecting to local API"}
                </span>
                <span
                  className={`poc-status-chip ${model?.available ? "is-ready" : apiConnected === true && !model?.connected ? "is-error" : "is-waiting"}`}
                >
                  <span className="poc-status-dot" aria-hidden="true" />
                  {model?.available
                    ? "Ollama model ready"
                    : model?.connected
                      ? "Download model to query"
                      : apiConnected === true
                        ? "Ollama unavailable"
                        : "Checking Ollama"}
                </span>
              </div>
            </div>
            <div className="poc-hero__actions">
              <Button iconName="refresh" onClick={() => void refresh()}>
                Refresh status
              </Button>
              <span>SQLite · FTS5 · Ollama</span>
            </div>
          </header>

          <Alert type="warning" header="Demo data boundary">
            MTS-Dialog contains clinical conversations. This demo is for
            software workflow and dataset analysis only—not healthcare use or
            medical advice. The app uses local Ollama for inference; do not
            upload sensitive data unless your organization permits it.
          </Alert>

          {apiError && (
            <Alert type="error" dismissible onDismiss={() => setApiError(null)}>
              Local API: {apiError}
            </Alert>
          )}
          {actionError && (
            <Alert
              type="error"
              dismissible
              onDismiss={() => setActionError(null)}
            >
              {actionError}
            </Alert>
          )}

          <section className="poc-metrics" aria-label="POC overview">
            <div className="poc-metric-card">
              <span className="poc-metric-card__label">Structured records</span>
              <strong className="poc-metric-card__value">
                {status ? recordCount.toLocaleString() : "—"}
              </strong>
              <span className="poc-metric-card__note">
                Rows accepted from CSV uploads
              </span>
            </div>
            <div className="poc-metric-card">
              <span className="poc-metric-card__label">Indexed documents</span>
              <strong className="poc-metric-card__value">
                {status ? documentCount.toLocaleString() : "—"}
              </strong>
              <span className="poc-metric-card__note">
                Searchable with local FTS5
              </span>
            </div>
            <div className="poc-metric-card poc-metric-card--model">
              <span className="poc-metric-card__label">Local model</span>
              <strong className="poc-metric-card__value">
                {model?.available
                  ? "Ready"
                  : model?.connected
                    ? "Download model"
                    : "Unavailable"}
              </strong>
              <StatusIndicator type={model?.available ? "success" : "warning"}>
                {model?.model ?? "Waiting for Ollama"}
              </StatusIndicator>
            </div>
            <div className="poc-metric-card">
              <span className="poc-metric-card__label">Questions asked</span>
              <strong className="poc-metric-card__value">
                {status ? queryCount.toLocaleString() : "—"}
              </strong>
              <span className="poc-metric-card__note">
                Queries sent to the local model
              </span>
            </div>
          </section>

          <section className="poc-workflow" aria-label="Demo workflow">
            <div className="poc-section-heading">
              <span className="poc-section-kicker">YOUR DEMO FLOW</span>
              <h2>From dataset to insight</h2>
            </div>
            <ol className="poc-workflow__steps">
              {workflowSteps.map((step, index) => (
                <li
                  className={`poc-workflow-step poc-workflow-step--${step.state}`}
                  key={step.title}
                >
                  <span className="poc-workflow-step__number">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="poc-workflow-step__copy">
                    <strong>{step.title}</strong>
                    <span>{step.description}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <Container
            header={
              <Header
                variant="h2"
                description="Start with the included public test sample or bring your own CSV."
              >
                Load your dataset
              </Header>
            }
          >
            <div className="poc-load-panel">
              <div className="poc-load-panel__actions">
                <Button
                  variant="primary"
                  loading={busy}
                  onClick={() => void loadSample()}
                >
                  Load 200-row MTS-Dialog sample
                </Button>
                <Button
                  loading={busy}
                  onClick={() => fileInput.current?.click()}
                >
                  Upload your CSV
                </Button>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".csv,text/csv"
                  hidden
                  onChange={(event) => void uploadFile(event.target.files?.[0])}
                />
              </div>
              <p className="poc-helper-text">
                Loading the sample downloads and starts indexing automatically.
                Upload one CSV file with ID, section_header, section_text, and
                dialogue columns (maximum 5 MB and 5,000 rows).
              </p>
              {activeJob && (
                <div className="poc-job-status">
                  <StatusIndicator type="in-progress">
                    {activeJob.filename}: {activeJob.stage} — converted{" "}
                    {activeJob.processed_rows}/{activeJob.total_rows}, indexed{" "}
                    {activeJob.indexed_rows}/{activeJob.total_rows}
                  </StatusIndicator>
                  <div
                    className="poc-progress-track"
                    role="progressbar"
                    aria-label="Ingestion progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={activeJobProgress}
                  >
                    <span
                      style={{
                        width: `${activeJobProgress}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </Container>

          <ColumnLayout columns={2}>
            <Container
              header={
                <Header
                  variant="h2"
                  description="Answers use retrieved excerpts and your local Ollama model."
                >
                  Ask your data
                </Header>
              }
            >
              <SpaceBetween size="m">
                <Textarea
                  value={question}
                  onChange={({ detail }) => setQuestion(detail.value)}
                  placeholder="Ask a question about the indexed content..."
                  rows={3}
                />
                <div
                  className="poc-suggestions"
                  aria-label="Suggested questions"
                >
                  <span>Try a question:</span>
                  {SUGGESTED_QUESTIONS.map((suggestion) => (
                    <button
                      className="poc-suggestion"
                      key={suggestion}
                      onClick={() => setQuestion(suggestion)}
                      type="button"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
                <div className="poc-query-action">
                  <Button
                    variant="primary"
                    loading={busy}
                    disabled={!model?.available || !documentCount}
                    onClick={() => void submitQuestion()}
                  >
                    Retrieve and ask locally
                  </Button>
                  {!model?.available && (
                    <span className="poc-helper-text">
                      {model?.message ?? "Waiting for the local model status."}
                    </span>
                  )}
                </div>
                {answer && (
                  <div className="poc-answer">
                    <Container
                      header={
                        <Header variant="h3">Answer from local model</Header>
                      }
                    >
                      <SpaceBetween size="s">
                        <Box>{answer.answer}</Box>
                        <div>
                          <span className="poc-source-label">
                            Retrieved sources
                          </span>
                          <div className="poc-source-list">
                            {answer.sources.map((source) => (
                              <span
                                className="poc-source-chip"
                                key={source.title}
                              >
                                {source.sectionHeader}: {source.title}
                              </span>
                            ))}
                          </div>
                        </div>
                      </SpaceBetween>
                    </Container>
                  </div>
                )}
              </SpaceBetween>
            </Container>

            <Container
              header={
                <Header
                  variant="h2"
                  description="Watch upload, conversion, indexing, and query events."
                >
                  Live activity
                </Header>
              }
            >
              <div className="poc-activity-list" aria-live="polite">
                <SpaceBetween size="s">
                  {(status?.events ?? []).map((event) => (
                    <div className="poc-activity-item" key={event.id}>
                      <StatusIndicator
                        type={
                          event.kind === "failed" ||
                          event.kind === "query_failed"
                            ? "error"
                            : event.kind === "complete" ||
                                event.kind === "query_completed"
                              ? "success"
                              : "in-progress"
                        }
                      >
                        {event.message}
                      </StatusIndicator>
                      <span>
                        {new Date(event.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                  {!status?.events.length && (
                    <Box color="text-body-secondary">
                      No activity yet. Load a dataset to begin.
                    </Box>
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

          <details
            className="poc-architecture"
            onToggle={(event) => {
              if (event.currentTarget.open) setArchitectureLoaded(true);
            }}
          >
            <summary>
              <span>Architecture &amp; data flow</span>
              <small>
                Explore the local pipeline and the full COA architecture stage
                by stage
              </small>
            </summary>
            {architectureLoaded && (
              <Suspense
                fallback={
                  <Box color="text-body-secondary">
                    Loading architecture diagrams…
                  </Box>
                }
              >
                <LocalPocArchitecture />
              </Suspense>
            )}
          </details>

          <Container
            header={
              <Header
                variant="h2"
                description="Browse the latest records and generated Markdown documents."
              >
                Dataset details
              </Header>
            }
          >
            <div className="poc-dataset-browser">
              <div
                className="poc-dataset-switcher"
                role="group"
                aria-label="Choose a dataset table"
              >
                <button
                  type="button"
                  aria-pressed={datasetView === "records"}
                  onClick={() => setDatasetView("records")}
                >
                  Records <span>{records.length}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={datasetView === "documents"}
                  onClick={() => setDatasetView("documents")}
                >
                  Documents <span>{documents.length}</span>
                </button>
              </div>
              {datasetView === "records" ? (
                <Table
                  contentDensity="compact"
                  items={records}
                  empty="No structured records yet. Load a dataset to begin."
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
              ) : (
                <Table
                  contentDensity="compact"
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
                    {
                      id: "title",
                      header: "Document",
                      cell: (item) => item.title,
                    },
                    {
                      id: "excerpt",
                      header: "Preview",
                      cell: (item) => item.excerpt,
                    },
                  ]}
                  trackBy="id"
                />
              )}
            </div>
          </Container>

          <footer className="poc-footer">
            <span>Built for local workflow demos.</span>
            <span>
              Dataset:{" "}
              <a
                href="https://github.com/abachaa/MTS-Dialog"
                target="_blank"
                rel="noreferrer"
              >
                MTS-Dialog
              </a>{" "}
              ·{" "}
              <a href="https://github.com/kaalamwatches/context-ontology-accelerator/blob/main/poc/README.md">
                Setup guide
              </a>
            </span>
          </footer>
        </SpaceBetween>
      </div>
    </main>
  );
}

export { LocalPocApp };
