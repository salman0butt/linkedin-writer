# LinkedIn Writer Terminal UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the hardcoded LinkedIn post request with a guided Clack terminal interface that provides bounded automatic revisions, visible progress, manual revision, retry, generate-another, and clean exit flows.

**Architecture:** Keep LangGraph and Groq behind a UI-independent writer service. Drive the application through an injectable `TerminalUI` interface, with a production Clack adapter and scripted fakes in Bun tests. Configure each graph instance with immutable writer options so revision routing and prompt size stay bounded.

**Tech Stack:** Bun, TypeScript, LangChain, LangGraph, Groq, `@clack/prompts`, `bun:test`

## Global Constraints

- Automatic revision passes are exactly `0 | 1 | 2 | 3`, defaulting to `1` in the terminal form.
- Model-call count is exactly `1 + (revisionPasses * 2)`.
- Manual revision uses one focused model call and never reruns automatic critique passes.
- Each rewrite receives only its latest draft and corresponding critique.
- The UI must remain usable through `bun run index.ts`.
- Tests must not make Groq or other network requests.
- `@clack/prompts` is the only new runtime UI dependency.
- No clipboard integration, file export, draft persistence, token streaming, model selection, or full-screen dashboard.

## File Map

- Create `src/writer-types.ts`: shared options, progress, validation, and call-count types/functions.
- Create `src/writer-types.test.ts`: unit tests for shared domain rules.
- Modify `src/graph.ts`: configurable graph factory, bounded context, injected model, and progress events.
- Create `src/graph.test.ts`: exact graph routing, prompt, and context tests with a fake model.
- Create `src/writer.ts`: UI-independent generate and manual-revise service.
- Create `src/writer.test.ts`: service output and failure tests.
- Create `src/cli.ts`: application state machine and injectable `TerminalUI` contract.
- Create `src/cli.test.ts`: scripted terminal-flow tests.
- Create `src/clack-ui.ts`: production `@clack/prompts` adapter.
- Modify `index.ts`: composition root only.
- Modify `package.json` and `bun.lock`: add `@clack/prompts`.
- Modify `README.md`: document the interactive workflow and commands.

---

### Task 1: Writer Options and Progress Domain

**Files:**
- Create: `src/writer-types.ts`
- Create: `src/writer-types.test.ts`

**Interfaces:**
- Produces: `WriterTone`, `RevisionPasses`, `WriterOptions`, `WriterProgress`, `ProgressReporter`, `TONE_OPTIONS`, `REVISION_OPTIONS`, `validateRequired(value)`, and `modelCallCount(revisionPasses)`.
- Consumes: no application interfaces.

- [ ] **Step 1: Write the failing domain tests**

```ts
// src/writer-types.test.ts
import { describe, expect, test } from "bun:test";
import {
  modelCallCount,
  validateRequired,
  type RevisionPasses,
} from "./writer-types";

describe("validateRequired", () => {
  test("rejects empty and whitespace-only values", () => {
    expect(validateRequired("")).toBe("This field is required.");
    expect(validateRequired("   ")).toBe("This field is required.");
  });

  test("accepts visible text", () => {
    expect(validateRequired("Small language models")).toBeUndefined();
  });
});

test("modelCallCount returns one draft plus two calls per revision", () => {
  const cases: Array<[RevisionPasses, number]> = [
    [0, 1],
    [1, 3],
    [2, 5],
    [3, 7],
  ];

  for (const [passes, calls] of cases) {
    expect(modelCallCount(passes)).toBe(calls);
  }
});
```

- [ ] **Step 2: Run the test and verify the module is missing**

Run: `bun test src/writer-types.test.ts`

Expected: FAIL because `./writer-types` does not exist.

- [ ] **Step 3: Implement the shared domain module**

