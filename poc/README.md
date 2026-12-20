# Local POC setup guide

This guide sets up the local proof of concept (POC) alongside the full AWS
deployment. It demonstrates CSV ingestion, document conversion, local search,
and querying with a locally hosted Ollama model. It does not need an AWS account,
cloud credentials, AWS resources, or a hosted/paid model API.

> **Scope:** this is a single-user development demo for a trusted local machine,
> not a production deployment. It does not reproduce every AWS service,
> security control, scaling behavior, or ontology feature.

## Contents

- [What the POC does](#what-the-poc-does)
- [Data flow and architecture](#data-flow-and-architecture)
- [Requirements](#requirements)
- [Windows setup](#windows-setup)
- [Start the POC](#start-the-poc)
- [Choose and prepare a dataset](#choose-and-prepare-a-dataset)
- [Run an ingestion and query](#run-an-ingestion-and-query)
- [Data, API, and model configuration](#data-api-and-model-configuration)
- [Stop, preserve, or reset local data](#stop-preserve-or-reset-local-data)
- [Troubleshooting](#troubleshooting)
- [AWS service substitutions and limitations](#aws-service-substitutions-and-limitations)
- [Dataset attribution and safety](#dataset-attribution-and-safety)
- [Tests and build checks](#tests-and-build-checks)

## What the POC does

The local workflow is:

1. Download the official MTS-Dialog test CSV using the UI, or upload one
   compatible CSV from your computer.
2. Validate each CSV row and create a local structured record.
3. Convert the row's note section and dialogue into a Markdown document.
4. Save records and job/activity state in SQLite; index document text with SQLite
   FTS5.
5. Retrieve matching documents and ask Ollama to answer from those excerpts.
6. Show ingestion progress, indexed counts, query activity, records, documents,
   and a lineage graph in the browser.

The interactive graph shows stored source/job → record → section/document
lineage. It supports pan, zoom, a minimap, and click-to-inspect details. It is
**not** a graph of clinical entities or relationships inferred from the text.
The graph and record/document tables show the latest 30 records/documents
returned by the local API; the graph lets you show the latest 6, 12, or all 30
available items.

Search uses SQLite FTS5 keyword matching, not vector embeddings or semantic
search. It retrieves up to five matching documents. The local model receives
those excerpts and is instructed not to diagnose or provide treatment
guidance.

## Data flow and architecture

The standalone dashboard includes an **Architecture & data flow** panel. Its
**Local POC flow** view shows the actual CSV ingestion and question-answering
paths in this demo. Select a stage to see its responsibilities and key
implementation details. The **Full COA architecture** view is a reference for
the AWS product; it is not provisioned or called by the local POC.

### Local POC data flow

```mermaid
flowchart LR
    user[Demo user]
    csv[Local CSV file]
    sample[Public MTS-Dialog sample]
    ui[React dashboard<br/>127.0.0.1:5176]
    api[Local Python API<br/>127.0.0.1:8008]
    worker[Background ingestion worker]
    db[(SQLite<br/>records, jobs, events)]
    docs[Generated Markdown files]
    fts[(SQLite FTS5 index)]
    ollama[Local Ollama model]
    graph[Browser lineage graph]

    user -->|selects| csv
    csv -->|upload| ui
    ui -->|POST /api/upload| api
    user -->|requests sample| ui
    ui -->|POST /api/sample| api
    api -->|downloads at run time| sample
    sample --> api
    api -->|queues job| worker
    worker -->|records and progress| db
    worker -->|converts row to Markdown| docs
    worker -->|indexes document text| fts

    ui -.->|polls status, records, documents| api
    db -.->|records, documents, job state| api
    api -.->|dashboard updates| ui
    ui -->|renders API-supplied lineage| graph

    user -->|asks a question| ui
    ui -->|POST /api/query| api
    api -->|keyword search, up to 5 documents| fts
    fts -->|matched excerpts| api
    api -->|local inference| ollama
    ollama -->|answer| api
    api -->|answer and source titles| ui
```

### Local workflow stages

| Stage | What happens | Output / boundary |
| --- | --- | --- |
| 1. Select source | Upload one CSV from the browser, or ask the API to download the pinned public MTS-Dialog test sample. | CSV content is sent to the loopback API; the sample is fetched by the API at request time. |
| 2. Validate and queue | The API checks the required columns and row/size limits, records an event, and starts a background job. | Invalid inputs return an error; accepted rows are processed by one in-process worker. |
| 3. Convert | Each accepted row becomes a structured record and a Markdown document built from its note section and dialogue. | Records and job/event state go to SQLite; Markdown files go to the local documents directory. |
| 4. Index | The generated document title and content are added to SQLite FTS5. | The dashboard reports job progress and indexed-document totals. |
| 5. Retrieve | A question is matched lexically against FTS5; up to five documents and bounded excerpts are selected. | No matching documents results in an explicit no-match response. |
| 6. Answer | The API sends retrieved excerpts to Ollama running locally and returns the answer with source titles. | No hosted model API is used; inference depends on the local model being available. |
| 7. Explore | The UI polls status and displays records, documents, activity, and a lineage graph. | The graph is derived from stored source/job/record/document relationships; it is not a clinical knowledge graph. |

### Full COA platform architecture

The full product has independent structured and unstructured scanning
pipelines, plus ontology/model induction, metrics, and query serving.
The detailed AWS service flows and numbered diagram are maintained in the
[full architecture guide](../external-docs/content/architecture.md); the
[architecture diagram](../external-docs/public/architecture.png) can also be
opened directly. Those AWS services are **not** required or used by this local
POC. The table in
[AWS service substitutions and limitations](#aws-service-substitutions-and-limitations)
explains what the POC uses instead and what is not reproduced.

## Requirements

### Docker Compose setup (recommended)

- Windows 10/11 with Docker Desktop running (or another Docker Engine with
  Docker Compose v2).
- Node.js **24.24.0 or newer**, npm, and pnpm **10.34.5**.
- Internet access on first use to pull the containers, the Ollama model, and/or
  the MTS-Dialog sample.

Python is not required for this route: the API runs in a Python 3.12 container.
Java, Gradle, Maven, AWS credentials, and CDK setup are not required for the
standalone POC.

Check the installed tools from PowerShell:

```powershell
node --version
npm --version
pnpm --version
docker compose version
```

### Existing Windows Ollama setup (alternative)

If Ollama is already installed and running on Windows, you can run the API
directly on the host instead of starting the Compose API and Ollama containers.
This option requires Python 3.12 and an Ollama model installed on the host.
Node.js/npm/pnpm are still needed for the browser UI.

Do not run both API options on the same port at the same time.

## Windows setup

Run these commands from the repository root in PowerShell. If this repository
has not been cloned yet, clone it first using the URL supplied for your project.

Install the repository-pinned pnpm version if `pnpm` is not recognized:

```powershell
npm install --global pnpm@10.34.5
```

Close and reopen PowerShell, then verify the version:

```powershell
pnpm --version
```

It should print `10.34.5`. If PowerShell still cannot find `pnpm`, check npm's
global executable directory with `npm prefix --global`, add the appropriate npm
global directory to your Windows `PATH`, and reopen the terminal.

Install the web-app workspace dependencies once:

```powershell
pnpm install --filter coa-web-app... --frozen-lockfile
```

## Start the POC

### Option A: API and Ollama in Docker (recommended)

Use three PowerShell terminals, all opened at the repository root.

**Terminal 1 — start the API and Ollama containers:**

```powershell
docker compose -f .\poc\docker-compose.yml up --build -d
```

**Terminal 2 — download the default model into the Ollama container:**

```powershell
docker compose -f .\poc\docker-compose.yml exec ollama ollama pull qwen3-vl:4b-instruct
docker compose -f .\poc\docker-compose.yml exec ollama ollama list
```

The pull can take time and disk space. Wait for it to finish. The API can start
before the model is downloaded; the UI will show that the model is not ready
until the pull completes.

**Terminal 3 — start the browser UI:**

```powershell
pnpm --filter coa-web-app poc
```

Open <http://127.0.0.1:5176/local-poc.html>. The standalone page uses the local
API at <http://127.0.0.1:8008/api/health>. Check the API from another terminal:

```powershell
curl.exe http://127.0.0.1:8008/api/health
curl.exe http://127.0.0.1:8008/api/status
```

The health response should include `"status":"ok"`. The status response includes
record/document/query totals, recent jobs and events, and Ollama availability.
Both published Docker ports are bound to loopback (`127.0.0.1`); the UI and API
are intended to be used on this machine.

### Option B: use Ollama already installed on Windows

Make sure the Windows Ollama service is running, then download the default model
if it is not installed:

```powershell
ollama pull qwen3-vl:4b-instruct
ollama list
```

In a separate PowerShell terminal at the repository root, start the API:

```powershell
python --version
python .\poc\api\server.py
```

The API listens on `127.0.0.1:8008` by default. In a third terminal, start the
UI with `pnpm --filter coa-web-app poc` and open
<http://127.0.0.1:5176/local-poc.html>.

The API uses Python's standard library and needs no extra Python packages. To
use a different model already installed in Ollama, set the model before
starting the API:

```powershell
$env:OLLAMA_MODEL = "your-installed-model:tag"
python .\poc\api\server.py
```

When using Docker Compose, set the model in the same terminal before starting or
recreating the API container, then pull the same tag:

```powershell
$env:OLLAMA_MODEL = "your-installed-model:tag"
docker compose -f .\poc\docker-compose.yml up --build -d
docker compose -f .\poc\docker-compose.yml exec ollama ollama pull $env:OLLAMA_MODEL
```

Review the model's own license and resource requirements. Model availability,
download size, memory use, and response speed depend on the chosen model and
computer.

## Choose and prepare a dataset

### Official MTS-Dialog test data

The easiest option is the **Download MTS-Dialog test sample** button in the UI.
When clicked, the local API downloads the official 200-row test CSV from a
pinned MTS-Dialog repository revision and immediately queues it for ingestion.
This requires internet access at the time you click the button. The CSV is not
bundled in this repository.

You can also download the file yourself from the
[MTS-Dialog repository](https://github.com/abachaa/MTS-Dialog). The UI button
uses this exact
[test CSV at the pinned revision](https://raw.githubusercontent.com/abachaa/MTS-Dialog/3ff0801933608d6f570468c13125125fb5cabdea/Main-Dataset/MTS-Dialog-TestSet-1-MEDIQA-Chat-2023.csv).
After downloading, select that **single CSV file** with **Upload CSV**. Do not
select the extracted dataset folder.

The repository also contains a training CSV. It can be uploaded only if it
meets the POC's size and row limits described below. The `Correlation-Study`
files use a different schema and are not accepted by this importer.

### Synthetic upload test (no clinical data)

For a simple end-to-end upload check, select
[`poc/sample-data/upload-test.csv`](sample-data/upload-test.csv). It contains
three synthetic rows about lost-and-found items and is not real patient data.
For example, after it finishes indexing, ask **“What color was the umbrella?”**

### CSV format and limits

The importer accepts one UTF-8 CSV file at a time. Header matching is
case-insensitive; extra columns are ignored. These four columns are required:

| Column           | Purpose                                                 |
| ---------------- | ------------------------------------------------------- |
| `ID`             | Source row identifier; must not be empty.               |
| `section_header` | Name of the note section; must not be empty.            |
| `section_text`   | Note text used to create the Markdown document.         |
| `dialogue`       | Conversation text used to create the Markdown document. |

Current validation limits:

- Maximum file size: **5 MB**.
- Maximum number of non-empty data rows: **5,000**.
- Maximum length of either `section_text` or `dialogue`: **50,000 characters
  per row**.
- Completely blank rows are skipped; every other row needs an ID and section
  header.

If validation fails, the UI displays the API error. Correct the CSV and upload
it again. Each upload or sample-button click creates a new ingestion job; it
does not replace or deduplicate previously ingested rows.

## Run an ingestion and query

1. Confirm the UI is open and the API health check responds.
2. Click **Download MTS-Dialog test sample**, or click **Upload CSV** and select
   one supported CSV file.
3. Watch **Live activity** and the job status. The job progresses through
   conversion and indexing; wait until it reports completion before querying.
4. Confirm the structured-record and indexed-document totals increase.
5. Ask a question whose keywords occur in the uploaded content, then click
   **Retrieve and ask**. The answer includes the retrieved document titles used
   as sources.
6. Explore the data graph and the record/document tables. Click a graph node to
   inspect its details; use the graph controls to pan, zoom, or fit the graph.

Example questions for MTS-Dialog are dataset-analysis questions such as
**“Which note sections are present in the retrieved sample?”** For the synthetic
CSV, use the umbrella question above. Search is lexical: if no indexed excerpts
match the query terms, the UI reports that no documents matched.

The official test CSV has 200 rows, so a fresh database should eventually show
200 records and 200 indexed documents after a successful import. `/api/status`
reports totals across all jobs; `/api/records` and `/api/documents` expose only
the latest 30 for the tables and graph.

## Data, API, and model configuration

### Local storage

With Docker Compose, SQLite and generated Markdown files are stored in the
`poc-data` named volume; Ollama model files are stored separately in the
`ollama-data` named volume. The data survives a normal `docker compose down`.

When running the API directly on Windows, its default data directory is
`poc\data` in the repository. It creates `poc.sqlite3` and a `documents`
directory there. You can set `POC_DATA_DIR` before starting the API to use a
different local directory.

The API creates its SQLite tables when it starts. Restart the API after changing
the code; do not delete the database as the first response to an API error.

### API routes

| Method | Route            | Purpose                                              |
| ------ | ---------------- | ---------------------------------------------------- |
| `GET`  | `/api/health`    | API/database check and Ollama model status.          |
| `GET`  | `/api/status`    | Counts, recent jobs/events, and model status.        |
| `GET`  | `/api/records`   | Latest 30 structured records.                        |
| `GET`  | `/api/documents` | Latest 30 generated/indexed documents.               |
| `POST` | `/api/sample`    | Download and queue the official MTS-Dialog test CSV. |
| `POST` | `/api/upload`    | Validate and queue a CSV upload.                     |
| `POST` | `/api/query`     | Search indexed text and ask the local model.         |

### Environment and network boundary

The standard Compose configuration uses:

| Setting           | Default                                                                | Description                                              |
| ----------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| `OLLAMA_MODEL`    | `qwen3-vl:4b-instruct`                                                 | Model tag passed to Ollama for local inference.          |
| `OLLAMA_BASE_URL` | `http://ollama:11434` in Compose; `http://127.0.0.1:11434` on the host | Local Ollama endpoint.                                   |
| `POC_DATA_DIR`    | `/app/data` in Compose; `poc\data` on the host                         | Directory for the SQLite database and Markdown files.    |
| `POC_HOST`        | `0.0.0.0` inside the API container; `127.0.0.1` on the host            | API bind address. Compose publishes it only on loopback. |
| `POC_PORT`        | `8008`                                                                 | API port.                                                |

Do not point `OLLAMA_BASE_URL` at a hosted service. The API explicitly permits
only local loopback Ollama addresses and the Compose service named `ollama`.
Dataset/model downloads need internet access, but query excerpts are sent to the
local Ollama service, not a hosted model endpoint.

## Stop, preserve, or reset local data

Stop the UI with **Ctrl+C** in its terminal. Stop the Compose services from the
repository root:

```powershell
docker compose -f .\poc\docker-compose.yml down
```

This stops and removes the containers but **preserves** both named volumes.
Start them again with the `up` command when you want to continue.

To erase all POC data **and** the downloaded Ollama model, run:

```powershell
docker compose -f .\poc\docker-compose.yml down --volumes
```

This is destructive: the dataset database, generated documents, and model
weights in the Compose volumes will be deleted. The model must be downloaded
again before querying. For the direct-Windows API, stop the Python process and
back up or remove its configured `POC_DATA_DIR` yourself.

## Troubleshooting

### `pnpm` is not recognized

Install the pinned version with `npm install --global pnpm@10.34.5`, close and
reopen PowerShell, then run `pnpm --version`. If it still fails, check whether
npm's global executable directory is on `PATH` using `npm prefix --global`.

### Docker is unavailable or the API port is already in use

Start Docker Desktop and verify `docker compose version`. If Compose reports
that port `8008` or `11434` is already allocated, stop the process/container
using that port before starting this POC. Do not start the direct-Windows API at
the same time as the Compose API.

### The UI says Ollama is not ready or the model is missing

For Compose, check the container and model:

```powershell
docker compose -f .\poc\docker-compose.yml ps
docker compose -f .\poc\docker-compose.yml logs --tail=100 ollama
docker compose -f .\poc\docker-compose.yml exec ollama ollama list
```

If the model is absent, pull it with:

```powershell
docker compose -f .\poc\docker-compose.yml exec ollama ollama pull qwen3-vl:4b-instruct
```

For a host Ollama installation, run `ollama list` and
`ollama pull qwen3-vl:4b-instruct`. Data ingestion and indexing can complete
while the model is downloading; asking questions requires the selected model
to be available.

### The page reports `no such table: records` or `no such table: documents`

First verify that the browser is reaching the current API:

```powershell
curl.exe http://127.0.0.1:8008/api/health
curl.exe http://127.0.0.1:8008/api/status
```

Restart the API so its startup schema initialization runs. For Compose, rebuild
and recreate the API container:

```powershell
docker compose -f .\poc\docker-compose.yml logs --tail=100 api
docker compose -f .\poc\docker-compose.yml up --build -d api
```

For the direct-Windows API, stop the old Python process with **Ctrl+C** and run
`python .\poc\api\server.py` again. Confirm the health/status responses before
reloading the browser. Deleting the data volume is not normally required.

### The CSV upload is rejected

Select one `.csv` file, not a folder or archive. Check the four required column
names, UTF-8 encoding, the 5 MB/5,000-row limits, and the per-field character
limit. Use the three-row synthetic file to check the upload path without
clinical data. Do not upload a `Correlation-Study` CSV; its schema is different.

### There are records, but a query says nothing matched

Wait until indexing finishes, then use a question containing words that occur
in the document. The POC uses lexical SQLite FTS5 matching and does not search
for synonyms or infer semantic similarity. Check the indexed-document count and
the generated document preview before retrying.

## AWS service substitutions and limitations

These are local POC substitutes, not production-equivalent replacements:

| Deployed service/workflow                                                                    | Local POC substitute                     | Limitation                                                                  |
| -------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------- |
| API Gateway and Lambda                                                                       | Small Python standard-library HTTP API   | No managed security, scaling, or high availability.                         |
| SQS, Step Functions, ECS/Fargate                                                             | In-process background worker             | Single host; no durable distributed queue.                                  |
| S3                                                                                           | Local filesystem for generated Markdown  | No object-store durability, access policies, or lifecycle.                  |
| DynamoDB and DataZone metadata                                                               | SQLite records, jobs, and event tables   | No catalog, governance, or multi-user access.                               |
| OpenSearch Serverless                                                                        | SQLite FTS5                              | Lexical retrieval only; no vector/semantic search.                          |
| Bedrock                                                                                      | Ollama with a locally downloaded model   | Local model quality/performance differs; no hosted inference.               |
| Neptune                                                                                      | Not provisioned                          | No RDF ontology store or graph traversal.                                   |
| Cognito and Cedar authorization                                                              | No login; loopback-only single-user demo | Not suitable for shared or internet-facing use.                             |
| Glue, Lake Formation, Athena, Secrets Manager                                                | Not used                                 | No source federation, governed SQL, or credentials workflow.                |
| Textract                                                                                     | Not used; input is already text/CSV      | No OCR or scanned-document preprocessing.                                   |
| AgentCore Runtime                                                                            | Local API plus local Ollama              | No managed agent runtime or remote MCP deployment.                          |
| CloudWatch, ECR, CloudFront/Route 53, VPC/NAT, KMS, SSM, and other deployment infrastructure | Not provisioned                          | No managed monitoring, network controls, key management, or public hosting. |

Use the main AWS deployment for the complete product behavior. Its OpenSearch
Serverless collection and other managed resources may incur charges; an AWS
free-tier account does not make every service free.

## Dataset attribution and safety

MTS-Dialog is published at
<https://github.com/abachaa/MTS-Dialog>. The repository identifies it as a
collection of doctor-patient conversations and corresponding clinical notes,
attributes the work to Asma Ben Abacha, Wen-wai Yim, Yadan Fan, and Thomas Lin,
and states that it is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
Cite the paper:

> Asma Ben Abacha, Wen-wai Yim, Yadan Fan, and Thomas Lin. “An Empirical Study
> of Clinical Note Generation from Doctor-Patient Encounters.” EACL 2023.
> <https://aclanthology.org/2023.eacl-main.168>

The sample button downloads the repository's 200-row
`MTS-Dialog-TestSet-1-MEDIQA-Chat-2023.csv` at run time from pinned repository
revision [`3ff0801`](https://github.com/abachaa/MTS-Dialog/commit/3ff0801933608d6f570468c13125125fb5cabdea);
the source data is not bundled here. The POC transformation creates SQLite rows
and Markdown documents from each source row; this is a modified version for
attribution purposes.

The dataset contains clinical narratives and demographic/diagnostic details.
Do not upload them to hosted models or public services. The UI warns that this
is a software workflow demonstration only, not a medical device, clinical
decision-support system, or source of medical advice. Follow applicable
organizational and legal requirements before using any health-related data.

## Tests and build checks

Run the API unit tests from the repository root:

```powershell
python -m unittest discover -s poc/api -p "test_*.py" -v
```

Build the standalone POC UI without the AWS app's generated API clients:

```powershell
pnpm --filter coa-web-app poc:build
```

The main web-app build (`pnpm --filter coa-web-app build`) also checks the
generated Smithy client packages and is not required to run the local POC.
