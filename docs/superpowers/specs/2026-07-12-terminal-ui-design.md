# LinkedIn Writer Terminal UI Design

## Summary

Add a guided terminal interface to the existing Bun and LangGraph application. The interface will collect practical writing options, report progress while remote model calls run, display the generated LinkedIn post, and let the user revise the result or start another post.

The implementation will use `@clack/prompts`. It will remain a step-by-step command-line flow rather than a persistent full-screen terminal dashboard.

## Goals

- Replace the hardcoded topic in `index.ts` with interactive input.
- Collect a topic, target audience, tone, and revision-pass count.
- Make long-running model work visible through accurate progress messages.
- Let the user revise the current post, generate another post, or exit.
- Limit automatic revision passes so latency and model-call count are explicit.
- Keep terminal rendering separate from post-generation logic so both can be tested without a real terminal or Groq request.

## Non-goals

- A full-screen dashboard or React-based terminal application.
- Clipboard integration or file export.
- Persisting drafts between application runs.
- Streaming individual model tokens.
- Changing model providers or adding model selection.

## User Experience

The application starts with a `LinkedIn Writer` intro and runs the following flow:

1. Ask for a non-empty topic.
2. Ask for a non-empty target audience.
3. Select one of these tones:
   - Conversational
   - Professional
   - Educational
   - Story-driven
4. Select 0, 1, 2, or 3 automatic revision passes. The default is 1.
5. Display the exact model-call count before generation. The count is `1 + (revisionPasses * 2)` because each pass contains one critique and one rewrite.
6. Display progress messages as graph nodes run:
   - `Writing draft`
   - `Critiquing pass N`
   - `Applying revision N`
7. Display the completed post in a bordered terminal note.
8. Present an action menu:
   - `Revise this post`
   - `Generate another`
   - `Exit`

Choosing `Revise this post` asks for non-empty feedback and performs one focused writer-model call using the current post and that feedback. On success, the new post replaces the displayed post and the action menu appears again. Choosing `Generate another` returns to a fresh input form. Choosing `Exit` shows a short outro and terminates successfully.

Cancellation with `Ctrl+C` at any prompt is a normal exit and never prints a stack trace.

## Architecture

### Entry point

`index.ts` will only start the terminal application and handle an otherwise-unexpected top-level failure.

### Terminal interface

`src/cli.ts` will own all `@clack/prompts` calls. It will:

- collect and validate form values;
- start, update, and stop progress indicators;
- render generated posts;
- handle the post action loop;
- translate cancellation into a clean exit;
- present retry choices for recoverable generation failures.

The terminal operations used by the flow will be exposed through a small `TerminalUI` interface and passed into the application flow. The production adapter will use Clack; tests will substitute a scripted adapter without controlling a real TTY.

### Writer service

`src/writer.ts` will expose UI-independent operations:

```ts
generatePost(options, onProgress): Promise<string>
revisePost(post, feedback, onProgress): Promise<string>
```

`generatePost` will build and execute the configured graph, extract the final AI post, and reject empty model output. `revisePost` will make one model call with a focused revision prompt. Neither operation will import Clack or print to the terminal.

The model dependency will be injectable, with the existing Groq model used by default. Tests will use a deterministic fake model.

### Graph

`src/graph.ts` will create a graph for a supplied generation configuration instead of exporting one graph with a hardcoded revision threshold. The graph state will carry the revision counter and enough configuration to enforce the requested number of passes.

The routing rule will end when completed revisions are greater than or equal to `revisionPasses`. This gives these exact request counts:

| Revision passes | Writer calls | Critique calls | Total calls |
| ---: | ---: | ---: | ---: |
| 0 | 1 | 0 | 1 |
| 1 | 2 | 1 | 3 |
| 2 | 3 | 2 | 5 |
| 3 | 4 | 3 | 7 |

Tone and audience will be incorporated into the writer instructions. Each critique will receive only the latest draft. Each rewrite will receive the latest draft and its corresponding critique instead of the complete accumulated history. This bounds prompt growth across passes.

### Shared types

A focused type module will define:

```ts
type WriterTone = "conversational" | "professional" | "educational" | "story-driven";

interface WriterOptions {
  topic: string;
  audience: string;
  tone: WriterTone;
  revisionPasses: 0 | 1 | 2 | 3;
}
```

Progress will use structured events rather than display strings so the terminal layer controls wording.

## Data Flow

1. The terminal layer collects and validates `WriterOptions`.
2. It shows the calculated model-call count and starts a spinner.
3. The writer service executes the graph and emits structured progress events.
4. The terminal layer maps each event to a spinner message.
5. The writer service returns a non-empty final post.
6. The terminal displays the post and enters the action loop.
7. Manual feedback is sent with the current post to `revisePost`; automatic critique passes are not rerun.

## Error Handling

- Before prompting, the application checks that `GROQ_API_KEY` is present. If absent, it displays a concise setup message and exits unsuccessfully.
- Topic, audience, and manual feedback reject blank or whitespace-only input inline.
- If initial generation fails, the spinner stops and the user can retry the same options, return to the form, or exit.
- If manual revision fails, the current post remains unchanged and available. The user can retry, return to the action menu, or exit.
- Empty model output is handled as a generation failure rather than displayed as a blank post.
- User cancellation exits cleanly. Unexpected failures retain a useful error message but do not expose environment secrets.

## Testing Strategy

Tests will use Bun's test runner and will not require network access.

- Validate non-empty input behavior and the four allowed revision counts.
- Verify model-call count calculation for 0–3 passes.
- Verify writer prompts include the selected topic, audience, and tone.
- Run the graph with a fake model and assert exact writer and critique counts for every revision setting.
- Assert progress events occur in the correct order.
- Assert only the latest draft and corresponding critique are sent to rewrite calls.
- Test successful generation, manual revision, generate-another, and exit flows with a scripted terminal adapter.
- Test cancellation, missing API key, initial generation failure, retry, and failed manual revision.
- Verify empty model content is rejected and that a failed manual revision preserves the prior post.

## Dependencies and Commands

- Add `@clack/prompts` as the only runtime UI dependency.
- Continue using Bun for installation, execution, and tests.
- The normal entry command remains `bun run index.ts`.

## Acceptance Criteria

- Running `bun run index.ts` opens the guided form instead of using a hardcoded topic.
- All selected options affect generation as designed.
- Progress remains visible during every model call.
- Automatic revision counts exactly match the selected 0–3 passes.
- The final post is non-empty and appears before the action menu.
- Revise, generate-another, exit, retry, and cancellation paths behave as specified.
- Automated tests pass without calling Groq.
