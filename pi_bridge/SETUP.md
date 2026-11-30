# OwlRC Live Pi Camera and Answer LEDs — Guide-based implementation

**Hardware:** iPhone rear camera → Pi Zero 2 W → existing ST7789 2-inch display, and five A–E LEDs. The live camera keeps moving even while Claude solves questions.

**Exact existing LED wiring from START-HERE.html** (BCM GPIO, Pi physical pin):
- A Red: GPIO17, physical 11; resistor B22–B26; LED C26 (long) / C27 (short); A27 to ground rail.
- B Yellow: GPIO26, physical 37; resistor B28–B32; LED C32 / C33; A33 to ground rail.
- C Blue: GPIO22, physical 15; resistor B34–B38; LED C38 / C39; A39 to ground rail.
- D Green: GPIO23, physical 16; resistor B40–B44; LED C44 / C45; A45 to ground rail.
- E White: GPIO24, physical 18; resistor B46–B50; LED C50 / C51; A51 to ground rail.
- Pi physical pin 14 goes to the blue ground rail near row 4; jumper in that ground rail between rows 29 and 35. Keep the five **1.2 kΩ** resistors.

**Do not rewire the LEDs.** The guide does **not** document ST7789 pin assignments. You must read the pin choices from your previously working screen program before turning the screen on. A GPIO conflict cannot be resolved by software alone. Never change a wire with power connected.

## A. Prepare the Pi

Windows PowerShell:
```powershell
ssh maker@visionsolver.local
```

On Pi (back up the working screen code before installing):
```bash
sudo raspi-config     # enable SPI if not already enabled
sudo apt update
sudo apt install -y python3-venv python3-gpiozero python3-lgpio python3-pil python3-pip
mkdir -p ~/owlrc-live-bridge
```

Copy the 3 files in this `pi_bridge` directory to `~/owlrc-live-bridge` using scp or by downloading this feature branch to the Pi, then:
```bash
cd ~/owlrc-live-bridge
python3 -m venv --system-site-packages .venv
.venv/bin/pip install -r requirements.txt
cp env.example .env
sed -i "s/REPLACE_WITH_RANDOM_SECRET/$(openssl rand -hex 32)/" .env
chmod 600 .env
set -a; . ./.env; set +a
.venv/bin/python server.py
```

The default **dry-run** disables all actual LED and LCD access. Open a separate terminal: `curl http://127.0.0.1:8765/health` should show `"status":"ready"` and the correct `led_map`.

## B. Connect the iPhone over private HTTPS/WSS

The iPhone webpage runs on HTTPS, so an ordinary plain `ws://` Pi address is unsuitable. The recommended **private** route is [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) (not public Funnel). Install Tailscale on iPhone and Pi; sign both into one tailnet.

On Pi:
```bash
sudo tailscale up
sudo tailscale serve --bg 8765
tailscale serve status
```

Enable HTTPS in Tailscale when prompted. `serve status` will give the Pi's actual `https://YOUR-HOST...ts.net` URL. Open that hostname + `/health` in iPhone Safari while Tailscale is connected. For the WebSocket use **`wss://ACTUAL-HOSTNAME/ws`**.

Deploy the modified `index.html` and new `owlrc-pi-bridge.js` on your live Question Solver webpage. **Check GitHub Settings → Pages** to see the actual publishing branch; changes on a feature branch are not automatically visible at the live URL.

In Safari open Question Solver, tap **Pi Live View Settings**, enter the actual WSS URL and token from your Pi's `~/owlrc-live-bridge/.env`, then confirm enabling. The status should read **connected • LIVE**. Keep Safari foreground and the iPhone awake; iOS suspends browser video in the background.

### Private test WITHOUT changing GitHub Pages

Clone the feature branch directly on your Pi and serve the phone webpage from the same HTTPS endpoint as the camera bridge:

```bash
cd ~
git clone --branch feature/pi-live-camera-led-guide-20261130 --depth 1 https://github.com/OwlRC/question-solver.git question-solver-live
mkdir -p ~/owlrc-live-bridge
cp ~/question-solver-live/pi_bridge/{server.py,requirements.txt,env.example} ~/owlrc-live-bridge/
```

Then perform installation from section A. The example `.env` contains `OWLRC_APP_DIR=/home/maker/question-solver-live`, so the Pi serves `/` and `/owlrc-pi-bridge.js` privately. After Tailscale Serve starts, **open the actual Pi HTTPS URL itself in iPhone Safari**. This tests the updated app without merging this PR or changing which branch GitHub Pages publishes. You will need to enter your Claude API key into the app's Settings for this new HTTPS origin (the key isn't automatically copied from GitHub Pages). Then tap **Pi Live View Settings** and use `wss://<same-tailnet-host>/ws` and the secret from your Pi `.env` file.

The original GitHub Pages URL also works after the new code is deployed to its publishing branch.

## C. Enable exactly the five guide LEDs

Stop the earlier LED controller process/service if present, so only one process owns these GPIO pins. Stop server with Ctrl+C and edit `.env`:
```env
OWLRC_DRY_RUN=0
OWLRC_ENABLE_LEDS=1
OWLRC_ENABLE_DISPLAY=0
```
Start again with `set -a; . ./.env; set +a; .venv/bin/python server.py`.
Test sample: `What is 3 × 4? A. 7 B. 10 C. 12 D. 18`. If Claude returns `C. 12`, only the **blue** LED should illuminate. Ambiguous or non-MCQ answers leave all LEDs off.

## D. Enable the *already-working* ST7789 screen

Find the actual LCD `DC`, `RST`, `CS`, controller offsets, size, orientation in the working Pi program. Do not assume the example `.env` values match your wiring. Check for conflicts with the five LEDs at GPIO17/26/22/23/24. Stop the previous program using SPI/display so two programs never drive the same screen.

Update `OWLRC_LCD_*` values in `.env` to match the original program, then set:
```env
OWLRC_DRY_RUN=0
OWLRC_ENABLE_LEDS=1
OWLRC_ENABLE_DISPLAY=1
```
Restart server. The 2-inch LCD should mirror the live rear-camera video continuously (target ~4 frames per second), while LED A–E updates automatically upon receiving answers.

If your existing display driver uses offsets or wiring incompatible with the example `adafruit_rgb_display.st7789` initializer, adapt only `Hardware.__init__` and `draw_frame` to your known-good driver; do **not** change the guide's LED pin map.

## E. Launch on Pi boot after testing

Example systemd service at `/etc/systemd/system/owlrc-live-bridge.service`:
```ini
[Unit]
Description=OwlRC Pi iPhone camera preview and A-E LED bridge
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
User=maker
WorkingDirectory=/home/maker/owlrc-live-bridge
EnvironmentFile=/home/maker/owlrc-live-bridge/.env
ExecStart=/home/maker/owlrc-live-bridge/.venv/bin/python /home/maker/owlrc-live-bridge/server.py
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
```
Then:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now owlrc-live-bridge
journalctl -u owlrc-live-bridge -f
```
To roll back: `sudo systemctl disable --now owlrc-live-bridge` and restart your original working program.

**Limitations:** Real hardware streaming performance and Pi screen GPIO have not been verified remotely. Preview runs only while the phone webpage is open and camera capture active. The old Cloudflare D1/Worker/Userscripts relay is not needed. Keep the secret private and use only Tailscale **Serve**, not public Funnel.
