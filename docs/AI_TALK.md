# Villagers who talk for themselves (AI talk)

Villagers already live their own lives (the society simulation: needs, jobs, friendships, gossip,
news). **AI talk** adds a "💬 Talk freely" choice where a language model answers in the villager's
own words, from who they are and what has happened to them. It's off until you switch it on.

## Switching it on (about 5 minutes, free to start)
1. Make a free account at a provider with an OpenAI-compatible API that runs open-source models —
   for example **Groq** (https://console.groq.com): free tier, fast Llama models.
2. Create an API key there. **Don't paste it into chat or anywhere public.**
3. In Render (https://dashboard.render.com) → talesreach-server → Environment, add:
   - `AI_API_URL` = `https://api.groq.com/openai/v1`
   - `AI_API_KEY` = your key
   - `AI_MODEL` = `llama-3.1-8b-instant`
4. Save. Render restarts the server; "💬 Talk freely" appears in villagers' conversations.

Other providers work the same way (OpenRouter, Together, a self-hosted Ollama): set their base
URL, key and model name.

## Safety and cost
- The model only writes words: it can't give items or coins, change prices or move anyone.
- Under-18 players can only pick from the preset questions; nothing they type reaches the model.
- Questions and answers are filtered (links, phone numbers, social handles, blocked words,
  grooming-style questions); unsafe or out-of-character replies fall back to written lines.
- Each player can ask 40 questions a day, one every 4 seconds, and replies are short (cheap).