```ts
// src/writer-types.ts
export const TONE_OPTIONS = [
  { value: "conversational", label: "Conversational" },
  { value: "professional", label: "Professional" },
  { value: "educational", label: "Educational" },
  { value: "story-driven", label: "Story-driven" },
] as const;

export type WriterTone = (typeof TONE_OPTIONS)[number]["value"];

export const REVISION_OPTIONS = [0, 1, 2, 3] as const;
export type RevisionPasses = (typeof REVISION_OPTIONS)[number];

export interface WriterOptions {
  topic: string;
  audience: string;
  tone: WriterTone;
  revisionPasses: RevisionPasses;
}

export type WriterProgress =
  | { type: "drafting" }
  | { type: "critiquing"; pass: number }
  | { type: "revising"; pass: number }
  | { type: "manual-revision" };

export type ProgressReporter = (progress: WriterProgress) => void;

export function validateRequired(value: string): string | undefined {
  return value.trim() ? undefined : "This field is required.";
}

export function modelCallCount(revisionPasses: RevisionPasses): number {
  return 1 + revisionPasses * 2;
}
```

- [ ] **Step 4: Run the domain tests**

Run: `bun test src/writer-types.test.ts`

Expected: 3 tests pass.

- [ ] **Step 5: Commit the domain unit**

```bash
git add src/writer-types.ts src/writer-types.test.ts
git commit -m "feat: define writer terminal options"
```

---

### Task 2: Configurable Bounded LangGraph

**Files:**
- Modify: `src/graph.ts`
- Test: `src/graph.test.ts`
- Keep: `src/state.ts`

**Interfaces:**
- Consumes: `WriterOptions`, `ProgressReporter` from Task 1 and the default Groq model from `src/model.ts`.
- Produces: `ModelInvoker`, `GraphDependencies`, and `createWriterGraph(options, dependencies)` returning an uncompiled `StateGraph`.

- [ ] **Step 1: Write graph tests with an injected fake model**

```ts
// src/graph.test.ts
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

    const prompt = model.calls[0]!.map((message) => String(message.content)).join("\n");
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
    const finalRewrite = model.calls[4]!.map((message) => String(message.content)).join("\n");
    expect(finalRewrite).toContain("response-3");
    expect(finalRewrite).toContain("response-4");
    expect(finalRewrite).not.toContain("response-1");
    expect(finalRewrite).not.toContain("response-2");
  });
});
```

- [ ] **Step 2: Run graph tests and verify the factory is missing**

Run: `bun test src/graph.test.ts`

Expected: FAIL because `createWriterGraph` and `ModelInvoker` are not exported.

- [ ] **Step 3: Replace the fixed graph with a configured graph factory**

Replace `src/graph.ts` with:

```ts
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { END, START, StateGraph } from "@langchain/langgraph";
import { model as defaultModel } from "./model";
import { State } from "./state";
import type {
  ProgressReporter,
  WriterOptions,
} from "./writer-types";

export interface ModelInvoker {
  invoke(messages: BaseMessage[]): Promise<BaseMessage>;
}

export interface GraphDependencies {
  model?: ModelInvoker;
  onProgress?: ProgressReporter;
}

function latestMessage<T extends BaseMessage>(
  messages: BaseMessage[],
  type: "ai" | "human",
): T {
  const message = [...messages].reverse().find((item) => item.getType() === type);
  if (!message) {
    throw new Error(`Graph state does not contain a ${type} message.`);
  }
  return message as T;
}

function writerPrompt(options: WriterOptions): string {
  return `You are a LinkedIn writing assistant.
Write for this audience: ${options.audience}.
Use a ${options.tone} tone.

Style and format:
- Conversational, authentic, short lines, and whitespace-friendly.
- 160–220 words and no more than 2 relevant emojis.
- Hook in the first 2 lines and give 1–2 concrete examples.
- Explain jargon with a short analogy or simple example.
- End with a clear takeaway and a simple CTA to follow for more.
- Avoid buzzwords and controversy.

