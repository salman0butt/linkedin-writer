import { expect, test } from "bun:test";
import {
  progressMessage,
  runCli,
  type FailureAction,
  type FailureContext,
  type PostAction,
  type TerminalUI,
} from "./cli";
import type { WriterService } from "./writer";
import type { WriterOptions, WriterProgress } from "./writer-types";

const options: WriterOptions = {
  topic: "SLMs",
  audience: "beginner developers",
  tone: "educational",
  revisionPasses: 1,
};

class ScriptedUI implements TerminalUI {
  optionsQueue: Array<WriterOptions | null> = [];
  actionQueue: Array<PostAction | null> = [];
  feedbackQueue: Array<string | null> = [];
  failureQueue: Array<FailureAction | null> = [];
  posts: string[] = [];
  errors: string[] = [];
  progress: string[] = [];
  progressStops: Array<{ message: string; success: boolean }> = [];
  callCounts: number[] = [];
  outros: string[] = [];
  failureContexts: FailureContext[] = [];
  optionRequests = 0;

  intro() {}
  outro(message: string) { this.outros.push(message); }
  error(message: string) { this.errors.push(message); }
  collectOptions() {
    this.optionRequests += 1;
    return Promise.resolve(this.optionsQueue.shift() ?? null);
  }
  showCallCount(count: number) { this.callCounts.push(count); }
  startProgress(message: string) { this.progress.push(message); }
  updateProgress(message: string) { this.progress.push(message); }
  stopProgress(message: string, success: boolean) {
    this.progress.push(message);
    this.progressStops.push({ message, success });
  }
  showPost(post: string) { this.posts.push(post); }
  choosePostAction() { return Promise.resolve(this.actionQueue.shift() ?? null); }
  collectFeedback() { return Promise.resolve(this.feedbackQueue.shift() ?? null); }
  chooseFailure(context: FailureContext) {
    this.failureContexts.push(context);
    return Promise.resolve(this.failureQueue.shift() ?? null);
  }
}

test("maps writer progress to terminal messages", () => {
  const events: WriterProgress[] = [
    { type: "drafting" },
    { type: "critiquing", pass: 1 },
    { type: "revising", pass: 2 },
    { type: "manual-revision" },
  ];

  expect(events.map(progressMessage)).toEqual([
    "Writing draft",
    "Critiquing pass 1",
    "Applying revision 2",
    "Revising post",
  ]);
});

test("generates, manually revises, and exits", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = ["revise", "exit"];
  ui.feedbackQueue = ["Stronger hook"];
  const writer: WriterService = {
    generatePost: async (_options, progress) => {
      progress?.({ type: "drafting" });
      return "Draft";
    },
    revisePost: async (_post, _feedback, progress) => {
      progress?.({ type: "manual-revision" });
      return "Revised";
    },
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.callCounts).toEqual([3]);
  expect(ui.posts).toEqual(["Draft", "Revised"]);
  expect(ui.progress).toContain("Revising post");
  expect(ui.progressStops).toEqual([
    { message: "Post generated", success: true },
    { message: "Post revised", success: true },
  ]);
});

test("retries failed generation with the same options", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.failureQueue = ["retry"];
  ui.actionQueue = ["exit"];
  let attempts = 0;
  const receivedOptions: WriterOptions[] = [];
  const writer: WriterService = {
    generatePost: async (writerOptions) => {
      receivedOptions.push(writerOptions);
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
      return "Recovered";
    },
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(attempts).toBe(2);
  expect(receivedOptions).toEqual([options, options]);
  expect(receivedOptions[0]).toBe(options);
  expect(receivedOptions[1]).toBe(options);
  expect(ui.posts).toEqual(["Recovered"]);
  expect(ui.errors).toHaveLength(1);
  expect(ui.failureContexts).toEqual(["generation"]);
  expect(ui.progressStops).toEqual([
    { message: "Generation failed", success: false },
    { message: "Post generated", success: true },
  ]);
});

