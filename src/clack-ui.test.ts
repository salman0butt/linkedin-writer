import { expect, mock, test } from "bun:test";

const textValues = [" Small language models ", " Beginner developers "];
const selectValues = ["conversational", 1];
const selectInputs: unknown[] = [];
const spinnerStop = mock((_message?: string) => undefined);
const spinnerError = mock((_message?: string) => undefined);

mock.module("@clack/prompts", () => ({
  intro: mock(() => undefined),
  outro: mock(() => undefined),
  note: mock(() => undefined),
  log: {
    error: mock(() => undefined),
    info: mock(() => undefined),
  },
  text: mock(async () => textValues.shift()),
  select: mock(async (input: unknown) => {
    selectInputs.push(input);
    return selectValues.shift();
  }),
  isCancel: (value: unknown) => typeof value === "symbol",
  spinner: mock(() => ({
    start: mock(() => undefined),
    message: mock(() => undefined),
    stop: spinnerStop,
    error: spinnerError,
  })),
}));

test("defaults automatic revision passes to one", async () => {
  const modulePath = "./clack-ui";
  const { createClackTerminalUI } = await import(modulePath);

  await createClackTerminalUI().collectOptions();

  expect(selectInputs[1]).toMatchObject({
    message: "Automatic revision passes",
    initialValue: 1,
  });
});

test("finalizes progress with the matching success or error state", async () => {
  spinnerStop.mockClear();
  spinnerError.mockClear();
  const modulePath = "./clack-ui";
  const { createClackTerminalUI } = await import(modulePath);
  const ui = createClackTerminalUI();

  ui.startProgress("Writing draft");
  ui.stopProgress("Post generated", true);
  ui.startProgress("Writing draft");
  ui.stopProgress("Generation failed", false);

  expect(spinnerStop).toHaveBeenCalledTimes(1);
  expect(spinnerStop).toHaveBeenCalledWith("Post generated");
  expect(spinnerError).toHaveBeenCalledTimes(1);
  expect(spinnerError).toHaveBeenCalledWith("Generation failed");
});
