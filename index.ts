import { createWriterGraph } from "./src/graph";

async function main() {
    const app = createWriterGraph({
        topic: "SLMs",
        audience: "beginner devs (0–2 years)",
        tone: "conversational",
        revisionPasses: 3,
    }).compile();

    const result = await app.invoke({
        messages: [],
        revisions: 0,
    });

    const lastMessage = result && result.messages && result.messages.length > 0
        ? result.messages[result.messages.length - 1]
        : undefined;

    console.log("Generated Post:", lastMessage?.content ?? "No generated post available");
}

main().catch((error) => {
    console.error("Error during execution:", error);
});
