const FRAME_INTERVAL = 200;
const MAX_JPEG_BYTES = 48 * 1024;
const HEARTBEAT_INTERVAL = 4000;
const IDENTIFIER = /^[a-f0-9-]{36}$/;
const LIGHTS_READY = "Answer lights on. Waiting for an answer.";
const TEST_LIGHT = { code: "B", status: "Test sent. Check the yellow LED." };

export function relayOrigin(value) {
    if (!value.trim()) return "";
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash) {
        throw new Error("Enter the HTTPS address of your Cloudflare Worker.");
    }
    return url.origin;
}

function optionMarkers(text) {
    return [...text.matchAll(/(?:^|[\s;,])(?:\(([A-E])\)|([A-E])[ \t]*(?:[):：、]|[.–—-](?=\s|$)))/gi)];
}

function optionLabels(text) {
    return new Set(Array.from(
        optionMarkers(text.replace(/\*\*|__/g, "")),
        match => (match[1] || match[2]).toUpperCase(),
    ));
}

function reliable(result) {
    return ["high", "medium"].includes(String(result.confidence).trim().toLowerCase());
}

export function answerLetter(result) {
    if (!reliable(result)) return null;
    const choices = optionLabels(result.question);
    if (choices.size < 2) return null;

    const text = result.answer.replace(/\*\*|__/g, "").trim()
        .replace(/^(?:the\s+)?(?:correct\s+)?answer\b(?:\s+is\b)?\s*[:：]?\s*/i, "");
    const prefix = text.match(/^(?:option\s+([A-E])\b|\(([A-E])\)|([A-E])(?:[ \t]*(?:[):：、]|[.–—-](?=\s|$))|$))/i);
    const declared = typeof result.choice === "string" ? result.choice.trim().toUpperCase() : "";
    if (Object.hasOwn(result, "choice") && !choices.has(declared)) return null;
    if (!prefix && !declared) return null;

    const letter = prefix ? (prefix[1] || prefix[2] || prefix[3]).toUpperCase() : declared;
    if (declared && declared !== letter) return null;
    const remainder = text.slice(prefix?.[0].length || 0).trim();
    const otherOptions = Array.from(remainder.matchAll(/\boption\s+([A-E])\b/gi), match => match[1].toUpperCase());
    if (!choices.has(letter) || [...otherOptions, ...optionLabels(remainder)].some(label => label !== letter) ||
        /^(?:[.):：–—-]\s*)?(?:and\b|or\b|[,/+&])\s*\(?[A-E]\b/i.test(remainder)) {
        return null;
    }
    return letter;
}

function isTrueFalseQuestion(text) {
    const question = text.replace(/\*\*|__/g, "");
    const options = optionMarkers(question);
    if (options.length) {
        // An exact pair of True/False options is binary even with A and B labels.
        if (options.length !== 2) return false;
        const values = options.map((option, index) =>
            question.slice(option.index + option[0].length, options[index + 1]?.index)
                .trim().replace(/[.,;!?]+$/, "").toLowerCase()
        );
        return values.includes("true") && values.includes("false");
    }
    return /\b(?:true\s*(?:or|\/)\s*false|false\s*(?:or|\/)\s*true)\b/i.test(question) ||
        /\b(?:true[\s,;|•☐□○-]+false|false[\s,;|•☐□○-]+true)[\s.?!]*$/i.test(question);
}

