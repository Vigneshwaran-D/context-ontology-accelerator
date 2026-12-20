import { describe, expect, it } from "vitest";
import { buildLocalGraph } from "./graphData";

const jobs = [
  {
    id: "job-1",
    filename: "upload-test.csv",
    status: "completed",
    total_rows: 2,
    processed_rows: 2,
    indexed_rows: 2,
  },
];

const records = [
  {
    id: 11,
    job_id: "job-1",
    source_id: "DEMO-001",
    section_header: "TEST",
    section_text: "Blue umbrella.",
    dialogue_preview: "I left a blue umbrella.",
  },
  {
    id: 12,
    job_id: "job-1",
    source_id: "DEMO-002",
    section_header: "test",
    section_text: "Red notebook.",
    dialogue_preview: "I lost a red notebook.",
  },
];

const documents = [
  {
    id: 21,
    record_id: 11,
    job_id: "job-1",
    title: "MTS-Dialog DEMO-001 — TEST",
    source_id: "DEMO-001",
    section_header: "TEST",
    excerpt: "Blue umbrella.",
  },
];

describe("buildLocalGraph", () => {
  it("links sources, records, shared sections, and available documents", () => {
    const { nodes, edges } = buildLocalGraph(records, documents, jobs);

    expect(nodes.map((node) => node.data.kind)).toEqual([
      "source",
      "section",
      "record",
      "document",
      "record",
    ]);
    expect(nodes.filter((node) => node.data.kind === "section")).toHaveLength(
      1,
    );
    expect(edges).toHaveLength(5);
    expect(edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "source:job-1",
          target: "record:11",
          label: "contains",
        }),
        expect.objectContaining({
          source: "record:11",
          target: "document:21",
          label: "converted to",
        }),
      ]),
    );
  });

  it("returns an empty graph when no data has been ingested", () => {
    expect(buildLocalGraph([], [], [])).toEqual({ nodes: [], edges: [] });
  });

  it("supports older API responses without record or job linkage fields", () => {
    const legacyRecord = {
      ...records[0],
      job_id: undefined,
      section_text: undefined,
    };
    const legacyDocument = {
      ...documents[0],
      record_id: undefined,
      job_id: undefined,
    };

    const { nodes, edges } = buildLocalGraph(
      [legacyRecord],
      [legacyDocument],
      [],
    );

    expect(nodes.find((node) => node.data.kind === "source")?.data.label).toBe(
      "Existing source data",
    );
    expect(edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "record:11",
          target: "document:21",
          label: "matched by source and section",
        }),
      ]),
    );
  });
});
