# Herald news in your Discord server (task 3.8)

The game server can post every line of the Herald (weddings, new guilds and halls, big
bounties, outlaws brought to justice, "first in the realm") into a channel of your Discord
server. It uses a Discord **webhook**: no bot account, no code, about two minutes.

1. In Discord, open your server, then the channel you want (for example `#herald`).
2. Click the gear (Edit Channel) → **Integrations** → **Webhooks** → **New Webhook**.
3. Name it "The Talesreach Herald" (optional), then **Copy Webhook URL**.
4. Open https://dashboard.render.com → **talesreach-server** → **Environment**.
5. Add a variable: key `DISCORD_WEBHOOK_URL`, value = the URL you copied. Save.
   Render restarts the server; news starts appearing in the channel.

Keep the webhook URL private (anyone who has it can post in that channel). To stop the posts,
delete the variable on Render or delete the webhook in Discord.

How it behaves:
- Only real Discord webhook addresses are accepted; anything else is ignored.
- Lines are batched (at most one post every 5 seconds, up to 5 lines each), and mentions are
  switched off, so it can never ping `@everyone`.
- Players under 18 are never named — the line says "a young adventurer" instead.
