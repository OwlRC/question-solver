# Question Solver Pi

Open Question Solver Pi in Safari on your iPhone. The Waveshare shows the live rear camera or the latest question and answer. Multiple-choice answers use the A–E colors. Unlabeled True/False answers use green and red.

## Update an already installed Pi

Copy the new setup ZIP to the Pi as shown in [Step 3](#3-install-the-iphone-camera-preview-on-the-pi). Then paste these three commands in the Pi terminal.

```bash
unzip -o ~/question-solver-pi.zip -d ~
sudo bash ~/question-solver-pi/pi/install-preview.sh
sudo bash ~/question-solver-pi/pi/lights/install.sh --reuse-connection
```

The second command installs the screen switch. The third checks your saved relay connection and restarts the answer-light service. Wait for **The Waveshare is ready for the iPhone** and **Answer lights connected**. Reload the private app in Safari and go to [Step 4](#4-open-the-camera-on-your-iphone).

## Wiring reference

Shut down the Pi and unplug its **PWR IN** cable before wiring. Lay the Pi flat with the **microSD slot at the top**, **USB ports on the left**, and the two columns of pins on the right. The inside column has the odd numbers. The column at the edge has the even numbers.

![Pi Zero 2 W physical pins for the screen, answer lights, and button](docs/images/gpio-header-waveshare-and-leds.png)

### Waveshare 2-inch LCD

Plug the white cable connector into the socket on the back of the screen. Connect its eight loose ends directly to the Pi. Follow the printed screen labels if the wire colors on your cable differ.

| Screen label | Physical Pi pin |
|---|---:|
| VCC (3.3 V) | **1** |
| GND | **6** |
| DIN | **19** |
| CLK | **23** |
| CS | **24** |
| DC | **22** |
| RST | **13** |
| BL | **12** |

![The eight Waveshare wires and their matching physical Pi pins](docs/images/waveshare-cable-colors.png)

### Wired ELEGOO button

1. Put the button across the center gap in the breadboard. Its four legs go in **E21, F21, E23, and F23**.
2. Use two jumpers with a socket at one end and a pin at the other. Connect **Pi physical pin 40 → D21** and **Pi physical pin 39 → G23**. Those two Pi pins are at the end opposite the microSD slot. **39** is inside and **40** is at the edge.

![Button placement and the two jumper connections from Pi pins 39 and 40](docs/images/question-button-wiring.png)

### Five answer lights

Connect **Pi physical pin 14** to the **left blue ground strip beside row 4**. Join the holes on that strip beside **rows 29 and 35** with a jumper. The blue strip starts beside row 3. For each light, follow one row of the table and the picture below. Use one **1.2 kΩ** resistor per light.

| Answer light | Pi pin → board hole | Resistor holes | LED long leg | LED short leg | Jumper to the left blue strip |
|---|---|---|---|---|---|
| A · Red | 11 → A22 | B22 and B26 | C26 | C27 | A27 → beside row 27 |
| B · Yellow | 37 → A28 | B28 and B32 | C32 | C33 | A33 → beside row 33 |
| C · Blue | 15 → A34 | B34 and B38 | C38 | C39 | A39 → beside row 39 |
| D · Green | 16 → A40 | B40 and B44 | C44 | C45 | A45 → beside row 45 |
| E · White | 18 → A46 | B46 and B50 | C50 | C51 | A51 → beside row 51 |

![Fully assembled ELEGOO answer-light board with one 1.2 kΩ resistor per LED](docs/images/fully-assembled-board.png)

When the wiring is in place, plug the Pi back into **PWR IN**.

### Optional rotary zoom knob

Use a 3.3 V-compatible rotary encoder module with pins marked **CLK**, **DT**, **+** and **GND**, such as a KY-040. Shut down the Pi and unplug its power before adding these wires.

| Encoder label | Physical Pi pin |
|---|---:|
| CLK | **29** (GPIO5) |
| DT | **31** (GPIO6) |
| + | **17** (3.3 V) |
| GND | **9** |

Leave **SW** empty. The example layout uses breadboard rows 5–9 for a module with the pin order shown. Follow the labels on your module if its pins are in a different order.

![Full breadboard with the rotary encoder, five answer lights, view button, Pi and Waveshare](docs/images/rotary-encoder-full-board.png)

1. Power the Pi back on. Copy the latest setup ZIP to the Pi using [Step 3](#3-install-the-iphone-camera-preview-on-the-pi).
2. Run these lines in the Pi terminal to enable the knob.

```bash
unzip -o ~/question-solver-pi.zip -d ~
sudo bash ~/question-solver-pi/pi/install-preview.sh --zoom-encoder
```

3. Refresh Question Solver Pi in Safari and start the camera. Wait for **Camera live on the Pi screen**. Turn the knob one click and watch the zoom number on the phone. Each click changes the current zoom by 0.2×, within the camera's zoom range.
4. If the direction is reversed, shut down and unplug the Pi, then swap the **CLK** and **DT** wires. To disable the knob in software, run the installer with `--no-zoom-encoder`.

## 1. Open the setup folder

On Windows, download the **Question Solver Pi setup ZIP**, right-click the downloaded file, and choose **Extract All**. Inside the **question-solver-pi** folder, open **START-HERE.html**.

Connect your iPhone and Pi to the same home Wi-Fi. This setup uses the Waveshare display driver already installed on your Pi.

## 2. Update your Cloudflare Worker

1. On Windows, open your **question-solver-lights** Worker and click **Edit code**. [Open the Cloudflare dashboard](https://dash.cloudflare.com/)
2. In the extracted setup folder, open **cloudflare**, then open **question-solver-pi-worker.js** in Notepad. Press **Ctrl+A**, then **Ctrl+C**.
3. In Cloudflare, click inside the **worker.js** editor. Press **Ctrl+A**, then **Ctrl+V**. Click **Deploy**.

This update uses your existing **LED_DB** binding and the same **Read** and **Write** keys you entered in Cloudflare.

## 3. Install the iPhone camera preview on the Pi

1. Open **Windows PowerShell** and paste this command. In the file picker, choose the setup ZIP you downloaded. Enter your Pi password if asked. Wait for the copy to reach **100%**.

   ```powershell
   Add-Type -AssemblyName System.Windows.Forms; $zip = New-Object System.Windows.Forms.OpenFileDialog; $zip.Title = 'Select the Question Solver Pi setup ZIP'; $zip.Filter = 'ZIP files (*.zip)|*.zip'; if ($zip.ShowDialog() -eq 'OK') { scp.exe $zip.FileName 'maker@visionsolver.local:question-solver-pi.zip' }
   ```

2. In the same PowerShell window, sign in to the Pi.

   ```powershell
   ssh maker@visionsolver.local
   ```

3. At the green **maker@visionsolver** prompt, run these two commands.

   ```bash
   unzip -o ~/question-solver-pi.zip -d ~
   sudo bash ~/question-solver-pi/pi/install-preview.sh
   ```

   Wait for **The Waveshare is ready for the iPhone.** The screen should show **Waiting for iPhone**.

   If the installer says **Connect the Pi answer lights to the Cloudflare relay first**, run this command. Use your Cloudflare Worker address and the **Read key** you saved as `LED_READ_TOKEN`. When it says **Answer lights connected**, repeat the preview installer command above.

   ```bash
   sudo bash ~/question-solver-pi/pi/lights/install.sh
   ```

## 4. Open the camera on your iPhone

1. In Safari, open [Question Solver Pi](https://owlrc-question-solver-pi.fssmelo.chatgpt.site), sign in with your ChatGPT account, and tap the **gear icon**.
2. Under **Raspberry Pi**, enter your **Cloudflare Write key**. This is the value you saved as `LED_WRITE_TOKEN`. The app address is already filled in.
3. Turn on **Show the rear camera on the Pi screen** and **Use the answer lights**. For question solving, enter your **Anthropic API key** at the top of Settings and turn on **Auto-solve new questions**. Tap **Save**.
4. Tap **Start** if the camera has not already started. Tap **Allow** if Safari asks to use the camera. Keep this page open. The phone should say **Camera live on the Pi screen**, and the Waveshare should show the same view.
5. Aim at a clear practice question with all choices in view. Tap **Solve** or hold still with auto-solve on. When multiple-choice options have no letters, the app assigns them from top to bottom. The first is **A**, the second is **B**, and so on. **A** lights red, **B** yellow, **C** blue, **D** green, and **E** white. For True/False with no letters, **True** lights green and **False** lights red. **A. True** and **B. False** use their printed letters.
6. Tap the **display icon** beside the gear, or press the **wired ELEGOO button**, to see the latest question and answer on the Waveshare. Press either again to return to the camera. The iPhone camera keeps running in both views. Tap **Pause** to stop the camera and turn the answer lights off.

The Pi starts its screen and lights automatically when you plug it in. After setup you only need your iPhone and Pi. If the phone sees the camera and the Waveshare says **Waiting for iPhone**, check that both devices are on the same home Wi-Fi and that the app is still open on your iPhone.

### Test the answer lights

In Safari, tap the gear. Turn on **Use the answer lights** and tap **Save** if needed. Reopen the gear and tap **Test yellow answer light**. The app should say **Test sent. Check the yellow LED.** The yellow light should turn on briefly.

If the app says the test was sent and the LED stays dark, run this in the Pi terminal. The five LEDs should light in order from red to white.

```bash
sudo bash ~/question-solver-pi/pi/lights/install.sh --test-lights
```

If all five light locally, use the relay reconnect command in **Update an already installed Pi** and repeat the Safari test.

## 5. Set up a Bluetooth remote

1. Turn on the remote. On your iPhone, open **Settings → Bluetooth** and tap the remote when it appears. The CamKix may appear as **CamKix Shutter** or **AB Shutter3**.
2. In Question Solver Pi, open the **gear → Bluetooth remote**. Tap **Set** next to **Switch Waveshare view**, **Start / Pause camera**, or **Solve**. Press the remote button you want for that action. Use a different button for each row.
3. For the **Fourth button**, choose its action from the dropdown, tap **Set**, then press the button you want. Any button previously saved in Question Solver appears in the **Solve** row.
4. Tap **Save** and keep Safari open when using the remote. The screen switch works once the Waveshare preview connects. Start the camera before using the assigned **Solve** button.

For Flipper Zero **Media** mode, enable **Listen for media buttons**, save, then reopen the gear to assign Play/Pause or track buttons. With Flipper **Keyboard** mode, you can assign four letters such as `v` for view, `p` for Start/Pause, `s` for Solve, and `g` for Open Settings.

If the iPhone shows its volume slider and **Last key received** stays the same, the iPhone handled the press as a volume command. This is what happened with your CamKix iOS button. To see if it can work as an accessibility switch, open **Settings → Accessibility → Switch Control → Switches → Add New Switch → External** and press it. A prompt to name the switch confirms recognition. [Apple’s Switch Control guide](https://support.apple.com/guide/iphone/iph400b2f114/ios)

## Test the wired button

With a question solved in Safari, press the wired button. The Waveshare should switch views. To test the wiring separately, stop the preview service while the test uses GPIO21. Press the button within 25 seconds, then start the service again.

```bash
sudo systemctl stop vision-solver-preview.service
sudo /usr/bin/python3 - <<'PY'
from gpiozero import Button

with Button(21, pull_up=True, bounce_time=0.05) as button:
    print('Press the button.')
    if button.wait_for_press(timeout=25):
        print('Button detected.')
    else:
        print('No press detected.')
PY
sudo systemctl start vision-solver-preview.service
```

**Button detected** confirms the Pi received a press. Restarting the preview returns the screen to the live camera view.

## How the screen works

The preview mirrors the app's framing and zoom at up to five frames per second. Preview images go directly from Safari to the Pi over your Wi-Fi. Cloudflare connects the devices and relays answer letters. Question Solver still sends the captured image for each solve to Claude.

To rebuild the Cloudflare file after changing the app, run `node tools/build-worker.mjs` from this folder. For a fresh D1 database, use `cloudflare/relay-schema.sql` before testing the Worker.