When a critique is supplied, revise the latest draft by applying every requested fix.
Output only the post text.`;
}

const CRITIQUE_PROMPT = `You critique a LinkedIn post before its next revision.
Check the hook, beginner-friendly clarity, concrete examples, skimmability, CTA,
160–220 word length, authentic tone, maximum 2 emojis, and absence of buzzwords.
Return only concise bullet-point edit instructions. Do not rewrite the post.`;

export function createWriterGraph(
  options: WriterOptions,
  dependencies: GraphDependencies = {},
) {
  const model = dependencies.model ?? (defaultModel as unknown as ModelInvoker);
  const report = dependencies.onProgress ?? (() => undefined);

  async function writer(state: typeof State.State) {
    const revisions = state.revisions ?? 0;
    const messages: BaseMessage[] = [new SystemMessage(writerPrompt(options))];

    if (revisions === 0) {
      report({ type: "drafting" });
      messages.push(new HumanMessage(`Write a LinkedIn post about: ${options.topic}`));
    } else {
      report({ type: "revising", pass: revisions });
      messages.push(
        latestMessage<AIMessage>(state.messages, "ai"),
        latestMessage<HumanMessage>(state.messages, "human"),
      );
    }

    const response = await model.invoke(messages);
    return { messages: [response] };
  }

  async function critique(state: typeof State.State) {
    const pass = (state.revisions ?? 0) + 1;
    report({ type: "critiquing", pass });
    const draft = latestMessage<AIMessage>(state.messages, "ai");
    const response = await model.invoke([
      new SystemMessage(CRITIQUE_PROMPT),
      draft,
    ]);

    return {
      messages: [new HumanMessage(response.content)],
      revisions: pass,
    };
  }

  function shouldContinue(state: typeof State.State) {
    return (state.revisions ?? 0) >= options.revisionPasses ? END : "critique";
  }

  return new StateGraph(State)
    .addNode("writer", writer)
    .addNode("critique", critique)
    .addEdge(START, "writer")
    .addEdge("critique", "writer")
    .addConditionalEdges("writer", shouldContinue, {
      [END]: END,
      critique: "critique",
    });
}
```

- [ ] **Step 4: Run graph tests and type checking**

Run:

```bash
bun test src/graph.test.ts
bunx tsc --noEmit
```

Expected: graph tests pass and TypeScript exits with code 0.

- [ ] **Step 5: Commit the configured graph**

```bash
git add src/graph.ts src/graph.test.ts
git commit -m "feat: bound configurable writer revisions"
```

---

### Task 3: UI-Independent Writer Service

**Files:**
- Create: `src/writer.ts`
- Create: `src/writer.test.ts`

**Interfaces:**
- Consumes: `createWriterGraph`, `ModelInvoker`, `WriterOptions`, `ProgressReporter`, and the default model.
- Produces: `EmptyModelOutputError`, `WriterService`, and `createWriterService(model?)`.

- [ ] **Step 1: Write service tests**

```ts
// src/writer.test.ts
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
  test("generatePost returns trimmed final AI text", async () => {
    const service = createWriterService(new SequenceModel(["  Final post  "]));
    expect(await service.generatePost(options)).toBe("Final post");
  });

  test("generatePost rejects empty output", async () => {
    const service = createWriterService(new SequenceModel(["   "]));
    expect(service.generatePost(options)).rejects.toBeInstanceOf(EmptyModelOutputError);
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
    const prompt = model.calls[0]!.map((message) => String(message.content)).join("\n");
    expect(prompt).toContain("Original post");
    expect(prompt).toContain("Make the hook stronger");
    expect(progress).toEqual([{ type: "manual-revision" }]);
  });
});
```

- [ ] **Step 2: Run service tests and verify the service is missing**

Run: `bun test src/writer.test.ts`

Expected: FAIL because `./writer` does not exist.

- [ ] **Step 3: Implement the writer service**