test("generation back returns to a fresh form", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options, { ...options, topic: "Agents" }];
  ui.failureQueue = ["back"];
  ui.actionQueue = ["exit"];
  const topics: string[] = [];
  const writer: WriterService = {
    generatePost: async (writerOptions) => {
      topics.push(writerOptions.topic);
      if (writerOptions.topic === "SLMs") throw new Error("offline");
      return "Recovered with new options";
    },
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(topics).toEqual(["SLMs", "Agents"]);
  expect(ui.callCounts).toEqual([3, 3]);
});

test("generate another returns to a fresh form", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options, { ...options, topic: "Agents" }];
  ui.actionQueue = ["another", "exit"];
  const topics: string[] = [];
  const writer: WriterService = {
    generatePost: async (writerOptions) => {
      topics.push(writerOptions.topic);
      return `Post about ${writerOptions.topic}`;
    },
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(topics).toEqual(["SLMs", "Agents"]);
  expect(ui.posts).toEqual(["Post about SLMs", "Post about Agents"]);
});

test("a failed manual revision preserves the current post", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = ["revise", "exit"];
  ui.feedbackQueue = ["Shorter"];
  ui.failureQueue = ["back"];
  const writer: WriterService = {
    generatePost: async () => "Original",
    revisePost: async () => { throw new Error("offline"); },
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.posts).toEqual(["Original", "Original"]);
  expect(ui.failureContexts).toEqual(["revision"]);
  expect(ui.progressStops).toEqual([
    { message: "Post generated", success: true },
    { message: "Revision failed", success: false },
  ]);
});

test("retries a failed manual revision with the same post and feedback", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = ["revise", "exit"];
  ui.feedbackQueue = ["Shorter"];
  ui.failureQueue = ["retry"];
  const inputs: Array<[string, string]> = [];
  const writer: WriterService = {
    generatePost: async () => "Original",
    revisePost: async (post, feedback) => {
      inputs.push([post, feedback]);
      if (inputs.length === 1) throw new Error("offline");
      return "Revised";
    },
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(inputs).toEqual([
    ["Original", "Shorter"],
    ["Original", "Shorter"],
  ]);
  expect(ui.posts).toEqual(["Original", "Revised"]);
});

test("missing API key exits before collecting options", async () => {
  const ui = new ScriptedUI();
  const writer: WriterService = {
    generatePost: async () => "unused",
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: false })).toBe(1);
  expect(ui.errors[0]).toContain("GROQ_API_KEY");
  expect(ui.callCounts).toEqual([]);
  expect(ui.outros).toEqual(["Configuration required."]);
  expect(ui.optionRequests).toBe(0);
});

test("canceling the form exits cleanly", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [null];
  const writer: WriterService = {
    generatePost: async () => "unused",
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.errors).toEqual([]);
  expect(ui.outros).toEqual(["Cancelled."]);
});

test("canceling a failure prompt exits cleanly", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.failureQueue = [null];
  const writer: WriterService = {
    generatePost: async () => { throw new Error("offline"); },
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.outros).toEqual(["Cancelled."]);
});

test("explicitly exiting after a failed request returns an error code", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.failureQueue = ["exit"];
  const writer: WriterService = {
    generatePost: async () => { throw new Error("offline"); },
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(1);
  expect(ui.outros).toEqual(["Goodbye."]);
});

test("canceling feedback preserves a clean exit code", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = ["revise"];
  ui.feedbackQueue = [null];
  const writer: WriterService = {
    generatePost: async () => "Original",
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.outros).toEqual(["Cancelled."]);
});

test("canceling the post action exits cleanly", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = [null];
  const writer: WriterService = {
    generatePost: async () => "Original",
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.outros).toEqual(["Cancelled."]);
});

test("canceling a failed revision exits cleanly", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = ["revise"];
  ui.feedbackQueue = ["Shorter"];
  ui.failureQueue = [null];
  const writer: WriterService = {
    generatePost: async () => "Original",
    revisePost: async () => { throw new Error("offline"); },
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(ui.outros).toEqual(["Cancelled."]);
});

test("explicitly exiting after a failed revision returns an error code", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.actionQueue = ["revise"];
  ui.feedbackQueue = ["Shorter"];
  ui.failureQueue = ["exit"];
  const writer: WriterService = {
    generatePost: async () => "Original",
    revisePost: async () => { throw new Error("offline"); },
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(1);
  expect(ui.outros).toEqual(["Goodbye."]);
});
