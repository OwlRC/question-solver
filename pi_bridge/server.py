#!/usr/bin/env python3
"""OwlRC iPhone camera → Pi Zero 2 W ST7789 + five A-E LEDs.

Uses exactly the answer-light wiring described in START-HERE.html.
Do not change GPIO mapping to accommodate another program without checking wiring.
The server binds localhost only; expose privately via Tailscale Serve HTTPS/WSS.
"""
import asyncio
import io
import json
import logging
import os
import secrets
import time
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import WSMsgType, web
from PIL import Image, ImageOps

LOG = logging.getLogger("owlrc.pi_bridge")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
TOKEN = os.environ.get("OWLRC_BRIDGE_TOKEN", "")
if len(TOKEN) < 32:
    raise SystemExit("Set OWLRC_BRIDGE_TOKEN to a random string of at least 32 characters.")
PORT = int(os.getenv("OWLRC_BRIDGE_PORT", "8765"))
FPS_LIMIT = max(1.0, min(10.0, float(os.getenv("OWLRC_MAX_FPS", "5"))))
MAX_JPEG_BYTES = 100_000
APP_DIR = Path(os.getenv("OWLRC_APP_DIR", "")).expanduser() if os.getenv("OWLRC_APP_DIR") else None

# The exact BCM GPIO assignments in the user's START-HERE.html:
LED_GPIO = {"A": 17, "B": 26, "C": 22, "D": 23, "E": 24}