```ts
// src/writer.ts
import {
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { createWriterGraph, type ModelInvoker } from "./graph";
import { model as defaultModel } from "./model";
import type {
  ProgressReporter,
  WriterOptions,
} from "./writer-types";

export class EmptyModelOutputError extends Error {
  constructor() {
    super("The model returned an empty post.");
    this.name = "EmptyModelOutputError";
  }
}

export interface WriterService {
  generatePost(options: WriterOptions, onProgress?: ProgressReporter): Promise<string>;
  revisePost(post: string, feedback: string, onProgress?: ProgressReporter): Promise<string>;
}

function contentText(message: BaseMessage): string {
  if (typeof message.content === "string") {
    return message.content.trim();
  }

  return message.content
    .map((block) => {
      if (typeof block === "string") return block;
      return "text" in block && typeof block.text === "string" ? block.text : "";
    })
    .join("")
    .trim();
}

function requireText(message: BaseMessage): string {
  const text = contentText(message);
  if (!text) throw new EmptyModelOutputError();
  return text;
}

export function createWriterService(
  model: ModelInvoker = defaultModel as unknown as ModelInvoker,
): WriterService {
  return {
    async generatePost(options, onProgress = () => undefined) {
      const result = await createWriterGraph(options, { model, onProgress })
        .compile()
        .invoke({ messages: [], revisions: 0 });
      const finalMessage = [...result.messages]
        .reverse()
        .find((message) => message.getType() === "ai");
      if (!finalMessage) throw new EmptyModelOutputError();
      return requireText(finalMessage);
    },

    async revisePost(post, feedback, onProgress = () => undefined) {
      onProgress({ type: "manual-revision" });
      const response = await model.invoke([
        new SystemMessage(
          "Revise the supplied LinkedIn post using every feedback item. " +
            "Preserve useful details and output only the revised post text.",
        ),
        new HumanMessage(`Current post:\n${post}\n\nFeedback:\n${feedback}`),
      ]);
      return requireText(response);
    },
  };
}
```

- [ ] **Step 4: Run service and graph tests**

Run:

```bash
bun test src/writer.test.ts src/graph.test.ts
bunx tsc --noEmit
```

Expected: all tests pass and TypeScript exits with code 0.

- [ ] **Step 5: Commit the writer service**

```bash
git add src/writer.ts src/writer.test.ts
git commit -m "feat: add testable writer service"
```

---

### Task 4: Terminal Application State Machine

**Files:**
- Create: `src/cli.ts`
- Create: `src/cli.test.ts`

**Interfaces:**
- Consumes: `WriterService`, `WriterOptions`, `WriterProgress`, and `modelCallCount`.
- Produces: `PostAction`, `FailureAction`, `FailureContext`, `TerminalUI`, `progressMessage(event)`, and `runCli(dependencies): Promise<number>`.

- [ ] **Step 1: Write scripted flow tests**

Create `src/cli.test.ts` with a `ScriptedUI` that implements every `TerminalUI` method by reading queued options/actions/feedback/failure actions and records `posts`, `errors`, `progress`, `callCounts`, and `outros`. Add these tests:

```ts
import { expect, test } from "bun:test";
import { runCli, type FailureAction, type FailureContext, type PostAction, type TerminalUI } from "./cli";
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
  callCounts: number[] = [];
  outros: string[] = [];

  intro() {}
  outro(message: string) { this.outros.push(message); }
  error(message: string) { this.errors.push(message); }
  collectOptions() { return Promise.resolve(this.optionsQueue.shift() ?? null); }
  showCallCount(count: number) { this.callCounts.push(count); }
  startProgress(message: string) { this.progress.push(message); }
  updateProgress(message: string) { this.progress.push(message); }
  stopProgress(message: string) { this.progress.push(message); }
  showPost(post: string) { this.posts.push(post); }
  choosePostAction() { return Promise.resolve(this.actionQueue.shift() ?? null); }
  collectFeedback() { return Promise.resolve(this.feedbackQueue.shift() ?? null); }
  chooseFailure(_context: FailureContext) {
    return Promise.resolve(this.failureQueue.shift() ?? null);
  }
}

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
});

test("retries failed generation with the same options", async () => {
  const ui = new ScriptedUI();
  ui.optionsQueue = [options];
  ui.failureQueue = ["retry"];
  ui.actionQueue = ["exit"];
  let attempts = 0;
  const writer: WriterService = {
    generatePost: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
      return "Recovered";
    },
    revisePost: async () => "unused",
  };

  expect(await runCli({ ui, writer, hasApiKey: true })).toBe(0);
  expect(attempts).toBe(2);
  expect(ui.posts).toEqual(["Recovered"]);
  expect(ui.errors).toHaveLength(1);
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
});
```

