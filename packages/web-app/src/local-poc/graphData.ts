import { MarkerType, type Edge, type Node } from "@xyflow/react";

export interface LocalGraphJob {
  id: string;
  filename: string;
  status: string;
  total_rows: number;
  processed_rows: number;
  indexed_rows: number;
}

export interface LocalGraphRecord {
  id: number;
  job_id?: string;
  source_id: string;
  section_header: string;
  section_text?: string;
  dialogue_preview?: string;
}

export interface LocalGraphDocument {
  id: number;
  record_id?: number;
  job_id?: string;
  title: string;
  source_id: string;
  section_header: string;
  excerpt: string;
}

export type LocalGraphNodeKind = "source" | "section" | "record" | "document";

export interface LocalGraphNodeData {
  label: string;
  kind: LocalGraphNodeKind;
  details: string[];
  [key: string]: unknown;
}

export type LocalGraphNode = Node<LocalGraphNodeData>;

export const LOCAL_GRAPH_COLORS: Record<
  LocalGraphNodeKind,
  { background: string; border: string }
> = {
  source: { background: "#fff7ed", border: "#c2410c" },
  section: { background: "#eff6ff", border: "#2563eb" },
  record: { background: "#f0fdf4", border: "#15803d" },
  document: { background: "#f5f3ff", border: "#6d28d9" },
};

const COLUMN_X = {
  source: 0,
  record: 300,
  section: 620,
  document: 950,
};

function sourceKey(sourceId: string, sectionHeader: string): string {
  return `${sourceId}\u0000${sectionHeader.trim().toLowerCase()}`;
}

function jobIdFor(record: LocalGraphRecord): string {
  return record.job_id || "legacy-source";
}

function createNode(
  id: string,
  label: string,
  kind: LocalGraphNodeKind,
  position: { x: number; y: number },
  details: string[],
): LocalGraphNode {
  const colors = LOCAL_GRAPH_COLORS[kind];
  return {
    id,
    type: "default",
    position,
    data: { label, kind, details },
    style: {
      width: kind === "document" ? 230 : 200,
      padding: 10,
      border: `1px solid ${colors.border}`,
      borderRadius: 8,
      background: colors.background,
      color: "#0f172a",
      fontSize: 12,
      fontWeight: 600,
      textAlign: "center",
      whiteSpace: "normal",
      boxShadow: "0 2px 6px rgba(15, 23, 42, 0.12)",
    },
  };
}

function createEdge(
  id: string,
  source: string,
  target: string,
  label: string,
): Edge {
  return {
    id,
    source,
    target,
    type: "smoothstep",
    label,
    markerEnd: { type: MarkerType.ArrowClosed, color: "#64748b" },
    style: { stroke: "#64748b", strokeWidth: 1.5 },
    labelStyle: { fill: "#475569", fontSize: 10 },
    labelBgStyle: { fill: "#ffffff", fillOpacity: 0.9 },
  };
}

