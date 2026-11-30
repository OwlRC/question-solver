"""Display the iPhone camera on the Pi's existing Waveshare screen."""
import argparse
import asyncio
from io import BytesIO
import json
import logging
import os
from pathlib import Path
import re
import signal
import socket
import sys
from time import monotonic
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription
from aiortc.exceptions import InternalError, InvalidAccessError, InvalidStateError, OperationError
from PIL import Image, ImageDraw, ImageOps

SIZE = (320, 240)
FRAME_LIMIT = 48 * 1024
POLL_SECONDS = 3
STALE_SECONDS = 2
SIGNAL_LIMIT = 32 * 1024
OFFER_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
LOGGER = logging.getLogger(__name__)


class Relay:
    def __init__(self, url, token):
        self.url = url
        self.token = token

    def request(self, path, method="GET", payload=None):
        body = json.dumps(payload).encode() if payload is not None else None
        request = Request(self.url + path, data=body, method=method, headers={
            "Accept": "application/json",
            "User-Agent": "QuestionSolverPi/1.0",
        })
        if body is not None:
            request.add_header("Content-Type", "application/json")
        request.add_unredirected_header("Authorization", f"Bearer {self.token}")
        with urlopen(request, timeout=3) as response:
            if response.geturl() != request.full_url:
                raise ValueError("The relay redirected the preview request.")
            if method == "PUT":
                return None
            body = response.read(SIGNAL_LIMIT + 1)
        if len(body) > SIGNAL_LIMIT:
            raise ValueError("The relay response was too large.")
        return json.loads(body)

    def offer(self):
        payload = self.request("/preview")
        if not isinstance(payload, dict) or "id" not in payload:
            raise ValueError("The relay returned an invalid preview offer.")
        offer_id = payload["id"]
        if offer_id is None:
            return None
        sdp = payload.get("offer")
        if not isinstance(offer_id, str) or not OFFER_ID.fullmatch(offer_id):
            raise ValueError("The relay returned an invalid preview offer ID.")
        if not isinstance(sdp, str) or not sdp.startswith("v=0"):
            raise ValueError("The relay returned an invalid preview description.")
        return offer_id, sdp

    def answer(self, offer_id, sdp):
        self.request(f"/preview/{offer_id}", "PUT", {"answer": sdp})


def decode_jpeg(data):
    try:
        with Image.open(BytesIO(data), formats=["JPEG"]) as frame:
            if frame.size == SIZE:
                return frame.convert("RGB")
    except (OSError, ValueError, Image.DecompressionBombError):
        pass
    return None


