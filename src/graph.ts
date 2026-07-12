import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { END, START, StateGraph } from "@langchain/langgraph";
import { State } from "./state";
import type { ProgressReporter, WriterOptions } from "./writer-types";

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
  const report = dependencies.onProgress ?? (() => undefined);
  let defaultModel: Promise<ModelInvoker> | undefined;

  function resolveModel(): Promise<ModelInvoker> {
    if (dependencies.model) return Promise.resolve(dependencies.model);
    defaultModel ??= import("./model").then(
      ({ model }) => model as unknown as ModelInvoker,
    );
    return defaultModel;
  }

  async function writer(state: typeof State.State) {
    const revisions = state.revisions ?? 0;
    const messages: BaseMessage[] = [new SystemMessage(writerPrompt(options))];

    if (revisions === 0) {
      report({ type: "drafting" });
      messages.push(
        new HumanMessage(`Write a LinkedIn post about: ${options.topic}`),
      );
    } else {
      report({ type: "revising", pass: revisions });
      messages.push(
        latestMessage<AIMessage>(state.messages, "ai"),
        latestMessage<HumanMessage>(state.messages, "human"),
      );
    }

    const response = await (await resolveModel()).invoke(messages);
    return { messages: [response] };
  }

  async function critique(state: typeof State.State) {
    const pass = (state.revisions ?? 0) + 1;
    report({ type: "critiquing", pass });
    const draft = latestMessage<AIMessage>(state.messages, "ai");
    const response = await (await resolveModel()).invoke([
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
