const LETTERS = new Set(["A", "B", "C", "D", "E"]);
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const SESSION_PATTERN = /^[a-f0-9-]{36}$/;
const PREVIEW_PATH = /^\/preview\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const LEASE_MS = 8000;
const PREVIEW_TTL_MS = 30000;
const MAX_SDP_BYTES = 16 * 1024;
const APP_ORIGIN = "https://owlrc.github.io";
const EXTENSION_ORIGIN = /^(?:chrome|moz|safari-web)-extension:\/\/[a-z0-9-]+$/i;
const READ_ROUTES = new Set(["GET /state", "GET /preview", "PUT /preview/:id"]);
const WRITE_ROUTES = new Set(["POST /session", "PUT /state", "POST /preview", "GET /preview/:id"]);

function authorized(request, token) {
    const supplied = request.headers.get("Authorization");
    const expected = `Bearer ${token}`;
    if (supplied?.length !== expected.length) return false;

    let difference = 0;
    for (let index = 0; index < expected.length; index++) {
        difference |= supplied.charCodeAt(index) ^ expected.charCodeAt(index);
    }
    return difference === 0;
}

async function boundedJson(request, maxBytes) {
    if (!request.body) throw new SyntaxError("missing request body");
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let byteLength = 0;
    let text = "";
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            byteLength += value.byteLength;
            if (byteLength > maxBytes) {
                await reader.cancel();
                throw new SyntaxError("request body too large");
            }
            text += decoder.decode(value, { stream: true });
        }
        return JSON.parse(text + decoder.decode()) ?? {};
    } finally {
        reader.releaseLock();
    }
}

async function previewSdp(request, field) {
    // Escaped line breaks add overhead in the JSON encoding of an SDP.
    const body = await boundedJson(request, MAX_SDP_BYTES + 4096);
    const sdp = body[field];
    if (typeof sdp !== "string" || new TextEncoder().encode(sdp).byteLength > MAX_SDP_BYTES ||
        !/^v=0\r?\n/.test(sdp) || !/^m=application /m.test(sdp) || /^m=(?!application )/m.test(sdp)) {
        throw new SyntaxError("invalid preview description");
    }
    return sdp;
}