export function buildLocalGraph(
  records: LocalGraphRecord[],
  documents: LocalGraphDocument[],
  jobs: LocalGraphJob[],
): { nodes: LocalGraphNode[]; edges: Edge[] } {
  const nodes: LocalGraphNode[] = [];
  const edges: Edge[] = [];
  const jobsById = new Map(jobs.map((job) => [job.id, job]));
  const documentsByRecordId = new Map<number, LocalGraphDocument>();
  const documentsBySourceKey = new Map<string, LocalGraphDocument[]>();
  const recordsBySourceKey = new Map<string, LocalGraphRecord[]>();
  for (const document of documents) {
    if (typeof document.record_id === "number") {
      documentsByRecordId.set(document.record_id, document);
      continue;
    }
    const key = sourceKey(document.source_id, document.section_header);
    const grouped = documentsBySourceKey.get(key) ?? [];
    grouped.push(document);
    documentsBySourceKey.set(key, grouped);
  }
  for (const record of records) {
    const key = sourceKey(record.source_id, record.section_header);
    const grouped = recordsBySourceKey.get(key) ?? [];
    grouped.push(record);
    recordsBySourceKey.set(key, grouped);
  }
  const sourceIds = [...new Set(records.map(jobIdFor))];
  const sectionRecords = new Map<string, LocalGraphRecord[]>();

  for (const record of records) {
    const sectionKey = record.section_header.trim().toLowerCase();
    const grouped = sectionRecords.get(sectionKey) ?? [];
    grouped.push(record);
    sectionRecords.set(sectionKey, grouped);
  }

  sourceIds.forEach((jobId, index) => {
    const job = jobsById.get(jobId);
    const sourceNodeId = `source:${jobId}`;
    const sourceRecords = records.filter(
      (record) => jobIdFor(record) === jobId,
    );
    nodes.push(
      createNode(
        sourceNodeId,
        job?.filename ??
          (jobId === "legacy-source"
            ? "Existing source data"
            : `Source ${jobId.slice(0, 8)}`),
        "source",
        { x: COLUMN_X.source, y: index * 190 },
        [
          `Job status: ${job?.status ?? "unavailable"}`,
          `${sourceRecords.length} records in this view`,
          ...(job
            ? [
                `Processed: ${job.processed_rows}/${job.total_rows}`,
                `Indexed: ${job.indexed_rows}/${job.total_rows}`,
              ]
            : ["Source job details are unavailable from this API response"]),
        ],
      ),
    );
  });

  let sectionIndex = 0;
  for (const [sectionKey, sectionRows] of sectionRecords) {
    const sectionNodeId = `section:${encodeURIComponent(sectionKey)}`;
    nodes.push(
      createNode(
        sectionNodeId,
        `Section: ${sectionRows[0].section_header}`,
        "section",
        { x: COLUMN_X.section, y: sectionIndex * 170 },
        [`${sectionRows.length} records use this section`],
      ),
    );
    sectionIndex += 1;
  }

  records.forEach((record, index) => {
    const recordNodeId = `record:${record.id}`;
    const sectionNodeId = `section:${encodeURIComponent(record.section_header.trim().toLowerCase())}`;
    const key = sourceKey(record.source_id, record.section_header);
    const legacyDocuments = documentsBySourceKey.get(key) ?? [];
    const legacyRecords = recordsBySourceKey.get(key) ?? [];
    const document =
      documentsByRecordId.get(record.id) ??
      (legacyDocuments.length === 1 && legacyRecords.length === 1
        ? legacyDocuments[0]
        : undefined);
    const jobId = jobIdFor(record);

    nodes.push(
      createNode(
        recordNodeId,
        `Record ${record.source_id}`,
        "record",
        { x: COLUMN_X.record, y: index * 140 },
        [
          `Section: ${record.section_header}`,
          `Note: ${record.section_text?.slice(0, 300) ?? "No note text available"}`,
          `Dialogue: ${record.dialogue_preview ?? "No dialogue preview available"}`,
        ],
      ),
    );
    edges.push(
      createEdge(
        `source-record:${jobId}:${record.id}`,
        `source:${jobId}`,
        recordNodeId,
        "contains",
      ),
      createEdge(
        `record-section:${record.id}`,
        recordNodeId,
        sectionNodeId,
        "has section",
      ),
    );

    if (document) {
      const documentNodeId = `document:${document.id}`;
      nodes.push(
        createNode(
          documentNodeId,
          document.title,
          "document",
          { x: COLUMN_X.document, y: index * 140 },
          [`Document ID: ${document.id}`, `Preview: ${document.excerpt}`],
        ),
      );
      edges.push(
        createEdge(
          `record-document:${record.id}:${document.id}`,
          recordNodeId,
          documentNodeId,
          typeof document.record_id === "number"
            ? "converted to"
            : "matched by source and section",
        ),
      );
    }
  });

  return { nodes, edges };
}
