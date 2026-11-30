# Question Solver

A single-file mobile web app. Point your phone's camera at a question and it reads it, solves it with Claude, and shows the **answer** with a step-by-step **explanation** underneath.

**Live app:** https://owlrc.github.io/question-solver/

## How it works

- **Auto-start:** the rear camera turns on when the app opens (after you've allowed camera access once).
- **Automatic capture:** the app compares downscaled camera frames a few times a second. When the view changes to something new and then holds still for about a second, it captures a frame.
- **Solve:** the frame goes to the Anthropic Messages API, and Claude returns the question, the answer, an explanation and a confidence level as JSON.
- **No repeats:** if Claude reads the same question again (say you nudged the phone), the app skips it instead of solving it twice.

## Setup

1. Open the live app on your phone (it must be served over HTTPS for the camera to work).
2. Tap **Settings** and paste an Anthropic API key from [console.anthropic.com](https://console.anthropic.com). Set a monthly spend limit there too.
3. Allow camera access. Use **Add to Home Screen** to open it like an app.

## Zoom

Pinch the camera view, tap **1× / 2× / 3×**, or drag the slider. The app uses the phone's hardware camera zoom when the browser supports it (Chrome on Android), and a digital crop otherwise. Whatever you see in the viewfinder is exactly what gets sent to Claude. Your zoom level is remembered.

## Settings

| Setting | What it does |
|---|---|
| API key | Stored only in this browser's `localStorage`, never in this repo |
| Model | Sonnet 5.5 (default), Haiku 5.5 (fastest and cheapest), Opus 5.5 (hardest problems) |
| Start camera when the app opens | Auto-start on load |
| Auto-solve new questions | Off = only solves when you tap **Solve** |
| Change sensitivity | Higher reacts to smaller changes. Lower it if the same page gets solved twice |
| Vibrate | Buzz when an answer arrives |

## Notes

- The browser calls the API directly, using the `anthropic-dangerous-direct-browser-access` header. That's fine for a personal app on your own device, but anyone with your unlocked phone could read the key, so keep a spend limit on it.
- Each solve is one API call with one image.
