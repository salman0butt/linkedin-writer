import { runCli } from "./src/cli";
import { createClackTerminalUI } from "./src/clack-ui";
import { createWriterService } from "./src/writer";

async function main() {
  process.exitCode = await runCli({
    ui: createClackTerminalUI(),
    writer: createWriterService(),
    hasApiKey: Boolean(process.env.GROQ_API_KEY),
  });
}

main().catch(() => {
  console.error("Unexpected terminal writer failure.");
  process.exitCode = 1;
});