function answerLight(result) {
    if (isTrueFalseQuestion(result.question)) {
        if (!reliable(result)) return null;
        const answer = result.answer.replace(/\*\*|__/g, "").trim().replace(/[.!]$/, "").toLowerCase();
        // D and A already select the green and red GPIO outputs on the Pi.
        if (answer === "true") return { code: "D", status: "True. Green light sent to the Pi." };
        if (answer === "false") return { code: "A", status: "False. Red light sent to the Pi." };
        return null;
    }
    const letter = answerLetter(result);
    return letter ? { code: letter, status: `Answer light ${letter} sent to the Pi.` } : null;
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
    let light = null;
    let queued = false;
    let sending = false;
    let stopped = false;
    let blocked = false;
    let testTimer = null;
    const selected = () => testTimer === null ? light : TEST_LIGHT;

    function sendChoice(keepalive = false) {
        return request("/state", "PUT", { session, sequence: ++sequence, choice: selected()?.code ?? null }, keepalive);
    }

    async function flush() {
        if (stopped || blocked || sending || !queued) return;
        queued = false;
        if (!session && (selected() === null || document.hidden)) return;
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
                const sent = selected();
                const pending = sendChoice();
                sentSequence = sequence;
                await pending;
                if (!stopped && sentSequence === sequence && sent === selected()) {
                    report(sent?.status ?? LIGHTS_READY);
                }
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

    function clear(stopTest = false) {
        const needsClear = selected() !== null;
        light = null;
        if (stopTest) {
            clearTimeout(testTimer);
            testTimer = null;
        }
        if (testTimer !== null) return;
        queued = false;
        // A higher sequence prevents an in-flight answer from replacing the clear.
        if (needsClear && session && !blocked) void sendChoice(true).catch(() => {});
        if (!blocked && needsClear) report(LIGHTS_READY);
    }

    const timer = setInterval(() => {
        if (!document.hidden && selected() !== null) queued = true;
        void flush();
    }, HEARTBEAT_INTERVAL);

    return {
        select(result) {
            if (document.hidden || stopped) return;
            const next = answerLight(result);
            if (!next) {
                clear();
                if (!blocked && testTimer === null) report("This result has no verified answer light.");
                return;
            }
            light = next;
            queued = true;
            void flush();
        },
        clear,
        test() {
            if (document.hidden || stopped || blocked) return;
            clearTimeout(testTimer);
            report("Sending a yellow-light test…");
            testTimer = setTimeout(() => {
                testTimer = null;
                queued = true;
                void flush();
            }, 7000);
            queued = true;
            void flush();
        },
        close() {
            stopped = true;
            clearInterval(timer);
            clear(true);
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

function cameraMirror(request, report, video, region, reportView) {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext("2d", { alpha: false });
    let connection = null;
    let active = false;
    let retry = null;
    let retryDelay = 4000;
    let encoding = false;
    let answer = null;

    function sendControl(message) {
        if (connection?.control.readyState === "open") {
            connection.control.send(JSON.stringify(message));
        }
    }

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
        reportView(null);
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
        let peer, channel, control;
        try {
            peer = new RTCPeerConnection({ iceServers: [] });
            channel = peer.createDataChannel("camera-preview", { ordered: false, maxRetransmits: 0 });
            control = peer.createDataChannel("waveshare-control");
        } catch {
            peer?.close();
            report("This browser cannot mirror the camera.");
            return;
        }
        const current = { peer, channel, control, abort: new AbortController(), frames: null, view: null };
        connection = current;
        const unavailable = "Screen disconnected. Check that the Pi and iPhone are on the same Wi-Fi.";
        current.deadline = setTimeout(() => reconnect(current, unavailable), 20000);
        channel.onopen = () => {
            if (current !== connection) return;
            clearTimeout(current.deadline);
            retryDelay = 4000;
            if (!current.view) report("Camera live on the Pi screen");
            current.frames = setInterval(() => void sendFrame(current), FRAME_INTERVAL);
            void sendFrame(current);
        };
        channel.onclose = () => reconnect(current, unavailable);
        channel.onerror = () => reconnect(current, unavailable);
        control.onopen = () => { if (current === connection && answer) sendControl(answer); };
        control.onmessage = ({data}) => {
            if (current !== connection || typeof data !== "string" || data.length > 120) return;
            let message;
            try { message = JSON.parse(data); } catch { return; }
            if (message?.type !== "view" || !["camera", "answer"].includes(message.view)) return;
            current.view = message.view;
            reportView(message.view);
            report(message.view === "answer" ? "Question and answer on the Pi screen" : "Camera live on the Pi screen");
        };
        control.onclose = () => {
            if (current !== connection) return;
            reportView(null);
            if (channel.readyState === "open") report("Camera live. Install the latest Pi update to switch views.");
        };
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
        showAnswer(result) {
            answer = { type: "answer", question: result.question.slice(0, 1600), answer: result.answer.slice(0, 800) };
            sendControl(answer);
        },
        toggleView: () => sendControl({ type: "toggle" }),
    };
}

export function connectPi(config, video, region, report, reportView) {
    const request = relayClient(config.piRelay, config.piKey);
    const lights = config.piLights ? answerLights(request, text => report("lights", text)) : null;
    const mirror = config.piMirror ? cameraMirror(request, text => report("mirror", text), video, region, reportView) : null;
    if (lights) report("lights", LIGHTS_READY);
    return {
        answer(result) {
            lights?.select(result);
            mirror?.showAnswer(result);
        },
        showAnswer: result => mirror?.showAnswer(result),
        toggleView: () => mirror?.toggleView(),
        testLights: () => lights?.test(),
        clear: () => lights?.clear(),
        startCamera: () => mirror?.start(),
        stop() { lights?.clear(true); mirror?.stop(); },
        close() { lights?.close(); mirror?.stop(); },
    };
}
