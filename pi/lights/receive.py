"""Receive the current answer letter and drive the installed Vision Solver LEDs."""
import argparse
import json
import logging
import os
from pathlib import Path
import re
import signal
import sys
from threading import Event
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, "/opt/vision-solver")
from led_output import ANSWER_PINS, open_leds


LETTERS = tuple(ANSWER_PINS)
POLL_SECONDS = 2
HOST_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
WORKER_URL = re.compile(rf"https://{HOST_LABEL}\.{HOST_LABEL}\.workers\.dev/?")
TOKEN = re.compile(r"[a-f0-9]{64}")
LOGGER = logging.getLogger(__name__)


def load_connection(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    if len(lines) != 2 or not WORKER_URL.fullmatch(lines[0]):
        raise ValueError("Paste the HTTPS workers.dev URL without a path.")
    if not TOKEN.fullmatch(lines[1]):
        raise ValueError("Paste the 64-character Read key from the guide.")
    return lines[0].rstrip("/"), lines[1]


def fetch_choice(relay_url, token):
    request = Request(relay_url + "/state", headers={"Accept": "application/json", "User-Agent": "QuestionSolverPi/1.0"})
    request.add_unredirected_header("Authorization", f"Bearer {token}")
    with urlopen(request, timeout=3) as response:
        if response.geturl() != request.full_url or response.status != 200:
            raise ValueError("Unexpected relay response.")
        body = response.read(513)
        if len(body) > 512:
            raise ValueError("Unexpected relay response.")
    data = json.loads(body)
    if not isinstance(data, dict) or "choice" not in data:
        raise ValueError("Relay response is missing the choice.")
    choice = data["choice"]
    if choice is not None and choice not in LETTERS:
        raise ValueError("Relay choice is outside A through E.")
    return choice


def follow(controller, stop, read):
    reachable = None
    while not stop.is_set():
        try:
            choice = read()
            if reachable is not True:
                LOGGER.info("Connected to the Question Solver relay.")
            reachable = True
        except (OSError, ValueError) as error:
            if reachable is not False:
                status = f" (HTTP {error.code})" if isinstance(error, HTTPError) else ""
                LOGGER.warning("Answer-light relay unavailable%s. Clearing answer lights.", status)
            if isinstance(error, HTTPError):
                error.close()
            reachable = False
            choice = None
        if not stop.is_set():
            controller.select(choice)
        stop.wait(POLL_SECONDS)


def test_lights(controller, stop):
    colors = ("red", "yellow", "blue", "green", "white")
    for letter, color in zip(LETTERS, colors, strict=True):
        controller.select(letter)
        print(f"{letter} {color}", flush=True)
        if stop.wait(1.6):
            break
    controller.select(None)
    print("All lights off.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", type=Path, metavar="CONNECTION_FILE")
    modes.add_argument("--test-lights", action="store_true")
    arguments = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

    if arguments.check:
        try:
            relay_url, token = load_connection(arguments.check)
        except (OSError, ValueError) as error:
            parser.exit(1, f"{error}\n")
        try:
            fetch_choice(relay_url, token)
        except HTTPError as error:
            if error.code == 401:
                parser.exit(1, "The relay rejected the Read key. Check LED_READ_TOKEN in Cloudflare.\n")
            if error.code == 503:
                parser.exit(1, "The relay is missing a secret, its LED_DB binding, or the database table.\n")
            parser.exit(1, f"The relay returned HTTP {error.code}. Check its URL and deployed code.\n")
        except (OSError, ValueError):
            parser.exit(1, "The Pi could not read the relay. Check its URL and the Pi's Wi-Fi.\n")
        print("Relay connection verified.")
        return 0

    stop = Event()

    def finish(_number, _frame):
        stop.set()

    signal.signal(signal.SIGINT, finish)
    signal.signal(signal.SIGTERM, finish)

    try:
        if arguments.test_lights:
            with open_leds(ANSWER_PINS) as controller:
                test_lights(controller, stop)
        else:
            credential = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "relay-connection"
            relay_url, token = load_connection(credential)
            with open_leds(ANSWER_PINS) as controller:
                follow(controller, stop, lambda: fetch_choice(relay_url, token))
    except (KeyError, OSError, ValueError, RuntimeError) as error:
        LOGGER.error("Answer lights stopped. %s", error)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
