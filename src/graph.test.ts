import { describe, expect, test } from "bun:test";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { createWriterGraph, type ModelInvoker } from "./graph";
import type {
  RevisionPasses,
  WriterOptions,
  WriterProgress,
} from "./writer-types";

class FakeModel implements ModelInvoker {
  readonly calls: BaseMessage[][] = [];
  private responseNumber = 0;

  async invoke(messages: BaseMessage[]): Promise<BaseMessage> {
    this.calls.push(messages);
    this.responseNumber += 1;
    return new AIMessage(`response-${this.responseNumber}`);
  }
}

function options(revisionPasses: RevisionPasses): WriterOptions {
  return {
    topic: "Small language models",
    audience: "beginner developers",
    tone: "educational",
    revisionPasses,
  };
}

describe("createWriterGraph", () => {
  test.each([
    [0, 1],
    [1, 3],
    [2, 5],
    [3, 7],
  ] as const)("%i revision passes make %i calls", async (passes, callCount) => {
    const model = new FakeModel();
    const graph = createWriterGraph(options(passes), { model }).compile();

    await graph.invoke({ messages: [], revisions: 0 });

    expect(model.calls).toHaveLength(callCount);
  });

  test("includes topic, audience, and tone in the initial writer request", async () => {
    const model = new FakeModel();
    const graph = createWriterGraph(options(0), { model }).compile();

    await graph.invoke({ messages: [], revisions: 0 });

    const prompt = model.calls[0]!
      .map((message) => String(message.content))
      .join("\n");
    expect(prompt).toContain("Small language models");
    expect(prompt).toContain("beginner developers");
    expect(prompt).toContain("educational");
  });

  test("emits ordered progress and bounds rewrite context", async () => {
    const model = new FakeModel();
    const progress: WriterProgress[] = [];
    const graph = createWriterGraph(options(2), {
      model,
      onProgress: (event) => progress.push(event),
    }).compile();

    await graph.invoke({ messages: [], revisions: 0 });

    expect(progress).toEqual([
      { type: "drafting" },
      { type: "critiquing", pass: 1 },
      { type: "revising", pass: 1 },
      { type: "critiquing", pass: 2 },
      { type: "revising", pass: 2 },
    ]);
    expect(model.calls[2]).toHaveLength(3);
    expect(model.calls[4]).toHaveLength(3);
    const finalRewrite = model.calls[4]!
      .map((message) => String(message.content))
      .join("\n");
    expect(finalRewrite).toContain("response-3");
    expect(finalRewrite).toContain("response-4");
    expect(finalRewrite).not.toContain("response-1");
    expect(finalRewrite).not.toContain("response-2");
  });
});
