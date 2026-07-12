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
