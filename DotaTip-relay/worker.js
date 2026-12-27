import { DurableObject } from "cloudflare:workers";

const SNOWFLAKE = /^\d{15,22}$/;

export default {
    async fetch(req, env) {
        if (req.headers.get("Upgrade") !== "websocket") {
            return new Response("DotaTip relay OK", { status: 200 });
        }
        const url = new URL(req.url);
        const guild = url.searchParams.get("guild") || "";
        if (!SNOWFLAKE.test(guild)) {
            return new Response("Invalid guild id", { status: 400 });
        }
        const id = env.ROOMS.idFromName(guild);
        return env.ROOMS.get(id).fetch(req);
    }
};

export class TipRoom extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }

    async fetch() {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ lastTip: 0 });
        return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(ws, raw) {
        if (typeof raw !== "string" || raw.length > 512) return;
        const meta = ws.deserializeAttachment() || { lastTip: 0 };
        const now = Date.now();
        if (now - meta.lastTip < 4000) return;

        let data;
        try { data = JSON.parse(raw); } catch (_) { return; }
        if (data?.type !== "tip" || !SNOWFLAKE.test(data.from) || !SNOWFLAKE.test(data.to)) return;

        meta.lastTip = now;
        ws.serializeAttachment(meta);

        const out = JSON.stringify({ type: "tip", from: data.from, to: data.to });
        for (const peer of this.ctx.getWebSockets()) {
            if (peer === ws) continue;
            try { peer.send(out); } catch (_) {}
        }
    }

    async webSocketClose(ws, code, reason) {
        try { ws.close(code, reason); } catch (_) {}
    }
}