async function previewSignal(route, id, request, db, reply) {
    const now = Date.now();
    if (route === "POST /preview") {
        const offer = await previewSdp(request, "offer");
        const nextId = crypto.randomUUID();
        await db.prepare(`
            CREATE TABLE IF NOT EXISTS preview_signal (
                slot INTEGER PRIMARY KEY CHECK (slot = 1),
                id TEXT NOT NULL,
                offer TEXT NOT NULL,
                answer TEXT,
                expires_at INTEGER NOT NULL
            ) STRICT
        `).run();
        await db.prepare(`
            INSERT INTO preview_signal (slot, id, offer, answer, expires_at)
            VALUES (1, ?, ?, NULL, ?)
            ON CONFLICT(slot) DO UPDATE SET
                id = excluded.id, offer = excluded.offer, answer = NULL, expires_at = excluded.expires_at
        `).bind(nextId, offer, now + PREVIEW_TTL_MS).run();
        return reply(200, { id: nextId });
    }

    if (route === "GET /preview") {
        let row;
        try {
            row = await db.prepare("SELECT id, offer, expires_at FROM preview_signal WHERE slot = 1").first();
        } catch (error) {
            // The table is created by the phone's first offer.
            if (!String(error).includes("no such table: preview_signal")) throw error;
        }
        if (row && row.expires_at > now) return reply(200, { id: row.id, offer: row.offer });
        if (row) await db.prepare("DELETE FROM preview_signal WHERE slot = 1 AND expires_at <= ?").bind(now).run();
        return reply(200, { id: null });
    }

    if (route === "GET /preview/:id") {
        const row = await db.prepare(`
            SELECT answer FROM preview_signal WHERE slot = 1 AND id = ? AND expires_at > ?
        `).bind(id, now).first();
        return row ? reply(200, { answer: row.answer }) : reply(404, { error: "preview offer expired or replaced" });
    }

    const answer = await previewSdp(request, "answer");
    const result = await db.prepare(`
        UPDATE preview_signal SET answer = ?
        WHERE slot = 1 AND id = ? AND expires_at > ? AND answer IS NULL
    `).bind(answer, id, now).run();
    return result.meta.changes === 1
        ? reply(200, { ok: true })
        : reply(409, { error: "preview offer expired, replaced, or already answered" });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const previewId = url.pathname.match(PREVIEW_PATH)?.[1];
        const path = previewId ? "/preview/:id" : url.pathname;
        const route = `${request.method} ${path}`;
        const origin = request.headers.get("Origin");
        const appOrigin = origin === APP_ORIGIN || origin === url.origin;
        const headers = { "Cache-Control": "no-store", Vary: "Origin" };
        const reply = (status, data) => Response.json(data, { status, headers });

        if (request.method === "OPTIONS") {
            const method = request.headers.get("Access-Control-Request-Method");
            if (!appOrigin || !WRITE_ROUTES.has(`${method} ${path}`)) {
                return reply(403, { error: "browser request is not allowed" });
            }
            return new Response(null, {
                status: 204,
                headers: {
                    ...headers,
                    Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
                    "Access-Control-Allow-Origin": origin,
                    "Access-Control-Allow-Methods": method,
                    "Access-Control-Allow-Headers": "Authorization, Content-Type",
                    "Access-Control-Max-Age": "600",
                },
            });
        }

        const reading = READ_ROUTES.has(route);
        const writing = WRITE_ROUTES.has(route);
        if (!reading && !writing) return reply(404, { error: "unknown route" });
        if (writing) {
            if (appOrigin) {
                headers["Access-Control-Allow-Origin"] = origin;
            } else if (origin !== null && !EXTENSION_ORIGIN.test(origin)) {
                return reply(403, { error: "browser origin is not allowed" });
            }
        }

        if (!env.LED_DB || !TOKEN_PATTERN.test(env.LED_READ_TOKEN) ||
            !TOKEN_PATTERN.test(env.LED_WRITE_TOKEN) || env.LED_READ_TOKEN === env.LED_WRITE_TOKEN) {
            return reply(503, { error: "relay setup is incomplete" });
        }
        if (!authorized(request, reading ? env.LED_READ_TOKEN : env.LED_WRITE_TOKEN)) {
            return reply(401, { error: "incorrect relay key" });
        }

        try {
            if (path.startsWith("/preview")) {
                return await previewSignal(route, previewId, request, env.LED_DB, reply);
            }
            if (route === "GET /state") {
                const row = await env.LED_DB.prepare(
                    "SELECT choice, expires_at FROM led_state WHERE id = 1",
                ).first();
                if (!row || row.expires_at <= Date.now()) return reply(200, { choice: null });
                return reply(200, { choice: row.choice });
            }
            if (route === "POST /session") {
                const session = crypto.randomUUID();
                await env.LED_DB.prepare(`
                    INSERT INTO led_state (id, session, sequence, choice, expires_at)
                    VALUES (1, ?, 0, NULL, 0)
                    ON CONFLICT(id) DO UPDATE SET
                        session = excluded.session, sequence = 0, choice = NULL, expires_at = 0
                `).bind(session).run();
                return reply(200, { session });
            }

            const { session, sequence, choice } = await boundedJson(request, 300);
            if (typeof session !== "string" || !SESSION_PATTERN.test(session) ||
                !Number.isSafeInteger(sequence) || sequence < 1 ||
                (choice !== null && !LETTERS.has(choice))) {
                return reply(400, { error: "invalid update" });
            }

            const result = await env.LED_DB.prepare(`
                UPDATE led_state SET sequence = ?, choice = ?, expires_at = ?
                WHERE id = 1 AND session = ? AND sequence < ?
            `).bind(sequence, choice, Date.now() + LEASE_MS, session, sequence).run();
            return result.meta.changes === 1
                ? reply(200, { ok: true })
                : reply(409, { error: "session replaced or update already processed" });
        } catch (error) {
            if (error instanceof SyntaxError) return reply(400, { error: "invalid request body" });
            return reply(503, { error: "relay database unavailable" });
        }
    },
};
