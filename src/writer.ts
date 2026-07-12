import {
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { createWriterGraph, type ModelInvoker } from "./graph";
import { model as defaultModel } from "./model";
import type { ProgressReporter, WriterOptions } from "./writer-types";

export class EmptyModelOutputError extends Error {
  constructor() {
    super("The model returned an empty post.");
    this.name = "EmptyModelOutputError";
  }
}

export interface WriterService {
  generatePost(
    options: WriterOptions,
    onProgress?: ProgressReporter,
  ): Promise<string>;
  revisePost(
    post: string,
    feedback: string,
    onProgress?: ProgressReporter,
  ): Promise<string>;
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
