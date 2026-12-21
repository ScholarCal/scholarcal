# ScholarCal Chrome extension — demo video

The Web Store listing and the YouTube link both point at one recording. This
file is the script: what the video shows, in what order, and the words on
screen. `scripts/demo/record-extension-demo.mjs` performs it;
`scripts/demo/assemble-demo.sh` turns the clips into the finished file.

Captions only, no voiceover — most people watch a store listing muted.

## Rules

- **Synthetic account only.** Never record a real person's calendar, contacts, or
  Canvas. `STORE_RELEASE.md` promises reviewers synthetic data; a public video
  showing real courses or names breaks that promise and publishes other people's
  information.
- **Show consent where consent exists.** The first-run privacy gate and the
  recorder's "everyone has given permission" tick both appear on screen. A
  reviewer comparing the listing to the product should see the same thing.
- **No claim the product does not make.** Every caption below maps to something
  visible in the same shot.

## Cuts

| Cut | Length | Where |
|---|---|---|
| Store | ~35s | Chrome Web Store listing video, YouTube (unlisted is fine) |
| Long | ~80s | YouTube, site embed, later the ScholarCal website video |

The long cut is the store cut plus beats 7–9.

## Beats

Each beat is one clip. Timings are targets, not a straitjacket.

| # | Clip | On screen | Caption |
|---|---|---|---|
| 1 | `01-consent` | Side panel opens on the first-run privacy gate, then **Agree & continue** | "ScholarCal opens beside whatever you're doing." |
| 2 | `02-calendar` | Calendar tab: this week's events load | "Your week, without leaving the page." |
| 3 | `03-add` | Add tab: title typed, calendar picked, saved; event appears in Calendar | "Add an event in a few seconds." |
| 4 | `04-assistant` | Chat tab: "Find me two hours to study before Friday's quiz" → proposal → confirm | "Ask for time. ScholarCal finds it." |
| 5 | `05-notes` | Notes tab: list, open one, scroll | "Every note, in the panel." |
| 6 | `06-recorder` | Record tab: tick the permission box, Start recording, timer runs, Stop | "Record a lecture. Get the notes written up." |
| 7 | `07-background` | Customize background: pick a preset, panel restyles | "Make it yours." |
| 8 | `08-canvas` | A Canvas calendar page with the scoped ScholarCal week and an assignment quick action | "On Canvas, your week sits right there." |
| 9 | `09-endcard` | Logo, wordmark, one line | "ScholarCal — free with a ScholarCal account." |

## Caption style

- One line, sentence case, under 48 characters.
- Appears 250ms after the clip starts, leaves 400ms before it ends.
- Bottom-left, 40px inset, white on a 60% black rounded plate.

## Running it

```sh
# once: sign the demo profile in (you type the password, not the agent)
node scripts/demo/record-extension-demo.mjs --sign-in

# record every beat
node scripts/demo/record-extension-demo.mjs

# one beat, after a re-shoot
node scripts/demo/record-extension-demo.mjs --only 04-assistant

# assemble: store cut, long cut, poster frame
scripts/demo/assemble-demo.sh
```

Output lands in `demo-out/` (git-ignored): per-beat `.webm`, `scholarcal-extension-store.mp4`,
`scholarcal-extension-long.mp4`, `poster.png`.

## Polishing in Recordly (optional)

The clips are plain screen captures with a rendered cursor. For the store cut it
is worth opening `scholarcal-extension-long.mp4` in Recordly to add its zoom
suggestions on the click moments and a framed background, then re-exporting.
Keep the captions from this script so the wording stays reviewed.

## Store checklist

- Video is public or unlisted on YouTube, and the listing links to it.
- Nothing on screen belongs to a real person.
- The recorder beat shows the consent tick before recording starts.
- Length under 45s for the store cut.
