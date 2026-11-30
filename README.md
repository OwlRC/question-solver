# Question Solver Pi

Open Question Solver Pi in Safari on your iPhone. The Waveshare 2-inch screen shows the iPhone's live rear camera view. The Pi lights up the letter of the answer that Question Solver finds.

## Open the private app

[Open Question Solver Pi in Safari](https://owlrc-question-solver-pi.fssmelo.chatgpt.site) and sign in with your ChatGPT account. In **Settings**, enter your Anthropic API key and your existing Cloudflare Write key. The app address is filled in for you. Turn on **Auto-solve new questions** and **Use the answer lights**.

For the Waveshare camera preview, apply the Cloudflare and Pi updates in Steps 2 and 3 below. Then turn on **Show the rear camera on the Pi screen** in the app's settings.

## 1. Open the setup folder

On Windows, right-click **question-solver-pi.zip** and choose **Extract All**. Inside the **question-solver-pi** folder, open **START-HERE.html**.

Connect your iPhone and Pi to the same home Wi-Fi. On the Pi, this setup uses the Waveshare screen and answer lights you already wired.

## 2. Update your Cloudflare Worker

1. On Windows, open your **question-solver-lights** Worker and click **Edit code**. [Open the Cloudflare dashboard](https://dash.cloudflare.com/)
2. In the extracted setup folder, open **cloudflare**, then open **question-solver-pi-worker.js** in Notepad. Press **Ctrl+A**, then **Ctrl+C**.
3. In Cloudflare, click inside the **worker.js** editor. Press **Ctrl+A**, then **Ctrl+V**. Click **Deploy**.
4. Open [Question Solver Pi](https://question-solver-lights.fssmelo.workers.dev/app/). You should see the camera area and a **Settings** button.

This update uses your existing **LED_DB** binding and the same **Read** and **Write** keys you entered in Cloudflare.

## 3. Install the iPhone camera preview on the Pi

1. Open **Windows PowerShell** and paste this command. In the file picker, choose the **question-solver-pi.zip** you downloaded. Enter your Pi password if asked. Wait for the copy to reach **100%**.

   ```powershell
   Add-Type -AssemblyName System.Windows.Forms; $zip = New-Object System.Windows.Forms.OpenFileDialog; $zip.Title = 'Select question-solver-pi.zip'; $zip.Filter = 'ZIP files (*.zip)|*.zip'; if ($zip.ShowDialog() -eq 'OK') { scp.exe $zip.FileName 'maker@visionsolver.local:question-solver-pi.zip' }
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

1. In Safari, open [Question Solver Pi](https://question-solver-lights.fssmelo.workers.dev/app/) and tap **Settings**.
2. Under **Raspberry Pi**, check that the **Cloudflare Worker address** is `https://question-solver-lights.fssmelo.workers.dev`. Paste your **Write key** in the box below. This is the value you saved as `LED_WRITE_TOKEN`.
3. Turn on **Show the rear camera on the Pi screen** and **Use the answer lights**. For question solving, enter your **Anthropic API key** at the top of Settings. Tap **Save**.
4. Tap **Start** if the camera has not already started. Tap **Allow** if Safari asks to use the camera. Keep this page open. The phone should say **Camera live on the Pi screen**, and the Waveshare should show the same view.
5. Aim at a clear multiple-choice practice question. Tap **Solve** or hold still with auto-solve on. When Question Solver returns one A–E answer, the matching light should turn on. Tap **Pause** to stop the preview and turn the lights off.

The Pi starts its screen and lights automatically when you plug it in. After setup you only need your iPhone and Pi. If the phone sees the camera and the Waveshare says **Waiting for iPhone**, check that both devices are on the same home Wi-Fi and that the app is still open on your iPhone.

## Wiring reference

Unplug the Pi before moving a wire. Use the labels on the Waveshare cable socket and the physical Pi pin numbers.

![Waveshare cable labels and physical Pi pins](docs/images/waveshare-cable-colors.png)

![Raspberry Pi physical header pin numbers](docs/images/gpio-header-waveshare-and-leds.png)

Each light has one **1.2 kΩ** resistor in series with its long leg and a connection from its short leg to the ground rail.

| Answer | Light | Long leg | Short leg | Pi physical pin |
|---|---|---|---|---:|
| A | Red | C26 | C27 | 11 |
| B | Yellow | C32 | C33 | 37 |
| C | Blue | C38 | C39 | 15 |
| D | Green | C44 | C45 | 16 |
| E | White | C50 | C51 | 18 |

![Assembled ELEGOO breadboard with the five answer lights in rows 26–51](docs/images/fully-assembled-board.png)

## How the screen works

The preview mirrors the app's framing and zoom at up to five frames per second. Preview images go directly from Safari to the Pi over your Wi-Fi. Cloudflare connects the devices and relays answer letters. Question Solver still sends the captured image for each solve to Claude.

To rebuild the Cloudflare file after changing the app, run `node tools/build-worker.mjs` from this folder. For a fresh D1 database, use `cloudflare/relay-schema.sql` before testing the Worker.
