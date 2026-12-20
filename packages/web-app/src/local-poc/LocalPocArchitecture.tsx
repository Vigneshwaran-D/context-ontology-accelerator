import { useState } from "react";
import fullPlatformArchitecture from "../../../../external-docs/public/architecture.png";

interface ArchitectureStage {
  id: string;
  title: string;
  short: string;
  summary: string;
  details: string[];
}

interface FlowLaneProps {
  title: string;
  description: string;
  stages: ArchitectureStage[];
  selectedStageId: string;
  onSelect: (stageId: string) => void;
}

const LOCAL_INGESTION_STAGES: ArchitectureStage[] = [
  {
    id: "local-source",
    title: "CSV source",
    short: "Upload or sample",
    summary: "A single CSV enters the local workflow.",
    details: [
      "Choose one UTF-8 CSV in the browser, or click the sample action.",
      "The sample action asks the local API to download the pinned public MTS-Dialog test CSV.",
      "The importer requires ID, section_header, section_text, and dialogue; uploads are limited to 5 MB and 5,000 rows.",
    ],
  },
  {
    id: "local-ui",
    title: "POC web UI",
    short: "React + Cloudscape",
    summary: "The browser uploads data and displays live job state.",
    details: [
      "The standalone Vite UI runs at 127.0.0.1:5176 and proxies API requests to port 8008.",
      "It sends the selected CSV text to the local API and polls status, records, and documents every 1.5 seconds.",
      "The dashboard surfaces counts, errors, activity, graph lineage, query answers, and sources.",
    ],
  },
  {
    id: "local-api",
    title: "Local API",
    short: "Python · port 8008",
    summary: "The standard-library API validates requests and creates jobs.",
    details: [
      "The API runs on loopback by default; Compose publishes the API only on 127.0.0.1.",
      "It validates the CSV schema and limits, records an upload event, and starts an in-process background worker.",
      "It also serves health/status reads and handles local search-and-model queries.",
    ],
  },
  {
    id: "local-worker",
    title: "Convert and index",
    short: "Background worker",
    summary: "Each accepted row becomes a record and a Markdown document.",
    details: [
      "The worker advances the job through conversion and indexing and records progress events.",
      "It writes each source row into SQLite and generates Markdown from the note section and dialogue.",
      "This POC uses one local worker thread, not a durable distributed queue.",
    ],
  },
  {
    id: "local-storage",
    title: "Local storage",
    short: "SQLite + Markdown",
    summary:
      "Structured records, jobs, events, and generated files stay local.",
    details: [
      "SQLite stores jobs, ingestion events, records, document metadata, and the full-text index.",
      "Generated Markdown files are written to the local documents directory.",
      "Compose stores data in the poc-data volume; the Windows-host API defaults to poc\\data.",
    ],
  },
  {
    id: "local-index",
    title: "Search index",
    short: "SQLite FTS5",
    summary: "Document title and content are indexed for lexical retrieval.",
    details: [
      "FTS5 searches words in the question and returns up to five matching documents.",
      "This POC does not create embeddings or perform semantic/vector search.",
      "The graph represents stored lineage; it does not infer clinical entities or relationships.",
    ],
  },
];

const LOCAL_QUERY_STAGES: ArchitectureStage[] = [
  {
    id: "query-ui",
    title: "Question",
    short: "Dashboard input",
    summary: "The user asks about content already ingested and indexed.",
    details: [
      "Suggested prompts help demonstrate the search and answer path.",
      "The API accepts questions up to 1,000 characters.",
      "The query is sent to the local POC API, not to a hosted model endpoint.",
    ],
  },
  {
    id: "query-api",
    title: "Query API",
    short: "POST /api/query",
    summary: "The API searches the local index before calling Ollama.",
    details: [
      "The API records a query-started event and performs an FTS5 search.",
      "If no excerpts match, it returns an explicit no-match message instead of asking the model.",
      "Only the retrieved excerpts are included as model context.",
    ],
  },
  {
    id: "query-retrieval",
    title: "Retrieve",
    short: "Top matching docs",
    summary: "FTS5 selects the most relevant lexical matches.",
    details: [
      "The current implementation retrieves at most five matching documents.",
      "Each retrieved document is included with its title and a bounded content excerpt.",
      "The response carries source titles and section names back to the UI.",
    ],
  },
  {
    id: "query-model",
    title: "Local inference",
    short: "Ollama",
    summary: "Ollama answers from the retrieved excerpts on this machine.",
    details: [
      "The default model is qwen3-vl:4b-instruct; OLLAMA_MODEL can select another installed local model.",
      "The API only permits loopback Ollama or the Compose service named ollama.",
      "The system prompt limits answers to retrieved context and prohibits diagnosis or treatment advice.",
    ],
  },
  {
    id: "query-answer",
    title: "Answer + sources",
    short: "Back to the UI",
    summary:
      "The answer and its retrieved source documents appear in the dashboard.",
    details: [
      "The UI displays the model answer alongside source-title chips.",
      "The query is recorded in live activity and the dashboard totals.",
      "Internet is used for first-time container/model pulls and the public sample download, not for model inference.",
    ],
  },
];

