import { HumanMessage } from '@langchain/core/messages';
import { graph } from './src/graph'

async function main() {
    const app = graph.compile();

    const result = await app.invoke({
        messages: [new HumanMessage("write me a linkeind post for SLMs")],
    });

    const lastMessage = result && result.messages && result.messages.length > 0
        ? result.messages[result.messages.length - 1]
        : undefined;

    console.log("Generated Post:", lastMessage?.content ?? "No generated post available");
}

main().catch((error) => {
    console.error("Error during execution:", error);
});