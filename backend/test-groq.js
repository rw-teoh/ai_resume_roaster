
import "dotenv/config";
import Groq from "groq-sdk";

const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY,
});

async function testGroq() {
    try {
        const completion = await groq.chat.completions.create({
            messages: [
                {
                    role: "user",
                    content: "Give me three tips for improving a software engineering resume."
                }
            ],
            model: "openai/gpt-oss-20b",
        });

        console.log("Groq API connected successfully!");
        console.log(completion.choices[0].message.content);

    } catch (error) {
        console.error("Groq API error:", error.message);
    }
}

testGroq();
