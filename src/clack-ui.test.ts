import { expect, mock, test } from "bun:test";

const textValues = [" Small language models ", " Beginner developers "];
const selectValues = ["conversational", 1];
const selectInputs: unknown[] = [];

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
    stop: mock(() => undefined),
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
