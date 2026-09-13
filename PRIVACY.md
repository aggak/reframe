# Reframe Privacy Policy

Last updated: September 13, 2026

Reframe enlarges a region you select in a Twitch stream. It also offers automatic collection
of Channel Points bonuses, which is off by default.

## Saved profiles and preferences

Reframe saves profiles and preferences in the extension’s local storage on your device.
These include profile names, crop coordinates, zoom, display modes, thumbnail settings,
the active profile, per-channel automatic start, the global bonus collection preference and
whether the initial viewing hint has been shown.
The channel identifier from the open Twitch page keeps profiles separate by channel.

Saved data is not synchronized to other devices and stays until you remove it or uninstall
Reframe. Delete an individual profile in **Profiles**, or use **Delete all data** in
**Settings** or on the options page to remove all profiles and preferences. Deleting all
data also turns off bonus collection.

## Video processing

Reframe processes video frames temporarily in your browser to display the selected crop
and thumbnails, without recording or saving the video.

## Channel Points bonuses

When you enable bonus collection, Reframe checks for an available bonus button and clicks
it using your existing Twitch session. Twitch handles the request from that button.

To avoid repeated attempts across tabs, Reframe temporarily holds the channel and last
attempt time in memory. This state expires within a minute and is cleared when the extension
reloads or the browser restarts. Reframe does not record your balance or a claim history.

Reframe does not read authentication cookies or tokens, make its own Twitch API calls,
claim Drops, spend points or simulate viewing time.

## Data sharing

Reframe does not send data to the developer or share it with third parties. It has no
developer server, analytics, telemetry or advertising.

## Permissions

- `storage` saves profiles and preferences on your device.
- `scripting` starts the interface in a Twitch tab you already have open.
- `https://www.twitch.tv/*` limits access to Twitch pages.

Bonus collection needs no additional permission.

## Limited Use

Reframe uses data only for the features described above. It does not sell user data, use it
for personalized advertising, transfer it for unrelated purposes or allow humans to read it.

## Contact

Open an issue at <https://github.com/aggak/reframe/issues>.

Reframe is not affiliated with, sponsored by or endorsed by Twitch.
