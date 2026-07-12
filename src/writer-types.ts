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
