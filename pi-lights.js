const FRAME_INTERVAL = 200;
const MAX_JPEG_BYTES = 48 * 1024;
const HEARTBEAT_INTERVAL = 4000;
const IDENTIFIER = /^[a-f0-9-]{36}$/;

export function relayOrigin(value) {
    if (!value.trim()) return "";
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash) {
        throw new Error("Enter the HTTPS address of your Cloudflare Worker.");
    }
    return url.origin;
}

function optionLabels(text) {
    return new Set(Array.from(
        text.matchAll(/(?:^|[\s;,])(?:\(([A-E])\)|([A-E])[ \t]*(?:[):：、]|[.–—-](?=\s|$)))/gi),
        match => (match[1] || match[2]).toUpperCase(),
    ));
}

export function answerLetter(result) {
    if (!["high", "medium"].includes(result.confidence)) return null;
    const choices = optionLabels(result.question);
    if (choices.size < 2) return null;

    const text = result.answer.replace(/\*\*|__/g, "").trim()
        .replace(/^(?:the\s+)?(?:correct\s+)?answer\b(?:\s+is\b)?\s*[:：]?\s*/i, "");
    const prefix = text.match(/^(?:option\s+([A-E])\b|\(([A-E])\)|([A-E])(?:[ \t]*(?:[):：、]|[.–—-](?=\s|$))|$))/i);
    if (!prefix) return null;

    const letter = (prefix[1] || prefix[2] || prefix[3]).toUpperCase();
    const remainder = text.slice(prefix[0].length).trim();
    const otherOptions = Array.from(remainder.matchAll(/\boption\s+([A-E])\b/gi), match => match[1].toUpperCase());
    if (!choices.has(letter) || [...otherOptions, ...optionLabels(remainder)].some(label => label !== letter) ||
        /^(?:[.):：–—-]\s*)?(?:and\b|or\b|[,/+&])\s*\(?[A-E]\b/i.test(remainder)) {
        return null;
    }
    return letter;
}

function relayClient(origin, token) {
    return async (path, method = "GET", body, keepalive = false, signal) => {
        const controller = new AbortController();
        const abort = () => controller.abort();
        if (signal?.aborted) abort();
        signal?.addEventListener("abort", abort, { once: true });
        const timeout = setTimeout(abort, 4000);
        try {
            const response = await fetch(origin + path, {
                method,
                body: body === undefined ? undefined : JSON.stringify(body),
                headers: {
                    Authorization: `Bearer ${token}`,
                    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
                },
                credentials: "omit",
                redirect: "error",
                cache: "no-store",
                keepalive,
                signal: controller.signal,
            });
            if (!response.ok) {
                const error = new Error(`Cloudflare returned HTTP ${response.status}.`);
                error.status = response.status;
                throw error;
            }
            return await response.json();
        } finally {
            clearTimeout(timeout);
            signal?.removeEventListener("abort", abort);
        }
    };
}

function errorText(error) {
    if ([401, 403].includes(error.status)) return "Check your Cloudflare Write key and Worker setup.";
    if (error.status === 409) return "Close other Question Solver Pi tabs and reload this one.";
    return "Check your internet connection and Cloudflare Worker.";
}

function answerLights(request, report) {
    let session = null;
    let sequence = 0;
    let choice = null;
    let queued = false;
    let sending = false;
    let stopped = false;
    let blocked = false;

    function sendChoice(keepalive = false) {
        return request("/state", "PUT", { session, sequence: ++sequence, choice }, keepalive);
    }

    async function flush() {
        if (stopped || blocked || sending || !queued) return;
        queued = false;
        if (!session && (choice === null || document.hidden)) return;
        sending = true;
        let retry = false;
        let sentSequence = null;
        try {
            if (!session) {
                const data = await request("/session", "POST");
                if (!IDENTIFIER.test(data.session)) throw new Error("Invalid relay session");
                session = data.session;
            }
            if (!stopped) {
                const pending = sendChoice();
                sentSequence = sequence;
                await pending;
                report("");
            }
        } catch (error) {
            const superseded = error.status === 409 && sentSequence !== sequence;
            if (!superseded) {
                blocked = [401, 403, 409].includes(error.status);
                retry = !blocked;
                queued ||= retry;
                if (!stopped) report(errorText(error));
            }
        } finally {
            sending = false;
        }
        if (queued && !retry) void flush();
    }

    function clear() {
        const needsClear = choice !== null;
        choice = null;
        queued = false;
        // A higher sequence prevents an in-flight answer from replacing the clear.
        if (needsClear && session && !blocked) void sendChoice(true).catch(() => {});
    }

    const timer = setInterval(() => {
        if (!document.hidden && choice !== null) queued = true;
        void flush();
    }, HEARTBEAT_INTERVAL);

    return {
        select(result) {
            if (document.hidden || stopped) return;
            const next = answerLetter(result);
            if (!next) { clear(); return; }
            choice = next;
            queued = true;
            void flush();
        },
        clear,
        close() {
            stopped = true;
            clearInterval(timer);
            clear();
        },
    };
}

