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
