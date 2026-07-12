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
    case "drafting":
      return "Writing draft";
    case "critiquing":
      return `Critiquing pass ${progress.pass}`;
    case "revising":
      return `Applying revision ${progress.pass}`;
    case "manual-revision":
      return "Revising post";
  }
}

const requestFailureMessage =
  "The model request failed. Check your connection and Groq API configuration.";

export async function runCli({
  ui,
  writer,
  hasApiKey,
}: CliDependencies): Promise<number> {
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