function waitForIce(peer, signal) {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error("Camera pairing timed out")), 4000);
        function finish(error) {
            clearTimeout(timeout);
            signal.removeEventListener("abort", abort);
            peer.removeEventListener("icegatheringstatechange", check);
            if (error) reject(error);
            else resolve();
        }
        function abort() { finish(signal.reason); }
        function check() { if (peer.iceGatheringState === "complete") finish(); }
        if (signal.aborted) { abort(); return; }
        signal.addEventListener("abort", abort, { once: true });
        peer.addEventListener("icegatheringstatechange", check);
        check();
    });
}

async function pairCamera(peer, request, signal) {
    await peer.setLocalDescription(await peer.createOffer());
    await waitForIce(peer, signal);
    const { id } = await request("/preview", "POST", { offer: peer.localDescription.sdp }, false, signal);
    if (!IDENTIFIER.test(id)) throw new Error("Invalid camera pairing");
    while (!signal.aborted) {
        const { answer } = await request(`/preview/${id}`, "GET", undefined, false, signal);
        if (answer) {
            await peer.setRemoteDescription({ type: "answer", sdp: answer });
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 800));
    }
    throw signal.reason || new Error("Camera pairing stopped");
}

function cameraMirror(request, report, video, region) {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext("2d", { alpha: false });
    let connection = null;
    let active = false;
    let retry = null;
    let retryDelay = 4000;
    let encoding = false;

    async function sendFrame(current) {
        const { channel } = current;
        if (encoding || channel.readyState !== "open" || channel.bufferedAmount ||
            video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return;
        encoding = true;
        try {
            const { sx, sy, sw, sh } = region();
            const scale = Math.min(canvas.width / sw, canvas.height / sh);
            const width = Math.round(sw * scale), height = Math.round(sh * scale);
            context.fillStyle = "black";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(video, sx, sy, sw, sh,
                (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
            const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.62));
            if (!jpeg || jpeg.size > MAX_JPEG_BYTES) return;
            const packet = await jpeg.arrayBuffer();
            if (current === connection && channel.readyState === "open" && !channel.bufferedAmount) {
                channel.send(packet);
            }
        } catch {
            // A camera or data channel can close while a frame is being encoded.
        } finally {
            encoding = false;
        }
    }

    function disconnect() {
        const current = connection;
        connection = null;
        if (!current) return;
        clearTimeout(current.deadline);
        clearInterval(current.frames);
        current.abort.abort();
        current.peer.close();
    }

    function reconnect(current, message) {
        if (current !== connection) return;
        disconnect();
        report(message);
        if (active) {
            retry = setTimeout(connect, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 60000);
        }
    }

    async function connect() {
        if (!active || connection) return;
        report("Connecting to your Pi screen…");
        let peer, channel;
        try {
            peer = new RTCPeerConnection({ iceServers: [] });
            channel = peer.createDataChannel("camera-preview", { ordered: false, maxRetransmits: 0 });
        } catch {
            peer?.close();
            report("This browser cannot mirror the camera.");
            return;
        }
        const current = { peer, channel, abort: new AbortController(), frames: null };
        connection = current;
        const unavailable = "Screen disconnected. Check that the Pi and iPhone are on the same Wi-Fi.";
        current.deadline = setTimeout(() => reconnect(current, unavailable), 20000);
        channel.onopen = () => {
            if (current !== connection) return;
            clearTimeout(current.deadline);
            retryDelay = 4000;
            report("Camera live on the Pi screen");
            current.frames = setInterval(() => void sendFrame(current), FRAME_INTERVAL);
            void sendFrame(current);
        };
        channel.onclose = () => reconnect(current, unavailable);
        channel.onerror = () => reconnect(current, unavailable);
        peer.onconnectionstatechange = () => {
            if (["disconnected", "failed"].includes(peer.connectionState)) reconnect(current, unavailable);
        };
        try {
            await pairCamera(peer, request, current.abort.signal);
        } catch (error) {
            if ([401, 403].includes(error.status) && current === connection) {
                disconnect();
                report(errorText(error));
            } else {
                reconnect(current, error.status && error.status !== 404 ? errorText(error) : unavailable);
            }
        }
    }

    return {
        start() {
            if (active) return;
            if (!window.RTCPeerConnection) { report("This browser cannot mirror the camera."); return; }
            active = true;
            void connect();
        },
        stop() {
            active = false;
            clearTimeout(retry);
            retryDelay = 4000;
            disconnect();
            report("");
        },
    };
}

export function connectPi(config, video, region, report) {
    const request = relayClient(config.piRelay, config.piKey);
    const lights = config.piLights ? answerLights(request, text => report("lights", text)) : null;
    const mirror = config.piMirror ? cameraMirror(request, text => report("mirror", text), video, region) : null;
    return {
        answer: result => lights?.select(result),
        clear: () => lights?.clear(),
        startCamera: () => mirror?.start(),
        stop() { lights?.clear(); mirror?.stop(); },
        close() { lights?.close(); mirror?.stop(); },
    };
}