def screen_output(display, rotation):
    if rotation in (90, 270):
        return display.show

    def show(frame):
        portrait_size = (SIZE[1], SIZE[0])
        portrait = Image.new("RGB", portrait_size)
        picture = ImageOps.contain(frame, portrait_size)
        offset = tuple((edge - used) // 2 for edge, used in zip(portrait_size, picture.size))
        portrait.paste(picture, offset)
        if rotation == 180:
            portrait = portrait.transpose(Image.Transpose.ROTATE_180)
        display.show_native(portrait)

    return show


class Preview:
    def __init__(self, show):
        self.show = show
        self.changed = asyncio.Event()
        self.latest = None

    def receive(self, data):
        if isinstance(data, bytes) and 0 < len(data) <= FRAME_LIMIT:
            self.latest = data
            self.changed.set()

    def render(self, data):
        frame = decode_jpeg(data)
        if frame is None:
            return False
        self.show(frame)
        return True

    async def follow(self, stop):
        waiting = Image.new("RGB", SIZE)
        ImageDraw.Draw(waiting).text((160, 120), "Waiting for iPhone", fill="white", anchor="mm")
        await asyncio.to_thread(self.show, waiting)
        notify_ready()
        last_shown = None
        while not stop.is_set():
            data, self.latest = self.latest, None
            self.changed.clear()
            if data is not None and await asyncio.to_thread(self.render, data):
                last_shown = monotonic()
            if last_shown is not None and monotonic() - last_shown >= STALE_SECONDS:
                await asyncio.to_thread(self.show, waiting)
                last_shown = None
            if stop.is_set():
                return
            remaining = STALE_SECONDS if last_shown is None else max(0, STALE_SECONDS - (monotonic() - last_shown))
            try:
                await asyncio.wait_for(self.changed.wait(), remaining)
            except TimeoutError:
                pass


class Receiver:
    def __init__(self, relay, preview):
        self.relay = relay
        self.preview = preview
        self.peer = None
        self.answered = None

    async def close(self):
        peer, self.peer = self.peer, None
        self.preview.latest = None
        if peer is not None:
            await peer.close()

    async def connect(self, offer_id, sdp):
        await self.close()
        peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
        self.peer = peer

        @peer.on("datachannel")
        def watch(channel):
            if channel.label != "camera-preview":
                channel.close()
                return

            @channel.on("message")
            def receive(data):
                if self.peer is peer:
                    self.preview.receive(data)

        try:
            # ICE gathering is local. The timeout also bounds resolution of
            # browser host candidates on Wi-Fi networks that block multicast.
            async with asyncio.timeout(6):
                await peer.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="offer"))
                await peer.setLocalDescription(await peer.createAnswer())
                await asyncio.to_thread(self.relay.answer, offer_id, peer.localDescription.sdp)
        except HTTPError as error:
            await self.close()
            if error.code != 409:
                raise
            error.close()
        except Exception:
            await self.close()
            raise
        self.answered = offer_id

    async def follow(self, stop):
        available = None
        try:
            while not stop.is_set():
                try:
                    offer = await asyncio.to_thread(self.relay.offer)
                    if offer is not None and offer[0] != self.answered and not stop.is_set():
                        await self.connect(*offer)
                    if available is not True:
                        LOGGER.info("Ready for the iPhone camera.")
                    available = True
                except (OSError, ValueError, RuntimeError, InternalError, InvalidAccessError,
                        InvalidStateError, OperationError) as error:
                    if available is not False:
                        status = f" (HTTP {error.code})" if isinstance(error, HTTPError) else ""
                        LOGGER.warning("The camera preview connection could not be established%s.", status)
                    if isinstance(error, HTTPError):
                        error.close()
                    available = False
                try:
                    await asyncio.wait_for(stop.wait(), POLL_SECONDS)
                except TimeoutError:
                    pass
        finally:
            await self.close()


def notify_ready():
    address = os.environ.get("NOTIFY_SOCKET")
    if address:
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as notifier:
            notifier.sendto(b"READY=1", "\0" + address[1:] if address.startswith("@") else address)


async def run(relay, display, rotation):
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    preview = Preview(screen_output(display, rotation))

    def shut_down():
        stop.set()
        preview.changed.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, shut_down)
    receiver = Receiver(relay, preview)
    async with asyncio.TaskGroup() as tasks:
        tasks.create_task(preview.follow(stop))
        tasks.create_task(receiver.follow(stop))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", type=Path, metavar="CONNECTION_FILE")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    logging.getLogger("aioice").setLevel(logging.WARNING)
    sys.path.extend(("/opt/vision-solver", "/opt/question-solver-led-bridge"))
    from receive import load_connection
    from waveshare_lcd import open_display

    try:
        if args.check is not None:
            Relay(*load_connection(args.check)).offer()
            print("Camera preview relay verified.")
            return 0
        credential = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "relay-connection"
        relay = Relay(*load_connection(credential))
        settings = json.loads(Path("/etc/vision-solver/device.json").read_text(encoding="utf-8"))
        rotation = settings.get("preview_rotation", 90)
        if rotation not in (0, 90, 180, 270):
            raise ValueError("Invalid Waveshare rotation in the Pi settings.")
        with open_display(rotation == 270) as display:
            asyncio.run(run(relay, display, rotation))
    except HTTPError as error:
        error.close()
        LOGGER.error("The relay returned HTTP %s. Check that you deployed the new Worker and used the existing Read key.", error.code)
        return 1
    except (KeyError, OSError, ValueError, RuntimeError):
        LOGGER.exception("Could not start the Waveshare camera preview.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
