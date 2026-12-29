# HDR Manager

A [Decky Loader](https://decky.xyz) plugin that remembers HDR on/off per game.

Steam's HDR toggle in Quick Access looks like part of the per-game profile, but it is
one setting for everything ([steam-for-linux#13614](https://github.com/ValveSoftware/steam-for-linux/issues/13614)).
This plugin sets it when a game launches and puts it back when the game exits.

<img src="screenshot.png" width="300" alt="HDR Manager in the Quick Access menu: the running game and two saved overrides">

## How it behaves

- Open the plugin's panel while a game runs and flip the switch next to it to save an
  override. The line under its name says **Default** (Steam's own setting) or **Override**.
- An override is applied as the game launches. When the game exits or fails to launch,
  HDR goes back to what it was before.
- Some games only pick up a change after a restart.

The plugin only acts on an **external, HDR-capable display**. On a built-in screen
(including Steam Deck OLED, where Steam handles HDR itself), on SDR displays, or if the
display can't be read, it changes nothing. Overrides can still be edited.

## Install

1. In Decky's settings, turn on **Developer mode**.
2. Open **Developer → Install Plugin from URL** and enter:

   ```
   https://github.com/jdobes/decky-hdr-manager/releases/latest/download/decky-hdr-manager.zip
   ```

Or download the zip from [Releases](https://github.com/jdobes/decky-hdr-manager/releases)
and use **Install Plugin from ZIP File**. Updating works the same way, and your overrides
are kept.

## Troubleshooting

Overrides are saved in `~/homebrew/settings/decky-hdr-manager/settings.json`. The plugin
log, in `~/homebrew/logs/decky-hdr-manager/`, records launches, display changes and HDR
writes with timestamps; include it when reporting a problem.

## Development

Needs Node 26 and pnpm 12 (`npx pnpm@12` works without installing it).

```bash
pnpm install
pnpm typecheck
pnpm test            # frontend
pnpm test:backend    # Python
pnpm build
pnpm run package     # out/decky-hdr-manager.zip
```

| Path | Contents |
|---|---|
| `src/controller.ts` | All HDR decisions, independent of Steam |
| `src/steam/` | Reading and writing Steam's setting, display state, events |
| `src/panel.tsx` | Quick Access panel |
| `src/status.ts` | Text and switch position for the running game |
| `src/settings.ts` | Format of the saved settings |
| `main.py` | Saves settings as JSON |

The code in this plugin was written mostly by AI, under the author's direction.

## License

[GPL-3.0](LICENSE). Parts derived from decky-plugin-template remain under BSD-3-Clause.