class Hardware:
    def __init__(self):
        self.dry = os.getenv("OWLRC_DRY_RUN", "1") == "1"
        self.enable_led = os.getenv("OWLRC_ENABLE_LEDS", "0") == "1"
        self.enable_display = os.getenv("OWLRC_ENABLE_DISPLAY", "0") == "1"
        self.leds = {}
        self.display = None
        self.last_frame_at = 0.0
        dc = int(os.getenv("OWLRC_LCD_DC", "25"))
        rst = int(os.getenv("OWLRC_LCD_RST", "27"))
        cs = int(os.getenv("OWLRC_LCD_CS", "8"))
        if self.enable_display and self.enable_led:
            conflict = set(LED_GPIO.values()).intersection({dc, rst, cs, 10, 11})
            if conflict:
                raise RuntimeError(
                    f"Display/LED GPIO collision on {sorted(conflict)}; "
                    "confirm your working ST7789 wiring before enabling both."
                )
        if self.dry:
            LOG.info("DRY RUN: no physical GPIO or LCD initialized")
            return
        if self.enable_led:
            from gpiozero import LED
            self.leds = {letter: LED(pin, initial_value=False) for letter, pin in LED_GPIO.items()}
        if self.enable_display:
            import board
            import digitalio
            from adafruit_rgb_display import st7789
            cs_pin = digitalio.DigitalInOut(getattr(board, f"D{cs}"))
            dc_pin = digitalio.DigitalInOut(getattr(board, f"D{dc}"))
            rst_pin = digitalio.DigitalInOut(getattr(board, f"D{rst}"))
            self.display = st7789.ST7789(
                board.SPI(), cs=cs_pin, dc=dc_pin, rst=rst_pin,
                width=int(os.getenv("OWLRC_LCD_WIDTH", "240")),
                height=int(os.getenv("OWLRC_LCD_HEIGHT", "320")),
                rotation=int(os.getenv("OWLRC_LCD_ROTATION", "90")),
                baudrate=24_000_000,
            )
            LOG.info("ST7789 display ready: %sx%s", self.display.width, self.display.height)

    def led_answer(self, letter):
        if letter not in LED_GPIO:
            letter = None
        for name, led in self.leds.items():
            if name == letter:
                led.on()
            else:
                led.off()
        LOG.info("Answer LED: %s", letter or "all off")

    def draw_frame(self, raw):
        if self.dry or not self.display:
            return
        with Image.open(io.BytesIO(raw)) as img:
            img.load()
            if img.format != "JPEG" or img.width > 1024 or img.height > 1024:
                raise ValueError("Invalid JPEG preview frame")
            resized = ImageOps.contain(
                img.convert("RGB"), (self.display.width, self.display.height)
            )
        frame = Image.new("RGB", (self.display.width, self.display.height), (0, 0, 0))
        frame.paste(resized, ((frame.width-resized.width)//2, (frame.height-resized.height)//2))
        self.display.image(frame)

    def close(self):
        self.led_answer(None)
        for led in self.leds.values():
            led.close()


HARDWARE = Hardware()
ACTIVE_CLIENT = None


async def health(request):
    return web.json_response({
        "status": "ready",
        "dry_run": HARDWARE.dry,
        "display": bool(HARDWARE.display),
        "leds": bool(HARDWARE.leds),
        "led_map": LED_GPIO,
    })


async def websocket_handler(request):
    global ACTIVE_CLIENT
    origin = request.headers.get("Origin", "")
    if origin:
        host = urlsplit(origin).hostname or ""
        if origin != "https://owlrc.github.io" and not (origin.startswith("https://") and host.endswith(".ts.net")):
            raise web.HTTPForbidden(text="Disallowed browser origin")
    ws = web.WebSocketResponse(max_msg_size=120_000, heartbeat=20, autoping=True)
    await ws.prepare(request)
    authorized = False
    try:
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                try:
                    obj = json.loads(msg.data)
                    if not isinstance(obj, dict):
                        continue
                    if not authorized:
                        if obj.get("type") != "auth" or not secrets.compare_digest(
                            str(obj.get("token", "")), TOKEN
                        ):
                            await ws.close(code=1008, message=b"authentication failed")
                            break
                        if ACTIVE_CLIENT is not None and not ACTIVE_CLIENT.closed:
                            await ACTIVE_CLIENT.close(code=1001, message=b"new client connected")
                        ACTIVE_CLIENT = ws
                        authorized = True
                        HARDWARE.led_answer(None)
                        await ws.send_json({"type": "ready"})
                        continue
                    if ACTIVE_CLIENT is not ws:
                        continue
                    kind = obj.get("type")
                    if kind == "answer":
                        choice = str(obj.get("letter", "")).upper().strip()
                        HARDWARE.led_answer(choice if choice in LED_GPIO else None)
                    elif kind == "clear":
                        HARDWARE.led_answer(None)
                    elif kind == "ping":
                        await ws.send_json({"type": "pong"})
                except (ValueError, TypeError) as err:
                    LOG.warning("Invalid message: %s", err)
            elif msg.type == WSMsgType.BINARY:
                if not authorized:
                    await ws.close(code=1008, message=b"auth required")
                    break
                if ACTIVE_CLIENT is not ws or len(msg.data) > MAX_JPEG_BYTES:
                    continue
                now = time.monotonic()
                if now - HARDWARE.last_frame_at < 1 / FPS_LIMIT:
                    continue
                HARDWARE.last_frame_at = now
                try:
                    await asyncio.to_thread(HARDWARE.draw_frame, msg.data)
                except Exception as err:
                    LOG.warning("Could not display frame: %s", err)
            elif msg.type == WSMsgType.ERROR:
                break
    finally:
        if ACTIVE_CLIENT is ws:
            ACTIVE_CLIENT = None
            HARDWARE.led_answer(None)
    return ws


async def shutdown(_app):
    HARDWARE.close()


async def app_file(request):
    # Test page hosted privately on the Pi; does not require publishing GitHub Pages.
    if APP_DIR is None or not APP_DIR.is_dir():
        raise web.HTTPNotFound(text="Set OWLRC_APP_DIR to the updated repo directory")
    filename = "index.html" if request.path == "/" else "owlrc-pi-bridge.js"
    path = APP_DIR / filename
    if not path.is_file():
        raise web.HTTPNotFound(text="App file missing: " + filename)
    response = web.FileResponse(path)
    response.headers["Cache-Control"] = "no-store"
    return response


app = web.Application()
app.router.add_get("/", app_file)
app.router.add_get("/owlrc-pi-bridge.js", app_file)
app.router.add_get("/health", health)
app.router.add_get("/ws", websocket_handler)
app.on_shutdown.append(shutdown)

if __name__ == "__main__":
    web.run_app(app, host="127.0.0.1", port=PORT)
