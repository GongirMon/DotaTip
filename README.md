THERE IS COIN SOUND NOW FOR BETTER EXPERIENCE

DotaTip

How to install

1. Download Dotatip.plugin.js.
2. Drop it into your BetterDiscord plugins folder (Discord Settings -> BetterDiscord -> Plugins -> Open Plugins Folder).
3. Turn on DotaTip in the list (press Ctrl + R if it does not show up right away).
4. Right-click someone on a server and click Tip.

No sign-up or setup needed. The plugin connects to my shared relay at wss://dotatip-relay.dotatip.workers.dev, so it works right away.

Custom sound

- In plugin settings (Plugins -> DotaTip) you can pick any audio file, check it with Test, and change the volume.
- Or just drop a file named tip.mp3 (.ogg, .wav, and .webm work too) into the plugins folder next to the plugin. If there is no file, it plays a built-in sound.

What gets sent over the network

When you click Tip, the plugin sends a short message:

{
  "type": "tip",
  "from": "SENDER_USER_ID",
  "to": "TARGET_USER_ID"
}

When connecting, it also sends the current server ID (?guild=...) so only people on the same server who also have the plugin see the tip. Tokens, passwords, usernames, and chat messages are never sent or saved.

Self-hosting a relay on Cloudflare (optional)

Regular users can skip this part, everything already runs on my server.

worker.js and wrangler.jsonc sit in the root of this repo as a backup. Use them if you do not want to rely on someone else's server, want a separate room just for friends, or if my free Cloudflare limit ever runs out. You do not need to keep your PC running: you only use it once to upload the two files to Cloudflare's free tier (no card or custom domain needed).

1. Create a free Cloudflare account, go to Compute -> Workers & Pages, and pick a free *.workers.dev subdomain.
2. Install Node.js (LTS) if you do not have it yet.
3. Make a folder called dotatip-relay and copy wrangler.jsonc and worker.js from this repo into it.
4. Open a terminal inside that folder and log in to Cloudflare:

   npx wrangler login

   On Windows, if PowerShell blocks npx, run npx.cmd instead.
5. Deploy the files:

   npx wrangler deploy

   The terminal prints a URL like https://dotatip-relay.your-subdomain.workers.dev. Opening it in a browser shows DotaTip relay OK. After that you can close the terminal, it runs on its own.
6. Change https:// to wss://, paste it into the relay field in plugin settings (Plugins -> DotaTip), and send the same URL to your friends.
