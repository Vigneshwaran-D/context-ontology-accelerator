import { useEffect, useState } from "react";
import Box from "@cloudscape-design/components/box";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  buildLocalGraph,
  LOCAL_GRAPH_COLORS,
  type LocalGraphDocument,
  type LocalGraphJob,
  type LocalGraphNode,
  type LocalGraphNodeKind,
  type LocalGraphRecord,
} from "./graphData";

interface Props {
  records: LocalGraphRecord[];
  documents: LocalGraphDocument[];
  jobs: LocalGraphJob[];
}

const LEGEND: Array<{ kind: LocalGraphNodeKind; label: string }> = [
  { kind: "source", label: "Source / job" },
  { kind: "record", label: "Record" },
  { kind: "section", label: "Section" },
  { kind: "document", label: "Markdown document" },
];

const RECORD_LIMIT_OPTIONS = [
  { label: "Up to 6 records", value: "6" },
  { label: "Up to 12 records", value: "12" },
  { label: "All available (30 max)", value: "30" },
];

function GraphCanvas({
  nodes,
  edges,
  revision,
  onSelect,
}: {
  nodes: ReturnType<typeof buildLocalGraph>["nodes"];
  edges: ReturnType<typeof buildLocalGraph>["edges"];
  revision: string;
  onSelect: (nodeId: string | null) => void;
}) {
  const { fitView } = useReactFlow();

  useEffect(() => {
    if (!nodes.length) return;
    const timer = window.setTimeout(
      () => void fitView({ padding: 0.18, duration: 200 }),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [fitView, nodes.length, revision]);

  return (
    <div
      style={{
        height: 560,
        border: "1px solid #d5dbdb",
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        minZoom={0.05}
        maxZoom={2}
        nodesDraggable={false}
        nodesConnectable={false}
        onNodeClick={(_event, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        <Controls />
        <MiniMap<LocalGraphNode>
          style={{ width: 150, height: 100 }}
          nodeColor={(node) => LOCAL_GRAPH_COLORS[node.data.kind].border}
          maskColor="rgba(248, 250, 252, 0.65)"
        />
      </ReactFlow>
    </div>
  );
}

function LegendItem({
  kind,
  label,
}: {
  kind: LocalGraphNodeKind;
  label: string;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span
        aria-hidden="true"
        style={{
          width: 12,
          height: 12,
          borderRadius: 3,
          background: LOCAL_GRAPH_COLORS[kind].background,
          border: `1px solid ${LOCAL_GRAPH_COLORS[kind].border}`,
        }}
      />
      {label}
    </span>
  );
}

function LocalPocGraphContent({ records, documents, jobs }: Props) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [recordLimit, setRecordLimit] = useState(6);
  const visibleRecords = records.slice(0, recordLimit);
  const visibleRecordIds = new Set(visibleRecords.map((record) => record.id));
  const visibleDocuments = documents.filter((document) => {
    if (typeof document.record_id === "number") {
      return visibleRecordIds.has(document.record_id);
    }
    return visibleRecords.some(
      (record) =>
        record.source_id === document.source_id &&
        record.section_header.trim().toLowerCase() ===
          document.section_header.trim().toLowerCase(),
    );
  });
  const { nodes, edges } = buildLocalGraph(
    visibleRecords,
    visibleDocuments,
    jobs,
  );
  const revision = nodes.map((node) => node.id).join("|");
  const selectedNode = nodes.find((node) => node.id === selectedNodeId);

  return (
    <Container
      header={
        <Header
          variant="h2"
          description="Explore the stored data lineage. Edges show ingested relationships, not inferred clinical facts."
        >
          Data graph
        </Header>
      }
    >
      <SpaceBetween size="m">
        <Box color="text-body-secondary">
          Showing {visibleRecords.length} of {records.length} recent records ·{" "}
          {nodes.length} nodes · {edges.length} edges
        </Box>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            color: "#414d5c",
            fontSize: 14,
          }}
        >
          Records shown
          <select
            aria-label="Records shown in graph"
            value={recordLimit}
            onChange={(event) => {
              const nextLimit = Number(event.currentTarget.value);
              if (Number.isInteger(nextLimit) && nextLimit > 0) {
                setRecordLimit(nextLimit);
              }
            }}
            style={{
              padding: "6px 28px 6px 10px",
              border: "1px solid #879596",
              borderRadius: 4,
              background: "#fff",
              color: "#16191f",
              fontSize: 14,
            }}
          >
            {RECORD_LIMIT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div
          aria-label="Graph legend"
          style={{ display: "flex", flexWrap: "wrap", gap: 16 }}
        >
          {LEGEND.map((item) => (
            <LegendItem key={item.kind} kind={item.kind} label={item.label} />
          ))}
        </div>
        {nodes.length ? (
          <ReactFlowProvider>
            <GraphCanvas
              nodes={nodes}
              edges={edges}
              revision={revision}
              onSelect={setSelectedNodeId}
            />
          </ReactFlowProvider>
        ) : (
          <Box color="text-body-secondary">
            Upload a compatible CSV to see its source, records, sections, and
            generated documents here.
          </Box>
        )}
        {selectedNode && (
          <Container
            header={<Header variant="h3">{selectedNode.data.label}</Header>}
          >
            <SpaceBetween size="xs">
              <Box variant="awsui-key-label">{selectedNode.data.kind}</Box>
              {selectedNode.data.details.map((detail) => (
                <Box key={detail}>{detail}</Box>
              ))}
            </SpaceBetween>
          </Container>
        )}
      </SpaceBetween>
    </Container>
  );
}

export function LocalPocGraph(props: Props) {
  return <LocalPocGraphContent {...props} />;
}
