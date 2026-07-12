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
  return clack.isCancel(value) ? null : (value as T);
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
      const topic = valueOrNull(
        await clack.text({
          message: "What should the post be about?",
          placeholder: "Small language models",
          validate: (value) => validateRequired(value ?? ""),
        }),
      );
      if (topic === null) return null;

      const audience = valueOrNull(
        await clack.text({
          message: "Who is the target audience?",
          placeholder: "Beginner developers",
          validate: (value) => validateRequired(value ?? ""),
        }),
      );
      if (audience === null) return null;

      const tone = valueOrNull<WriterTone>(
        await clack.select({
          message: "Choose a tone",
          options: [...TONE_OPTIONS],
          initialValue: "conversational",
        }),
      );
      if (tone === null) return null;

      const revisionPasses = valueOrNull<RevisionPasses>(
        await clack.select({
          message: "Automatic revision passes",
          options: REVISION_OPTIONS.map((value) => ({
            value,
            label: `${value}`,
            hint: value === 1 ? "recommended" : undefined,
          })),
          initialValue: 1,
        }),
      );
      if (revisionPasses === null) return null;

      return {
        topic: topic.trim(),
        audience: audience.trim(),
        tone,
        revisionPasses,
      };
    },
    showCallCount(count) {
      clack.log.info(
        `This generation will make ${count} model call${count === 1 ? "" : "s"}.`,
      );
    },
    startProgress(message) {
      activeSpinner = clack.spinner();
      activeSpinner.start(message);
    },
    updateProgress(message) {
      activeSpinner?.message(message);
    },
    stopProgress(message, success) {
      if (success) {
        activeSpinner?.stop(message);
      } else {
        activeSpinner?.error(message);
      }
      activeSpinner = undefined;
    },
    showPost(post) {
      clack.note(post, "Generated post");
    },
    async choosePostAction(): Promise<PostAction | null> {
      return valueOrNull(
        await clack.select<PostAction>({
          message: "What next?",
          options: [
            { value: "revise", label: "Revise this post" },
            { value: "another", label: "Generate another" },
            { value: "exit", label: "Exit" },
          ],
        }),
      );
    },
    async collectFeedback(): Promise<string | null> {
      const feedback = valueOrNull(
        await clack.text({
          message: "What should change?",
          placeholder: "Make the hook stronger and shorten the ending",
          validate: (value) => validateRequired(value ?? ""),
        }),
      );
      return feedback === null ? null : feedback.trim();
    },
    async chooseFailure(
      context: FailureContext,
    ): Promise<FailureAction | null> {
      return valueOrNull(
        await clack.select<FailureAction>({
          message:
            context === "generation"
              ? "Generation failed"
              : "Revision failed",
          options: [
            { value: "retry", label: "Retry" },
            {
              value: "back",
              label:
                context === "generation"
                  ? "Return to form"
                  : "Return to post",
            },
            { value: "exit", label: "Exit" },
          ],
        }),
      );
    },
  };
}
