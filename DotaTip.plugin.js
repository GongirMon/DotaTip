/**
 * @name DotaTip
 * @author gongir_mon
 * @description Well Played!
 * @version 1.6.0
 */

const fs = require("fs");
const path = require("path");
const CDN = "https://cdn." + "discordapp.com";
const MIME = { ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".webm": "audio/webm" };

module.exports = class DotaTip {
    constructor() {
        this.unpatches = [];
        this.cooldownMs = 4000;
        this.lastTipAt = 0;
        this.lastIncoming = new Map();
        this.styleId = "dota-tip-plugin-styles";
        this.overlayId = "dota-tip-banner-container";
        this.ws = null;
        this.wsGuild = null;
        this.reconnectTimer = null;
        this.guildTimer = null;
        this.stopped = false;
        this.settings = Object.assign(
            {
                soundDataUrl: "",
                soundFileName: "tip.mp3 (plugins folder)",
                volume: 0.8,
                relayUrl: "wss://dotatip-relay.dotatip.workers.dev"
            },
            BdApi.Data.load("DotaTip", "settings") || {}
        );
    }


    save() {
        try { BdApi.Data.save("DotaTip", "settings", this.settings); } catch (_) {}
    }

    store(name) {
        return BdApi.Webpack.getStore(name);
    }

    start() {
        this.stopped = false;
        this.injectStyles();
        this.patchMenus();
        this.connectRelay();
        this.guildTimer = setInterval(() => {
            const gid = this.store("SelectedGuildStore")?.getGuildId?.() || null;
            if (gid !== this.wsGuild) this.connectRelay();
        }, 1500);
        BdApi.UI.showToast("DotaTip enabled!", { type: "success" });
    }

    stop() {
        this.stopped = true;
        this.unpatches.forEach((fn) => { try { fn(); } catch (_) {} });
        this.unpatches = [];
        clearInterval(this.guildTimer);
        clearTimeout(this.reconnectTimer);
        this.guildTimer = null;
        this.reconnectTimer = null;
        if (this.ws) {
            try { this.ws.close(); } catch (_) {}
            this.ws = null;
        }
        this.wsGuild = null;
        [this.styleId, this.overlayId].forEach((id) => document.getElementById(id)?.remove());
    }

    getSettingsPanel() {
        const panel = document.createElement("div");
        panel.className = "dota-tip-panel";
        const info = document.createElement("div");
        info.textContent = "Sound: " + this.settings.soundFileName;
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "audio/*";
        input.hidden = true;
        input.onchange = () => {
            const file = input.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result !== "string") return;
                this.settings.soundDataUrl = reader.result;
                this.settings.soundFileName = file.name;
                this.save();
                info.textContent = "Sound: " + file.name;
            };
            reader.readAsDataURL(file);
        };
        const mkBtn = (label, fn) => {
            const b = document.createElement("button");
            b.className = "dota-tip-btn";
            b.textContent = label;
            b.onclick = fn;
            return b;
        };
        const row = document.createElement("div");
        row.className = "dota-tip-controls";
        row.append(
            input,
            mkBtn("Choose file", () => input.click()),
            mkBtn("Test", () => this.playSound()),
            mkBtn("Reset sound", () => {
                this.settings.soundDataUrl = "";
                this.settings.soundFileName = "tip.mp3 (plugins folder)";
                this.save();
                info.textContent = "Sound: " + this.settings.soundFileName;
            })
        );
        const volWrap = document.createElement("div");
        volWrap.className = "dota-tip-vol";
        const volHead = document.createElement("div");
        volHead.className = "dota-tip-vol-head";
        const volTitle = document.createElement("span");
        volTitle.textContent = "Volume";
        const volVal = document.createElement("span");
        volVal.className = "dota-tip-vol-val";
        const vol = document.createElement("input");
        vol.type = "range";
        vol.className = "dota-tip-range";
        vol.min = "0";
        vol.max = "100";
        vol.step = "1";
        const initPct = Math.round(Math.min(1, Math.max(0, Number(this.settings.volume) ?? 0.8)) * 100);
        const syncVol = (pct) => {
            vol.value = String(pct);
            vol.style.setProperty("--p", pct + "%");
            volVal.textContent = pct + "%";
        };
        syncVol(initPct);
        vol.oninput = () => {
            const pct = Number(vol.value);
            syncVol(pct);
            this.settings.volume = pct / 100;
            this.save();
        };
        volHead.append(volTitle, volVal);
        volWrap.append(volHead, vol);
		const relayInput = document.createElement("input");
        relayInput.type = "text";
        relayInput.className = "dota-tip-btn";
        relayInput.placeholder = "wss://...";
        relayInput.value = this.settings.relayUrl || "";
        relayInput.onchange = () => {
            this.settings.relayUrl = relayInput.value.trim();
            this.save();
            this.connectRelay();
        };
        panel.append(relayInput);
        panel.append(info, row, volWrap);
        return panel;
    }

    patchMenus() {
        this.unpatches.forEach((fn) => { try { fn(); } catch (_) {} });
        this.unpatches = [];
        for (const navId of ["user-context", "user-profile-actions", "guild-header-popout"]) {
            this.unpatches.push(
                BdApi.ContextMenu.patch(navId, (tree, props) => {
                    const user = props?.user;
                    const list = tree?.props?.children;
                    if (!user || !Array.isArray(list)) return;
                    if (list.some((item) => item?.props?.id === "dota-tip-user")) return;
                    list.push(
                        BdApi.ContextMenu.buildItem({ type: "separator" }),
                        BdApi.ContextMenu.buildItem({
                            type: "text",
                            id: "dota-tip-user",
                            label: "Tip",
                            action: () => this.triggerTip(user)
                        })
                    );
                })
            );
        }
    }
    nameOf(u, fallback) {
        return u?.globalName || u?.global_name || u?.username || fallback;
    }

    avatarOf(u, fallbackId) {
        if (typeof u?.getAvatarURL === "function") {
            try { return u.getAvatarURL(undefined, 128, true); } catch (_) {}
        }
        const id = u?.id || fallbackId;
        if (id && u?.avatar) {
            const ext = u.avatar.startsWith("a_") ? "gif" : "png";
            return CDN + "/avatars/" + id + "/" + u.avatar + "." + ext + "?size=128";
        }
        try {
            return CDN + "/embed/avatars/" + (id ? Number((BigInt(id) >> 22n) % 6n) : 0) + ".png";
        } catch (_) {
            return CDN + "/embed/avatars/0.png";
        }
    }

    connectRelay() {
        clearTimeout(this.reconnectTimer);
        if (this.ws) {
            try { this.ws.onclose = null; this.ws.close(); } catch (_) {}
            this.ws = null;
        }
        const gid = this.store("SelectedGuildStore")?.getGuildId?.() || null;
        this.wsGuild = gid;
        const base = String(this.settings.relayUrl || "").trim().replace(/\/+$/, "");
        if (this.stopped || !gid || !base.startsWith("wss://")) return;
        const ws = new WebSocket(base + "/?guild=" + encodeURIComponent(gid));
        this.ws = ws;
        ws.onmessage = (ev) => this.handleRelayPacket(ev.data);
        ws.onclose = () => {
            if (this.stopped || this.ws !== ws) return;
            const delay = 3000 + Math.floor(Math.random() * 2000);
            this.reconnectTimer = setTimeout(() => this.connectRelay(), delay);
        };
    }

    handleRelayPacket(raw) {
        let data;
        try { data = JSON.parse(String(raw)); } catch (_) { return; }
        if (data?.type !== "tip" || !data.from || !data.to) return;
        const users = this.store("UserStore");
        const me = users?.getCurrentUser();
        if (me && String(data.from) === String(me.id)) return;
        const prev = this.lastIncoming.get(data.from) || 0;
        if (Date.now() - prev < 4000) return;
        this.lastIncoming.set(data.from, Date.now());
        const sender = users?.getUser?.(data.from);
        const target = users?.getUser?.(data.to);
        this.playSound();
        this.showBanner(
            this.nameOf(sender, "ID " + data.from),
            this.avatarOf(sender, data.from),
            this.nameOf(target, "ID " + data.to),
            this.avatarOf(target, data.to)
        );
    }

    triggerTip(target) {
        const wait = Math.ceil((this.cooldownMs - (Date.now() - this.lastTipAt)) / 1000);
        if (wait > 0) {
            BdApi.UI.showToast("Tip on cooldown: " + wait + "s left", { type: "warning" });
            return;
        }
        this.lastTipAt = Date.now();
        const me = this.store("UserStore")?.getCurrentUser();
        this.playSound();
        this.showBanner(
            this.nameOf(me, "You"),
            this.avatarOf(me, me?.id),
            this.nameOf(target, "Player"),
            this.avatarOf(target, target.id)
        );
        if (this.ws?.readyState === WebSocket.OPEN && me?.id && target?.id) {
            this.ws.send(JSON.stringify({
                type: "tip",
                from: String(me.id),
                to: String(target.id)
            }));
        }
    }


        showBanner(sName, sAva, tName, tAva) {
        let box = document.getElementById(this.overlayId);
        if (!box) {
            box = document.createElement("div");
            box.id = this.overlayId;
            document.body.appendChild(box);
        }
        while (box.children.length >= 4) box.firstChild.remove();
        const mkSide = (name, src, cls) => {
            const col = document.createElement("div");
            col.className = "dota-tip-side";
            const img = document.createElement("img");
            img.className = "dota-tip-portrait";
            img.src = src;
            img.alt = name;
            img.onerror = () => { img.onerror = null; img.src = CDN + "/embed/avatars/0.png"; };
            const label = document.createElement("div");
            label.className = "dota-tip-nick " + cls;
            label.textContent = name;
            col.append(img, label);
            return col;
        };
        const card = document.createElement("div");
        card.className = "dota-tip-banner";
        const mid = document.createElement("div");
        mid.className = "dota-tip-mid";
        const title = document.createElement("div");
        title.className = "dota-tip-title";
        title.textContent = "TIPPED";
        const amount = document.createElement("div");
        amount.className = "dota-tip-amount";
        const icon = document.createElement("canvas");
        icon.width = 48;
        icon.height = 56;
        icon.className = "dota-tip-shard";
        const ctx = icon.getContext("2d");
                const poly = (pts, fill) => {
            ctx.beginPath();
            ctx.moveTo(pts[0][0] * 2, pts[0][1] * 2);
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * 2, pts[i][1] * 2);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
        };
        poly([[12, 1], [3, 9], [12, 9]], "#b84404");
        poly([[12, 1], [21, 9], [12, 9]], "#9a3504");
        poly([[3, 9], [12, 9], [5, 14]], "#f97316");
        poly([[21, 9], [12, 9], [19, 14]], "#ea580c");
        poly([[11.3, 1.5], [12.7, 1.5], [12.4, 9.6], [11.6, 9.6]], "#fff7ed");
        poly([[5, 14], [3, 21], [12, 27]], "#fde68a");
        poly([[3.5, 20.5], [6, 15.5], [8.5, 21.5]], "#fef9c3");
        poly([[19, 14], [21, 21], [12, 27]], "#7c4a1d");
        poly([[12, 9], [5, 14], [12, 27]], "#fb923c");
        poly([[12, 9], [19, 14], [12, 27]], "#c2410c");
        poly([[11.5, 9.5], [12.4, 9.5], [12, 25]], "#fef08a");

        const num = document.createElement("span");
        num.textContent = "50";
        amount.append(icon, num);
        mid.append(title, amount);
        card.append(
            mkSide(sName, sAva, "dota-tip-from"),
            mid,
            mkSide(tName, tAva, "dota-tip-to")
        );
        box.appendChild(card);
        setTimeout(() => {
            card.classList.add("dota-tip-hide");
            setTimeout(() => card.remove(), 350);
        }, 3800);
    }

    playSound() {
        let src = this.settings.soundDataUrl;
        if (!src) {
            try {
                for (const ext of Object.keys(MIME)) {
                    const p = path.join(BdApi.Plugins.folder, "tip" + ext);
                    if (fs.existsSync(p)) {
                        src = "data:" + MIME[ext] + ";base64," + fs.readFileSync(p).toString("base64");
                        break;
                    }
                }
            } catch (_) {}
        }
        const rawVol = Number(this.settings.volume); 
		const vol = Number.isFinite(rawVol) ? Math.min(1, Math.max(0, rawVol)) : 0.8;
        if (src) {
            const audio = new Audio(src);
            audio.volume = vol;
            audio.play().catch(() => this.playSynth(vol));
            return;
        }
        this.playSynth(vol);
    }

    playSynth(vol) {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            const ctx = new Ctx();
            const now = ctx.currentTime;
            [880, 1174.66, 1567.98].forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const g = ctx.createGain();
                osc.type = "triangle";
                osc.frequency.setValueAtTime(freq, now + i * 0.065);
                g.gain.setValueAtTime(0.001, now + i * 0.065);
                g.gain.exponentialRampToValueAtTime(Math.max(0.002, 0.18 * vol), now + i * 0.065 + 0.015);
                g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.065 + 0.42);
                osc.connect(g);
                g.connect(ctx.destination);
                osc.start(now + i * 0.065);
                osc.stop(now + i * 0.065 + 0.45);
            });
            setTimeout(() => ctx.close().catch(() => {}), 700);
        } catch (_) {}
    }

    injectStyles() {
        if (document.getElementById(this.styleId)) return;
        const style = document.createElement("style");
        style.id = this.styleId;
        style.textContent = [
            "#" + this.overlayId + "{position:fixed;right:14px;top:96px;z-index:99999;display:flex;flex-direction:column;gap:8px;pointer-events:none}",
            ".dota-tip-banner{width:316px;padding:8px 10px 7px;display:grid;grid-template-columns:104px 1fr 104px;align-items:center;gap:8px;background:radial-gradient(ellipse at 50% 45%,#283135 0%,#151b1e 68%,#0f1417 100%);border:1px solid #38444a;box-shadow:0 10px 26px #000c,inset 0 1px 0 #ffffff14;font-family:'gg sans',system-ui,sans-serif;animation:dotaTipIn .22s ease-out;transition:opacity .3s,transform .3s}",
            ".dota-tip-hide{opacity:0;transform:translateX(28px)}",
            ".dota-tip-side{display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0}",
            ".dota-tip-portrait{width:104px;height:58px;object-fit:cover;background:#0d1114;border:1px solid #070a0c;box-shadow:0 1px 4px #000a;display:block}",
            ".dota-tip-nick{width:100%;font-size:12px;font-weight:700;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 2px #000}",
            ".dota-tip-from{color:#d8d64a}",
            ".dota-tip-to{color:#5cd6b8}",
            ".dota-tip-mid{display:flex;flex-direction:column;align-items:center;gap:4px}",
            ".dota-tip-title{font-size:13px;font-weight:600;letter-spacing:.1em;color:#e5ecee;text-shadow:0 1px 3px #000}",
            ".dota-tip-amount{display:flex;align-items:center;gap:5px;font-size:14px;font-weight:800;color:#ffffff;text-shadow:0 1px 3px #000;font-variant-numeric:tabular-nums}",
            ".dota-tip-shard{width:14px;height:16px;display:block;object-fit:contain;filter:drop-shadow(0 0 5px #f97316aa)}",
            ".dota-tip-panel{padding:12px;color:var(--text-normal);display:flex;flex-direction:column;gap:12px;font-size:13px}",
            ".dota-tip-controls{display:flex;gap:8px;flex-wrap:wrap}",
            ".dota-tip-btn{padding:6px 12px;border-radius:6px;border:1px solid #59697a;background:#0e151d;color:#f1f5f9;cursor:pointer;font-size:13px;font-weight:600}",
            ".dota-tip-vol{display:flex;flex-direction:column;gap:6px;max-width:340px}",
            ".dota-tip-vol-head{display:flex;justify-content:space-between;font-weight:600}",
            ".dota-tip-vol-val{color:#ffd166;font-variant-numeric:tabular-nums}",
            ".dota-tip-range{-webkit-appearance:none;appearance:none;width:100%;height:6px;border-radius:999px;background:linear-gradient(90deg,#f0c05a var(--p,80%),#25303d var(--p,80%));outline:none;cursor:pointer}",
            ".dota-tip-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:16px;height:16px;border-radius:50%;background:#ffd166;border:2px solid #0c1218;box-shadow:0 0 8px #f0c05a88}",
            "@keyframes dotaTipIn{0%{opacity:0;transform:translateX(36px)}100%{opacity:1;transform:translateX(0)}}"
        ].join(" ");
        document.head.appendChild(style);
    }

};