- [ ] **Step 2: Run flow tests and verify the CLI module is missing**

Run: `bun test src/cli.test.ts`

Expected: FAIL because `./cli` does not exist.

- [ ] **Step 3: Implement the terminal-independent flow**

```ts
// src/cli.ts
import type { WriterService } from "./writer";
import {
  modelCallCount,
  type WriterOptions,
  type WriterProgress,
} from "./writer-types";

export type PostAction = "revise" | "another" | "exit";
export type FailureAction = "retry" | "back" | "exit";
export type FailureContext = "generation" | "revision";

export interface TerminalUI {
  intro(): void;
  outro(message: string): void;
  error(message: string): void;
  collectOptions(): Promise<WriterOptions | null>;
  showCallCount(count: number): void;
  startProgress(message: string): void;
  updateProgress(message: string): void;
  stopProgress(message: string, success: boolean): void;
  showPost(post: string): void;
  choosePostAction(): Promise<PostAction | null>;
  collectFeedback(): Promise<string | null>;
  chooseFailure(context: FailureContext): Promise<FailureAction | null>;
}

export interface CliDependencies {
  ui: TerminalUI;
  writer: WriterService;
  hasApiKey: boolean;
}

export function progressMessage(progress: WriterProgress): string {
  switch (progress.type) {
    case "drafting": return "Writing draft";
    case "critiquing": return `Critiquing pass ${progress.pass}`;
    case "revising": return `Applying revision ${progress.pass}`;
    case "manual-revision": return "Revising post";
  }
}

const requestFailureMessage =
  "The model request failed. Check your connection and Groq API configuration.";

export async function runCli({ ui, writer, hasApiKey }: CliDependencies): Promise<number> {
  ui.intro();
  if (!hasApiKey) {
    ui.error("GROQ_API_KEY is missing. Add it to .env and run the writer again.");
    ui.outro("Configuration required.");
    return 1;
  }

  formLoop: while (true) {
    const options = await ui.collectOptions();
    if (!options) {
      ui.outro("Cancelled.");
      return 0;
    }
    ui.showCallCount(modelCallCount(options.revisionPasses));

    let post: string;
    while (true) {
      ui.startProgress("Writing draft");
      try {
        post = await writer.generatePost(options, (event) => {
          ui.updateProgress(progressMessage(event));
        });
        ui.stopProgress("Post generated", true);
        break;
      } catch {
        ui.stopProgress("Generation failed", false);
        ui.error(requestFailureMessage);
        const failureAction = await ui.chooseFailure("generation");
        if (failureAction === "retry") continue;
        if (failureAction === "back") continue formLoop;
        ui.outro(failureAction === null ? "Cancelled." : "Goodbye.");
        return failureAction === null ? 0 : 1;
      }
    }

    while (true) {
      ui.showPost(post);
      const action = await ui.choosePostAction();
      if (action === null || action === "exit") {
        ui.outro(action === null ? "Cancelled." : "Goodbye.");
        return 0;
      }
      if (action === "another") continue formLoop;

      const feedback = await ui.collectFeedback();
      if (!feedback) {
        ui.outro("Cancelled.");
        return 0;
      }

      while (true) {
        ui.startProgress("Revising post");
        try {
          const revised = await writer.revisePost(post, feedback, (event) => {
            ui.updateProgress(progressMessage(event));
          });
          ui.stopProgress("Post revised", true);
          post = revised;
          break;
        } catch {
          ui.stopProgress("Revision failed", false);
          ui.error(requestFailureMessage);
          const failureAction = await ui.chooseFailure("revision");
          if (failureAction === "retry") continue;
          if (failureAction === "back") break;
          ui.outro(failureAction === null ? "Cancelled." : "Goodbye.");
          return failureAction === null ? 0 : 1;
        }
      }
    }
  }
}
```

