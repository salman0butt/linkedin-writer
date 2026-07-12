import { describe, expect, test } from "bun:test";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ModelInvoker } from "./graph";
import { EmptyModelOutputError, createWriterService } from "./writer";
import type { WriterOptions, WriterProgress } from "./writer-types";

class SequenceModel implements ModelInvoker {
  readonly calls: BaseMessage[][] = [];

  constructor(private readonly responses: string[]) {}

  async invoke(messages: BaseMessage[]): Promise<BaseMessage> {
    this.calls.push(messages);
    return new AIMessage(this.responses.shift() ?? "");
  }
}

const options: WriterOptions = {
  topic: "Small language models",
  audience: "beginner developers",
  tone: "educational",
  revisionPasses: 0,
};

describe("writer service", () => {
  test("constructs the default service without requiring an API key", () => {
    const result = Bun.spawnSync({
      cmd: [
        "bun",
        "-e",
        'import { createWriterService } from "./src/writer.ts"; createWriterService();',
      ],
      cwd: `${import.meta.dir}/..`,
      env: { ...process.env, GROQ_API_KEY: "" },
      stderr: "pipe",
    });

    expect(result.exitCode).toBe(0);
  });

  test("generatePost returns trimmed final AI text", async () => {
    const service = createWriterService(new SequenceModel(["  Final post  "]));
    expect(await service.generatePost(options)).toBe("Final post");
  });

  test("generatePost rejects empty output", async () => {
    const service = createWriterService(new SequenceModel(["   "]));
    expect(service.generatePost(options)).rejects.toBeInstanceOf(
      EmptyModelOutputError,
    );
  });

  test("revisePost uses one call with the post and feedback", async () => {
    const model = new SequenceModel(["Revised post"]);
    const progress: WriterProgress[] = [];
    const service = createWriterService(model);

    const result = await service.revisePost(
      "Original post",
      "Make the hook stronger",
      (event) => progress.push(event),
    );

    expect(result).toBe("Revised post");
    expect(model.calls).toHaveLength(1);
    const prompt = model.calls[0]!
      .map((message) => String(message.content))
      .join("\n");
    expect(prompt).toContain("Original post");
    expect(prompt).toContain("Make the hook stronger");
    expect(progress).toEqual([{ type: "manual-revision" }]);
  });
});