const PLATFORM_SCAN_STAGES: ArchitectureStage[] = [
  {
    id: "platform-structured",
    title: "1 · Structured scan",
    short: "Sources → catalog",
    summary: "Discover and enrich structured source schemas.",
    details: [
      "Sources can include Glue, JDBC, Databricks, and custom Athena connectors.",
      "Sources API requests enter SQS and Step Functions; discovery reads schemas and writes metadata to DataZone.",
      "JDBC federation provisions Glue/Lake Formation/Athena access; ECS and Bedrock enrich metadata for steward review.",
      "Approved tables become candidates for ontology induction and query serving.",
    ],
  },
  {
    id: "platform-unstructured",
    title: "2 · Unstructured scan",
    short: "Documents → graph + vectors",
    summary: "Extract document text and build search indexes.",
    details: [
      "Documents are uploaded to S3 or registered from an S3 source; SQS and Step Functions orchestrate ingestion.",
      "Fargate preprocessing extracts PDF, Word, Markdown, and text; scanned PDFs use Textract or a configured vision model.",
      "GraphRAG uses Bedrock for entities and relationships and an embedding model for vectors.",
      "The pipeline writes a lexical knowledge graph to Neptune and vector indexes to OpenSearch Serverless.",
    ],
  },
];

const PLATFORM_SEMANTIC_STAGES: ArchitectureStage[] = [
  {
    id: "platform-model",
    title: "3 · Model",
    short: "Ontology induction",
    summary: "Propose, review, and deploy a governed ontology version.",
    details: [
      "The Ontology Engine reads approved DataZone metadata and can ground concepts against existing ontologies.",
      "It creates an OWL 2 proposal and R2RML mappings; proposals are stored in DynamoDB and S3.",
      "After steward approval, a version is deployed to Neptune, OpenSearch, and the Ontop virtual knowledge graph.",
    ],
  },
  {
    id: "platform-metrics",
    title: "4 · Metrics",
    short: "Validate + publish",
    summary: "Author reusable calculations and make them available to Serve.",
    details: [
      "Stewards author metrics with definitions, SQL, source tables, and optional units or ontology concepts.",
      "The Metric Service runs validation checks before publication.",
      "Published metric classes are stored in Neptune and their embeddings are indexed in OpenSearch for retrieval.",
    ],
  },
  {
    id: "platform-serve",
    title: "5 · Serve",
    short: "Resolve questions",
    summary: "Authenticate, authorize, resolve, and answer queries.",
    details: [
      "The Playground uses SSE, the REST API uses API Gateway/Lambda, and agents connect through MCP; requests carry JWT identity.",
      "AgentCore Context Manager resolves Tier 1 metrics, Tier 2 structured SQL/SPARQL, or Tier 3 graph/vector retrieval and LLM synthesis.",
      "Cedar checks namespace permissions and a SQL firewall constrains generated SQL; the executor uses JDBC or Athena.",
      "This full AWS workflow is a reference architecture and is not provisioned by the local POC.",
    ],
  },
];

