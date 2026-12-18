# Reframe Privacy Policy

Last updated: December 9, 2026

Reframe enlarges an area you select in a stream or video on Twitch, YouTube or Kick.

## Saved profiles and preferences

Reframe saves profiles and preferences in the extension’s local storage on your device.
These include profile names, crop coordinates, display modes, thumbnail settings,
the active profile and per-channel automatic start.
The channel identifier from the open page keeps profiles separate by channel and by site.

Saved data is not synchronized to other devices and stays until you remove it or uninstall
Reframe. Delete an individual profile in **Profile settings**, or use **Delete all data** on the
settings page to remove all profiles and preferences.

## Video processing

Reframe processes video frames temporarily in your browser to display the selected crop
and thumbnail, without recording or saving the video.

## Data sharing

Reframe does not send data to the developer or share it with third parties. It has no
developer server, analytics, telemetry or advertising.

## Permissions

- `storage` saves profiles and preferences on your device.
- `activeTab` lets Reframe see the current tab's address only when you click its icon
  or use its shortcut, to offer access to YouTube or Kick there, without accessing other tabs.
- `scripting` starts the interface in a tab you already have open and, after you allow
  YouTube or Kick, registers it to start on that site's pages.
- `https://www.twitch.tv/*` limits access to Twitch pages.
- `https://www.youtube.com/*` and `https://kick.com/*` are optional. Chrome asks for each one
  only when you choose to use Reframe on that site, and you can remove the access at any time
  in the extension's site access settings, which stops Reframe on that site.

## Limited Use

Reframe uses data only for the features described above. It does not sell user data, use it
for personalized advertising, transfer it for unrelated purposes or allow humans to read it.

## Contact

Open an issue at <https://github.com/aggak/reframe/issues>.

Reframe is not affiliated with, sponsored by or endorsed by Twitch, YouTube or Kick.