- [ ] **Step 4: Run the CLI tests and full unit suite**

Run:

```bash
bun test
bunx tsc --noEmit
```

Expected: all tests pass and TypeScript exits with code 0.

- [ ] **Step 5: Commit the application flow**

```bash
git add src/cli.ts src/cli.test.ts
git commit -m "feat: add terminal writer workflow"
```

---

### Task 5: Clack Adapter and Composition Root

**Files:**
- Create: `src/clack-ui.ts`
- Modify: `index.ts`
- Modify: `package.json`
- Modify: `bun.lock`

**Interfaces:**
- Consumes: `TerminalUI`, its action types, writer options/constants/validation, `runCli`, and `createWriterService`.
- Produces: `createClackTerminalUI(): TerminalUI` and the executable application composition.

- [ ] **Step 1: Install the approved terminal dependency**

Run: `bun add @clack/prompts`

Expected: `@clack/prompts` appears in `dependencies`, and `bun.lock` is updated.

- [ ] **Step 2: Implement the Clack adapter**

Create `src/clack-ui.ts`:

```ts
import * as clack from "@clack/prompts";
import type {
  FailureAction,
  FailureContext,
  PostAction,
  TerminalUI,
} from "./cli";
import {
  REVISION_OPTIONS,
  TONE_OPTIONS,
  validateRequired,
  type RevisionPasses,
  type WriterOptions,
  type WriterTone,
} from "./writer-types";

function valueOrNull<T>(value: T | symbol): T | null {
  return clack.isCancel(value) ? null : value as T;
}

export function createClackTerminalUI(): TerminalUI {
  let activeSpinner: ReturnType<typeof clack.spinner> | undefined;

  return {
    intro() {
      clack.intro("LinkedIn Writer");
    },
    outro(message) {
      clack.outro(message);
    },
    error(message) {
      clack.log.error(message);
    },
    async collectOptions(): Promise<WriterOptions | null> {
      const topic = valueOrNull(await clack.text({
        message: "What should the post be about?",
        placeholder: "Small language models",
        validate: validateRequired,
      }));
      if (topic === null) return null;

      const audience = valueOrNull(await clack.text({
        message: "Who is the target audience?",
        placeholder: "Beginner developers",
        validate: validateRequired,
      }));
      if (audience === null) return null;

      const tone = valueOrNull<WriterTone>(await clack.select({
        message: "Choose a tone",
        options: [...TONE_OPTIONS],
        initialValue: "conversational",
      }));
      if (tone === null) return null;

      const revisionPasses = valueOrNull<RevisionPasses>(await clack.select({
        message: "Automatic revision passes",
        options: REVISION_OPTIONS.map((value) => ({
          value,
          label: `${value}`,
          hint: value === 1 ? "recommended" : undefined,
        })),
        initialValue: 1,
      }));
      if (revisionPasses === null) return null;

      return {
        topic: topic.trim(),
        audience: audience.trim(),
        tone,
        revisionPasses,
      };
    },
    showCallCount(count) {
      clack.log.info(`This generation will make ${count} model call${count === 1 ? "" : "s"}.`);
    },
    startProgress(message) {
      activeSpinner = clack.spinner();
      activeSpinner.start(message);
    },
    updateProgress(message) {
      activeSpinner?.message(message);
    },
    stopProgress(message, success) {
      activeSpinner?.stop(message, success ? 0 : 1);
      activeSpinner = undefined;
    },
    showPost(post) {
      clack.note(post, "Generated post");
    },
    async choosePostAction(): Promise<PostAction | null> {
      return valueOrNull(await clack.select<PostAction>({
        message: "What next?",
        options: [
          { value: "revise", label: "Revise this post" },
          { value: "another", label: "Generate another" },
          { value: "exit", label: "Exit" },
        ],
      }));
    },
    async collectFeedback(): Promise<string | null> {
      const feedback = valueOrNull(await clack.text({
        message: "What should change?",
        placeholder: "Make the hook stronger and shorten the ending",
        validate: validateRequired,
      }));
      return feedback === null ? null : feedback.trim();
    },
    async chooseFailure(context: FailureContext): Promise<FailureAction | null> {
      return valueOrNull(await clack.select<FailureAction>({
        message: context === "generation" ? "Generation failed" : "Revision failed",
        options: [
          { value: "retry", label: "Retry" },
          {
            value: "back",
            label: context === "generation" ? "Return to form" : "Return to post",
          },
          { value: "exit", label: "Exit" },
        ],
      }));
    },
  };
}
```