function FlowLane({
  title,
  description,
  stages,
  selectedStageId,
  onSelect,
}: FlowLaneProps) {
  return (
    <section className="poc-architecture-lane">
      <div className="poc-architecture-lane__heading">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <div className="poc-architecture-flow">
        {stages.map((stage, index) => (
          <div className="poc-architecture-flow__item" key={stage.id}>
            <button
              aria-pressed={selectedStageId === stage.id}
              className={`poc-architecture-node ${selectedStageId === stage.id ? "is-selected" : ""}`}
              onClick={() => onSelect(stage.id)}
              type="button"
            >
              <span className="poc-architecture-node__step">
                {String(index + 1).padStart(2, "0")}
              </span>
              <strong>{stage.title}</strong>
              <span>{stage.short}</span>
            </button>
            {index < stages.length - 1 && (
              <span aria-hidden="true" className="poc-architecture-arrow">
                →
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function StageDetails({ stage }: { stage: ArchitectureStage }) {
  return (
    <section
      aria-live="polite"
      className="poc-architecture-details"
      key={stage.id}
    >
      <div>
        <span className="poc-architecture-details__eyebrow">
          SELECTED STAGE
        </span>
        <h3>{stage.title}</h3>
        <p>{stage.summary}</p>
      </div>
      <ul>
        {stage.details.map((detail) => (
          <li key={detail}>{detail}</li>
        ))}
      </ul>
    </section>
  );
}

export function LocalPocArchitecture() {
  const [mode, setMode] = useState<"local" | "platform">("local");
  const [selectedStageId, setSelectedStageId] = useState("local-source");
  const localStages = [...LOCAL_INGESTION_STAGES, ...LOCAL_QUERY_STAGES];
  const platformStages = [...PLATFORM_SCAN_STAGES, ...PLATFORM_SEMANTIC_STAGES];
  const selectedStage = (mode === "local" ? localStages : platformStages).find(
    (stage) => stage.id === selectedStageId,
  );

  const selectMode = (nextMode: "local" | "platform") => {
    setMode(nextMode);
    setSelectedStageId(
      nextMode === "local" ? "local-source" : "platform-structured",
    );
  };

  return (
    <div className="poc-architecture__body">
      <div
        aria-label="Choose architecture diagram"
        className="poc-architecture-mode"
        role="group"
      >
        <button
          aria-pressed={mode === "local"}
          onClick={() => selectMode("local")}
          type="button"
        >
          Local POC flow
        </button>
        <button
          aria-pressed={mode === "platform"}
          onClick={() => selectMode("platform")}
          type="button"
        >
          Full COA architecture
        </button>
      </div>

      {mode === "local" ? (
        <>
          <div className="poc-architecture-callout">
            <strong>Local-only runtime</strong>
            <span>
              CSV processing, storage, search, and model inference stay on this
              machine. Internet is used only for the public sample and initial
              container/model downloads.
            </span>
          </div>
          <FlowLane
            title="Ingestion and indexing"
            description="A CSV is validated, converted, persisted, and indexed."
            stages={LOCAL_INGESTION_STAGES}
            selectedStageId={selectedStageId}
            onSelect={setSelectedStageId}
          />
          <FlowLane
            title="Retrieval and answer"
            description="A question searches the local index before Ollama generates an answer."
            stages={LOCAL_QUERY_STAGES}
            selectedStageId={selectedStageId}
            onSelect={setSelectedStageId}
          />
          {selectedStage && <StageDetails stage={selectedStage} />}
        </>
      ) : (
        <>
          <div className="poc-architecture-callout poc-architecture-callout--reference">
            <strong>Full AWS product reference</strong>
            <span>
              This architecture describes the deployed COA platform. The local
              POC does not create or call these AWS services.
            </span>
          </div>
          <figure className="poc-architecture-image">
            <a href={fullPlatformArchitecture} rel="noreferrer" target="_blank">
              <img
                alt="Context Ontology Accelerator AWS architecture: structured and unstructured scan, ontology induction, metrics, and serve query flows"
                loading="lazy"
                src={fullPlatformArchitecture}
              />
            </a>
            <figcaption>
              Click the diagram to open the full-size image. The{" "}
              <a
                href="https://github.com/kaalamwatches/context-ontology-accelerator/blob/main/external-docs/content/architecture.md"
                rel="noreferrer"
                target="_blank"
              >
                architecture guide
              </a>{" "}
              explains every numbered flow.
            </figcaption>
          </figure>
          <FlowLane
            title="Scan paths (independent inputs)"
            description="Structured and unstructured data are discovered and prepared through separate pipelines."
            stages={PLATFORM_SCAN_STAGES}
            selectedStageId={selectedStageId}
            onSelect={setSelectedStageId}
          />
          <FlowLane
            title="Semantic layer and query serving"
            description="Approved metadata, ontology versions, and metrics support governed question answering."
            stages={PLATFORM_SEMANTIC_STAGES}
            selectedStageId={selectedStageId}
            onSelect={setSelectedStageId}
          />
          {selectedStage && <StageDetails stage={selectedStage} />}
        </>
      )}
    </div>
  );
}
