# Local POC

This is a deliberately small, local-only demonstration path alongside the AWS
deployment. It uses the repository's existing React and Cloudscape dependencies
for the dashboard, but does not require the AWS platform, an AWS account, cloud
credentials, or a paid model API.

## What it demonstrates

1. Download the official MTS-Dialog test CSV or upload a compatible CSV.
2. Convert each source row into a local SQLite record and a Markdown document.
3. Index the Markdown content using SQLite FTS5 and monitor conversion/indexing
   progress and query events in the UI.
4. Retrieve relevant local documents and ask a locally hosted Ollama model to
   answer using those excerpts.

The dashboard's interactive data graph shows source/job, record, section, and
Markdown-document lineage with pan, zoom, minimap, and node details. These edges
reflect stored ingestion relationships; the POC does not infer a medical
knowledge graph from note text.

The importer expects `ID`, `section_header`, `section_text`, and `dialogue`
columns (case-insensitive). Uploads are limited to 5 MB, 5,000 rows, and 50,000
characters per dialogue or note section. Upload one CSV file at a time, not the
extracted dataset folder. For example, choose
`Main-Dataset/MTS-Dialog-TestSet-1-MEDIQA-Chat-2023.csv` or
`Main-Dataset/MTS-Dialog-TrainingSet.csv`; the `Correlation-Study` CSV files
have a different schema and are not accepted by this importer. The local API
binds to loopback by default; the Compose configuration binds its published
ports to `127.0.0.1`. Use only on a trusted local machine.

For an upload smoke test without real clinical data, select
`poc/sample-data/upload-test.csv` in the UI. It contains three synthetic rows.

## Run it

Prerequisites: Docker with Compose, Node.js/npm, and pnpm.

### Windows first-time setup

If `pnpm` is not recognized in Command Prompt, install the version pinned by
this repository:

```cmd
npm install --global pnpm@10.34.5
```

Close and reopen the terminal, then from the repository root install the
web-app workspace dependencies once:

```cmd
pnpm --version
pnpm install --filter coa-web-app... --frozen-lockfile
```

`pnpm --version` should print `10.34.5`. If it still is not recognized, npm's
global executable directory is missing from `PATH`; open a new terminal or add
the directory printed by `npm prefix --global` to `PATH`.

### Start the POC

From the repository root:

```powershell
docker compose -f poc/docker-compose.yml up --build -d
docker compose -f poc/docker-compose.yml exec ollama ollama pull qwen3-vl:4b-instruct
pnpm --filter coa-web-app poc
```

Open <http://127.0.0.1:5176/local-poc.html>. The local dashboard API is at
<http://127.0.0.1:8008/api/health>. The POC defaults to
`qwen3-vl:4b-instruct`; set `OLLAMA_MODEL` to another locally installed model
tag if needed. Model download size and inference speed depend on the machine.
The first Compose run needs internet access to pull the container/model and the
sample dataset. Subsequent processing and model calls are local.

If Ollama is already installed on Windows, the API can instead connect directly
to its default `http://127.0.0.1:11434` endpoint. From the repository root,
start it in a separate terminal with:

```powershell
python poc\api\server.py
```

Set `OLLAMA_MODEL` before starting the API if you want to use a different model
tag.

To build just the standalone POC UI bundle without the AWS app's generated API
clients:

```powershell
pnpm --filter coa-web-app poc:build
```

To stop the services:

```powershell
docker compose -f poc/docker-compose.yml down
```

Data is retained in named Docker volumes. Remove the `poc-data` and
`ollama-data` volumes explicitly if you want to delete that local data and model.

## AWS service substitutions and scope

This is a functional workflow slice, not a local clone of every AWS-backed
service. These are POC substitutions, not production equivalents:

| Deployed service/workflow | Local POC substitute | POC limitation |
| --- | --- | --- |
| API Gateway and Lambda | Small Python standard-library HTTP API | No managed API security, scaling, or HA |
| SQS, Step Functions, ECS/Fargate | In-process background worker | Single host; no durable distributed queue |
| S3 | Local filesystem for generated Markdown | No object-store durability, access policies, or lifecycle |
| DynamoDB and DataZone metadata | SQLite records, jobs, and event tables | No DataZone catalog, governance, or multi-user access |
| OpenSearch Serverless | SQLite FTS5 | Lexical retrieval only; not vector/semantic search |
| Bedrock | Ollama with `qwen3-vl:4b-instruct` by default | Local model quality/performance differs; no hosted inference |
| Neptune | Not provisioned; source notes remain ordinary records/documents | No RDF ontology store or graph traversal |
| Cognito and Cedar authorization | No login; loopback-only single-user demo | Not suitable for shared or internet-facing use |
| Glue, Lake Formation, Athena, Secrets Manager | Not used | No source federation, governed SQL, or credentials workflow |
| Textract | Not used; the sample is already text/CSV | No OCR or scanned-document preprocessing |
| AgentCore Runtime | Local API plus local Ollama | No managed agent runtime or remote MCP deployment |
| CloudWatch, ECR, CloudFront/Route 53, VPC/NAT, KMS, SSM, and other deployment infrastructure | Not provisioned; host logs, local containers, and loopback URLs | No managed monitoring, network controls, key management, or public hosting |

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
and Markdown documents from each source row; this change is a modified version
for attribution purposes. The transformed records and documents stay in local
Docker storage. The dataset
contains clinical narratives and demographic/diagnostic details: do not upload
them to hosted models or public services. This software demo is not a medical
device, clinical decision-support system, or source of medical advice. Follow
applicable organizational and legal requirements before using any health-related
data.

## Verification

Run the API unit tests with:

```powershell
python -m unittest discover -s poc/api -p "test_*.py" -v
```

Build the main web package with:

```powershell
pnpm --filter coa-web-app build
```

The main web build requires the generated Smithy client packages. For this
standalone page, `pnpm --filter coa-web-app poc:build` is the focused bundle
check above.