- [ ] **Step 3: Replace the hardcoded entry point**

Replace `index.ts` with:

```ts
import { runCli } from "./src/cli";
import { createClackTerminalUI } from "./src/clack-ui";
import { createWriterService } from "./src/writer";

async function main() {
  process.exitCode = await runCli({
    ui: createClackTerminalUI(),
    writer: createWriterService(),
    hasApiKey: Boolean(process.env.GROQ_API_KEY),
  });
}

main().catch(() => {
  console.error("Unexpected terminal writer failure.");
  process.exitCode = 1;
});
```

- [ ] **Step 4: Type-check and run the full test suite**

Run:

```bash
bun test
bunx tsc --noEmit
git diff --check
```

Expected: all tests pass, TypeScript exits with code 0, and `git diff --check` prints nothing.

- [ ] **Step 5: Verify missing-key behavior without entering the form**

Run: `GROQ_API_KEY='' bun run index.ts`

Expected: the terminal displays a concise missing-`GROQ_API_KEY` message and exits with code 1 without asking for a topic.

- [ ] **Step 6: Commit the production terminal UI**

```bash
git add package.json bun.lock src/clack-ui.ts index.ts
git commit -m "feat: add guided Clack terminal UI"
```

---

### Task 6: User Documentation and End-to-End Verification

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: completed terminal application.
- Produces: user-facing installation, execution, workflow, latency, and test instructions.

- [ ] **Step 1: Document the terminal workflow**

Replace `README.md` with:

````md
# LinkedIn Writer

An interactive Bun terminal application that drafts and revises LinkedIn posts with LangGraph and Groq.

## Setup

```bash
bun install
```

Add a Groq API key to `.env`:

```dotenv
GROQ_API_KEY=your_key_here
```

## Run

```bash
bun run index.ts
```

The guided form asks for:

- post topic;
- target audience;
- tone;
- 0–3 automatic revision passes.

The terminal reports progress, displays the finished post, and offers manual revision, another post, or exit. Each automatic revision pass adds one critique request and one rewrite request, so lower values return faster.

## Test

```bash
bun test
bunx tsc --noEmit
```
````

- [ ] **Step 2: Run clean verification**

Run:

```bash
bun test
bunx tsc --noEmit
git diff --check
```

Expected: every test passes, TypeScript exits with code 0, and no whitespace errors are reported.

- [ ] **Step 3: Run an interactive zero-revision smoke test**

Run: `bun run index.ts`

Enter a topic and audience, select any tone, select `0` revisions, and wait for the single model request.

Expected: progress remains visible, a non-empty post appears, and selecting `Exit` terminates without a stack trace. If network access is sandboxed, rerun this exact command with approved network access.

- [ ] **Step 4: Confirm the final diff stays in scope**

Run:

```bash
git status --short
git diff --stat HEAD~5
```

Expected: only the files listed in this plan are changed by the feature commits.

- [ ] **Step 5: Commit the documentation**

```bash
git add README.md
git commit -m "docs: explain terminal writer workflow"
```

- [ ] **Step 6: Review completion readiness**

Invoke `superpowers:verification-before-completion`, then `superpowers:requesting-code-review`. Resolve any findings through the same test-first cycle before claiming the feature is complete.
