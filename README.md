# AIO LCD

A replacement for Phanteks NexLinq, driving the **LCD6-HD** screen on a Glacier
One AIO cooler — themes, images, video, Wallpaper Engine wallpapers and live
hardware readouts, plus motherboard RGB on MSI Mystic Light boards.

Built because the vendor app is heavy, starts itself at boot and holds the panel
open whether or not you are using it.

## About this fork

This is [b3rtopacks' fork](https://github.com/b3rtopacks/Phanteks-AIO-LCD-Control)
of [AIO LCD by Daryl Lopez](https://github.com/daryl5291/Phanteks-AIO-LCD-Control),
who wrote the original application. Version 0.3.0 adds to it:

- **Black screen fix** for the LCD6-HD: the screen-off flag was inverted. See
  [Screen flag and brightness](#screen-flag-and-brightness).
- **Sensor selection**: readouts identify LibreHardwareMonitor sensors by their
  identifiers, prefer the CPU's internal temperature sensor, and let you pick
  the source of each reading.
- **Dashboard Studio**: design your own 1480 × 720 dashboards, save several,
  import and export them, and show one on the panel. See
  [Dashboard Studio](#dashboard-studio).

## Install

1. Download `AIO.LCD.Setup.0.3.0.exe` from
   [Releases](https://github.com/b3rtopacks/Phanteks-AIO-LCD-Control/releases/tag/v0.3.0).
2. Quit NexLinq, and any running AIO LCD from its tray icon.
3. Run the installer. It installs for your user only. It is not code-signed, so
   Windows SmartScreen may warn: **More info**, then **Run anyway**.
4. For CPU temperature, set up
   [LibreHardwareMonitor](#librehardwaremonitor-cpu-temperature).

## What it does

- **Themes** — seven built in, each a plain HTML page rendered offscreen and
  streamed to the panel as JPEG frames.
- **Images and video** — video and GIFs are handed to the panel's own decoder,
  which plays them at full frame rate with no per-frame USB cost.
- **Wallpaper Engine** — scans your Steam workshop folder. Video wallpapers
  play natively; web ones render like a theme. Scene wallpapers cannot work,
  and the app says so rather than failing quietly.
- **Widgets over media** — 24 readouts in 6 groups (clock, CPU, GPU, memory,
  network, weather), drag to reorder, six placement presets, three dial styles.
- **Rest mode** — the panel switches off when the monitors do, following
  Windows' own display timeout.
- **Motherboard RGB** — MSI Mystic Light boards, over plain USB HID. No kernel
  driver, no elevation.

## Hardware

| | |
|---|---|
| Panel | Phanteks LCD6-HD, `1F3A:6502`, firmware V1.0.0.8 |
| Interfaces | MI_00 WinUSB bulk (image/video), MI_01 HID (commands) |
| Resolution | 1480 × 720 landscape (720 × 1480 native portrait) |
| RGB | MSI Mystic Light, `0DB0:0076`, USB HID |

WinUSB binding comes from the device's own `USB\MS_COMP_WINUSB` compatible ID,
so no driver package is needed.

## Screen flag and brightness

In the config packet (command 42), flags bit 2 means screen **off**: NexLinq
1.5.1.2 sends 0 for ON and 1 for OFF. Brightness follows its 10-100 range.
Earlier builds had the bit inverted, which blanked the panel (seen on
firmware V1.0.0.13).

## Safety

The panel accepts commands that can brick it. Four are refused outright by
`assertCommandAllowed()` in `src/protocol.js` and must never be sent:

    LcdUpgradeStart   LcdUpgrade   SnSet   LcdReset

`LcdReset` is a factory reset carrying an mkfs payload. `SnSet` rewrites the
serial number. The two upgrade commands write firmware.

RGB writes go to volatile controller state: a reboot restores whatever the
firmware holds, and nothing is written to flash.

## Running it

    npm install
    npm start          # run from source
    npm run dist       # build the installer into dist/

Requires Node 18+ and Windows. `npm run dist` produces an NSIS installer; the
app installs per-user into `%LOCALAPPDATA%\Programs`.

Settings and the log live in `%APPDATA%\aio-lcd\`.

## LibreHardwareMonitor (CPU temperature)

CPU temperature needs ring-0 access, so it comes from
[LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor)
over localhost rather than from this app, which loads no driver and never runs
elevated. It is optional, but without it CPU temperature and sensors picked by
name are unavailable.

1. Download it from its own releases page and run it. It asks for
   administrator rights.
2. Turn on **Options → Remote Web Server → Run**, on the default port 8085.

That web server has no password. This app only reads it from `127.0.0.1`; do
not allow it through your firewall to the network.

## Dashboard Studio

Open it from the button at the top of the app window or from the tray menu.
It edits a 1480 x 720 design made of layers: shapes, text, images (PNG, JPG,
WebP), gauges, readouts, progress bars, line graphs, clock and date. Each data
widget picks its own sensor, either following the Readouts tab or pinned to one
LibreHardwareMonitor sensor, and shows live values. Ranges and warning
thresholds are in the sensor's own unit (Celsius for temperatures).
**Example…** builds a gauge dashboard on a picture you choose.

### Saving

You can keep several dashboards. The second toolbar picks one and has **Save**,
**Duplicate**, **Delete** and the two reverts; **New** makes another, and the
name box renames. Edits are written as a draft as you work, so closing the
Studio or the app loses nothing. Two badges show where you stand:

| Version | Changes when | Go back to it with |
|---|---|---|
| Draft | you edit anything | |
| Saved | you press **Save** | **Revert to saved** |
| On the LCD | you press **Apply to LCD** | **Revert to LCD** |

Apply does not Save, and Save does not change the panel. Deleting a dashboard
leaves the copy on the LCD where it is.

### On the panel

**Apply to LCD** shows the design at its native size, without any editor
controls, through the same capture path as the built-in themes. It keeps
updating with the Studio closed and returns after a restart. Brightness,
orientation and Rest Mode work as before. To go back to a theme, picture or
video, choose it in the main window; **Studio** there brings the dashboard back.

**Live LCD preview** (off by default) shows edits on the panel as you make them.
Turning it off or closing the Studio restores what was there before.

Graph history is collected by the app, so it grows with the Studio closed. It
is held in memory and starts again when the app restarts.

### Import and export

**Export** writes one `.aiodash` file holding the design, its sensor bindings
and its images. **Import** checks the file and adds it as a new dashboard,
never over an existing one. A sensor this PC does not have is listed under
**Sensors to reassign**. Only import files from people you trust to send you
pictures.

### Where it is kept

In `%APPDATA%\aio-lcd\dashboards`. Images are copied there, so the originals can
be moved or deleted. Unused images are removed when the app starts.

### Tests

The data model and renderer are in `themes/_shared/dashboard-*.js`, shared so
that the editor and the panel draw with the same code. None of these touch
hardware:

- `npm test`: model, widgets, storage, packages and settings
- `npm run test:studio`: the editor, driven with real input
- `npm run test:app`: the whole app with a fake panel, across a restart

## Known limitations

- Developed against one LCD6-HD. Other panels and firmware versions are untested.
- Dashboard Studio's automated tests use a stand-in panel. Rest Mode sleep and
  wake, and return after a Windows restart, have no recorded hardware check for
  a dashboard.
- Gauge ranges and warning thresholds are entered in Celsius, even when
  temperatures are shown in Fahrenheit.
- The Studio has no undo or redo, multi-selection, grouping, rotation handle,
  snapping or keyboard shortcuts.
- Text uses a fixed list of six fonts.
- Graph history is lost when the app restarts.
- The Studio window stays loaded after closing, which uses extra memory.
- Choosing another display mode in the main window leaves Studio mode. Before
  going back to an older version, pick a theme, file or wallpaper first.
- The installer is not code-signed.

## Diagnostic scripts

`scripts/` holds the tools used to work the hardware out. The useful ones:

| Script | What it does |
|---|---|
| `panel-check.js` | Confirm the panel is present and answering |
| `panel-rest-test.js` | Whether the screen-off bit darkens the panel and clearing it restores it |
| `panel-text-widget.js` | Whether the panel renders text itself |
| `rgb-diff.js` | Watch which bytes another program changes. Read-only |
| `rgb-modes.js` | Probe and walk the lighting modes the board accepts |
| `rgb-bisect.js` | Stop services one at a time to find what blocks RGB writes |
| `shot-all-tabs.js` | Screenshot every tab of the control window |
| `test-widget-order.js` | Drive the real control page and assert on it |

## Notes

Protocol details were worked out by probing the hardware and reading the
vendor app. Where something is assumed rather than established, the comments
say so — several long debugging sessions came from a guess written down as a
fact, and `src/rgb.js` carries the worst of them as a warning.

MIT licensed, copyright (c) 2026 Daryl Lopez; see [LICENSE](LICENSE). The
installer also contains [FFmpeg](https://ffmpeg.org) (GPL v3, its licence files
are installed beside it), Electron and other libraries under their own licences.
