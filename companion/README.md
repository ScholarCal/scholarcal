# ScholarCal Companion

The macOS and Windows ScholarCal downloads include the companion. When a paid
user signs into ScholarCal, it starts the companion in a separate process and
hands it a sign-in code over a private pipe. The code is bound to a PKCE
challenge the companion generates, can be redeemed once within 60 seconds,
and only with the verifier that never leaves the companion process. The companion can keep
running when the desktop window closes or ScholarCal quits. Signing out in
ScholarCal disconnects the companion.

Click the robot in the menu bar (macOS) or tray (Windows) to open the companion.
Right-click it, or the floating robot, and choose **Record meeting**. Confirm
participant consent to start. The robot displays live captions and silent
insights. **Open agenda and chat** opens the companion panel with the running
transcript and computer-audio setting, and **Show robot on desktop** shows or
hides the floating robot. Choose **Stop recording** to save the meeting to your account.

On Mac, timed events and task deadlines also appear in Notification Center with their
scheduled date and time. Click an alert to see its countdown. Right-click the menu-bar
robot to toggle **Notification Center reminders** or **Send test notification**.
macOS controls banner appearance and Focus in System Settings → Notifications.

## Connect chat models

On the receiving computer, right-click the robot and choose **Models…**. You can
also open **Settings… → Models…**. Save an OpenRouter API key or enter a local
OpenAI-compatible API base URL, model ID and optional key. For example, use
`http://127.0.0.1:1234/v1` as the local base URL when your provider uses that
address. A local URL with a key must use HTTPS or loopback HTTP.

Use **Test** to check whether the entered local model can answer the companion’s
conformance prompt, then **Save** to offer it to your other computers. A saved
key stays bound to its URL. **Remove** clears the saved settings for that
provider. The companion stores API keys with OS-backed encryption and only
shows their presence. OpenRouter keys set in `OPENROUTER_API_KEY` remain active
and take precedence over the saved key.

The companion discovers Ollama at `127.0.0.1:11434` and advertises local models
after they pass a conformance check. Use `ollama:<model>` or `local:<model>` to
select a model, or use `openrouter` with an explicit model ID.

From this directory, run `npm ci` and `npm start`. The development service
defaults to http://localhost:3001. Set `COMPANION_SERVER_URL` to use another
ScholarCal deployment that serves the companion page and APIs. Production
defaults to https://scholarcal.com. The ElevenLabs key belongs on that server.

Build the standalone installers with `npm run dist:mac` on macOS or
`npm run dist:win` on Windows. The **Companion installers** workflow builds
both from the same revision and uploads the installers as workflow artifacts.
