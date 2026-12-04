'use strict';
/*
 * Control window logic.
 *
 * Every input writes straight through to persisted settings; the main process
 * applies the change to the panel and echoes new settings back to the theme.
 * Individual settings need no Save button - nothing here is destructive, and a
 * change you can see on the panel needs no confirmation step. The only Save is
 * for PRESETS, which name and store a whole look for later.
 */

const el = (id) => document.getElementById(id);
let settings = null;
/** Last status from the main process; the widget list annotates itself from it. */
let lastStatus = null;

/* ---------- rendering ---------- */

/**
 * Which source is being BROWSED, which is not the same as what is displayed.
 *
 * These were the same thing and it made the segmented control do two jobs:
 * clicking "Wallpaper Engine" to look at the library also switched the panel
 * to web mode, and then picking a video set mode back to 'media' - which threw
 * you out of the browser you were standing in.
 *
 * Now the buttons only choose a view. Content changes when you pick something
 * inside that view: a theme, a file, a wallpaper.
 */
let uiSource = 'theme';

/** Wallpaper Engine content lives under Steam's workshop folder for app 431960. */
const isWorkshopPath = (p) => /workshop[\\/]content[\\/]431960/i.test(p || '');

/** Where the current content came from, so the right view opens on launch. */
function sourceForSettings(s) {
  if (s.mode === 'studio') return 'studio';
  if (s.mode === 'web') return 'wallpaper';
  if (s.mode === 'media' && isWorkshopPath(s.media && s.media.path)) return 'wallpaper';
  return s.mode === 'media' ? 'media' : 'theme';
}

function applyModeUI() {
  el('mode-theme').classList.toggle('active', uiSource === 'theme');
  el('mode-media').classList.toggle('active', uiSource === 'media');
  el('mode-web').classList.toggle('active', uiSource === 'wallpaper');
  el('panel-theme').hidden = uiSource !== 'theme';
  el('panel-media').hidden = uiSource !== 'media';
  el('panel-web').hidden = uiSource !== 'wallpaper';
  el('mode-studio').classList.toggle('active', uiSource === 'studio');
  el('panel-studio').hidden = uiSource !== 'studio';
  el('studio-state').textContent =
    settings && settings.mode === 'studio' ? 'On the panel' : 'Not showing';
}

function applyUnitUI(units) {
  el('unit-c').classList.toggle('active', units !== 'F');
  el('unit-f').classList.toggle('active', units === 'F');
}

function render() {
  applyModeUI();
  applyUnitUI(settings.units);

  el('media-path').value = settings.media.path || '';
  el('media-fit').value = settings.media.fit || 'cover';
  el('media-loop').checked = settings.media.loop !== false;

  el('sensor-cpu').checked = !!settings.sensors.cpu;
  el('sensor-gpu').checked = !!settings.sensors.gpu;
  el('sensor-mem').checked = !!settings.sensors.memory;
  el('sensor-disk').checked = settings.sensors.disk !== false;
  renderWidgetPicker();
  void refreshSources();
  renderWeather();
  renderPresets();

  el('brightness').value = settings.brightness;
  el('brightness-out').value = settings.brightness;
  el('quality').value = settings.quality;
  el('quality-out').value = settings.quality;

  el('max-fps').value = settings.maxFps;
  el('max-fps-out').value = settings.maxFps;
  el('flip').checked = !!settings.flipped;
  el('auto-start').checked = !!settings.autoStart;
  el('start-min').checked = !!settings.startMinimised;

  // Mirrored on the App tab, next to the other two things that start by
  // themselves. It lived only under Readouts > CPU temperature, which is where
  // it is relevant but not where anyone looks for a startup setting.
  const lhmAuto = !!(settings.lhm && settings.lhm.autoStart);
  el('lhm-autostart').checked = lhmAuto;
  el('lhm-autostart-app').checked = lhmAuto;

  const sleep = settings.sleep || {};
  el('sleep-enabled').checked = sleep.enabled !== false;
  el('sleep-options').hidden = sleep.enabled === false;
  el('sleep-follow').checked = sleep.followSystem !== false;
  el('sleep-after').value = sleep.afterMinutes || 10;
  el('sleep-after-out').value = sleep.afterMinutes || 10;
  // The manual timeout is meaningless while following the system's.
  el('sleep-after-row').hidden = sleep.followSystem !== false;

  const appearance = settings.appearance || {};
  el('accent').value = appearance.accent || '#35e0d0';
  el('accent-out').value = appearance.accent || '#35e0d0';
  el('clock24').checked = appearance.clock24 === true;

  // The CPU-temperature controls are only worth showing if CPU is on display.
  const cpuOff = !settings.sensors.cpu;
  el('cpu-temp-note').hidden = cpuOff;
  el('lhm-row').hidden = cpuOff;
  el('lhm-autostart').closest('.row').hidden = cpuOff;
}

/**
 * Build the widget picker from the shared catalogue.
 *
 * The catalogue (themes/_shared/widget-defs.js) is loaded by this window too,
 * so adding a widget there makes it appear here automatically - the theme and
 * the settings UI cannot drift apart.
 */
function renderWidgetPicker() {
  const overlay = settings.overlay || {};
  /*
   * Only media mode draws this.
   *
   * contentPage() loads themes/media/index.html for media, a theme's own page
   * for theme mode, and somebody else's HTML for a web wallpaper - and only
   * the first of those renders the overlay. Ticking "show widgets over the
   * image or video" in the other two did nothing, with no way to tell why.
   *
   * The group stays on screen rather than disappearing: hiding it left the
   * Content tab all but empty in theme mode, and made a whole feature
   * undiscoverable unless you happened to switch modes. Say why instead.
   */
  const overlayApplies = settings.mode === 'media';
  el('overlay-unavailable').hidden = overlayApplies;
  el('overlay-enable-row').hidden = !overlayApplies;

  el('overlay-enabled').checked = overlay.enabled === true;
  el('overlay-options').hidden = !overlayApplies || overlay.enabled !== true;
  el('overlay-layout').value = overlay.layout || 'bar';
  el('overlay-position').value = overlay.position || 'bottom';
  el('overlay-align').value = overlay.align || 'left';
  el('overlay-style').value = overlay.style || 'tiles';
  el('overlay-size').value = overlay.size || 'medium';

  const chosen = new Set(overlay.widgets || []);
  const list = el('widget-list');
  const defs = window.WidgetDefs;
  const catalogue = (defs && defs.list()) || [];

  /** One checkbox, annotated when its source is missing. */
  const buildCheckbox = (w) => {
    const label = document.createElement('label');
    label.className = 'check';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = chosen.has(w.id);
    box.addEventListener('change', () => {
      /*
       * Add to the end, remove in place - never re-sort.
       *
       * This used to rebuild the list in catalogue order on every tick, which
       * kept things tidy but meant the order was not yours to choose: whatever
       * you dragged into place was undone by the next box you touched. New
       * widgets land at the end, where you can see them, and the order list
       * above is the thing that decides position.
       */
      const current = settings.overlay.widgets || [];
      const next = box.checked
        ? [...current.filter((id) => id !== w.id), w.id]
        : current.filter((id) => id !== w.id);
      patch({ overlay: { ...settings.overlay, widgets: next } });
    });

    const text = document.createElement('span');
    text.textContent = w.label;

    /*
     * A widget whose source is missing draws nothing - build() returns null
     * and renderWidgetBar skips it, which keeps the row tidy but is baffling
     * from this side: you tick Weather, and nothing appears on the panel.
     * So say why, here, next to the box.
     */
    const why = unmetRequirement(w.requires);
    if (why) {
      label.classList.add('inactive');
      const note = document.createElement('em');
      note.className = 'why';
      note.textContent = why;
      text.append(note);
    }

    label.append(box, text);
    return label;
  };

  /*
   * Grouped, because the catalogue has outgrown a flat list - two dozen
   * checkboxes in one run is a wall, and the families (CPU, GPU, Weather) are
   * how anyone actually looks for one. Grouping comes from the catalogue, so
   * adding a widget files itself.
   */
  const sections = [];
  for (const groupName of (defs && defs.groups()) || []) {
    const members = catalogue.filter((w) => w.group === groupName);
    if (!members.length) continue;

    const section = document.createElement('div');
    section.className = 'wgroup';

    const heading = document.createElement('div');
    heading.className = 'wgroup-name';
    heading.textContent = groupName;

    const boxes = document.createElement('div');
    boxes.className = 'wgroup-items';
    boxes.append(...members.map(buildCheckbox));

    // How many of this group are on, so a collapsed glance still informs.
    const count = members.filter((w) => chosen.has(w.id)).length;
    if (count) {
      const badge = document.createElement('span');
      badge.className = 'wgroup-count';
      badge.textContent = String(count);
      heading.appendChild(badge);
    }

    section.append(heading, boxes);
    sections.push(section);
  }
  list.replaceChildren(...sections);
  renderWidgetOrder();
  renderOverlayPresets();
}

/**
 * Named placements.
 *
 * Each is nothing more than the four controls below it set together - so a
 * preset is a starting point you can then nudge, not a mode you are locked
 * into. Kept deliberately few: a dozen near-identical variants is a worse
 * answer than six that look plainly different from one another.
 */
const OVERLAY_PRESETS = [
  { id: 'bottom-bar', name: 'Bottom bar',
    config: { layout: 'bar', position: 'bottom', align: 'left', style: 'tiles', size: 'medium' } },
  { id: 'centre-stage', name: 'Centre stage',
    config: { layout: 'bar', position: 'bottom', align: 'center', style: 'tiles', size: 'medium' } },
  { id: 'top-ticker', name: 'Top ticker',
    config: { layout: 'bar', position: 'top', align: 'center', style: 'tiles', size: 'small' } },
  { id: 'big-dials', name: 'Big dials',
    config: { layout: 'bar', position: 'middle', align: 'center', style: 'ring', size: 'large' } },
  { id: 'left-rail', name: 'Left rail',
    config: { layout: 'rail', position: 'middle', align: 'left', style: 'tiles', size: 'small' } },
  { id: 'right-rail', name: 'Right rail',
    config: { layout: 'rail', position: 'middle', align: 'right', style: 'tiles', size: 'small' } },
];

/**
 * Preset cards, each with a small diagram of where things land.
 *
 * The diagram is the same flex logic the panel uses, at 58px - so it cannot
 * drift from what the overlay actually does the way a hand-drawn icon would.
 */
function renderOverlayPresets() {
  const overlay = settings.overlay || {};
  const host = el('overlay-presets');

  const cards = OVERLAY_PRESETS.map((preset) => {
    const { layout, position, align, style, size } = preset.config;

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'preset';
    card.title = preset.name;

    // Active when every key it sets already matches - so nudging one control
    // afterwards correctly un-highlights it rather than lying.
    const matches = Object.entries(preset.config).every(
      ([key, value]) => (overlay[key] || '') === value
    );
    if (matches) {
      card.classList.add('active');
      card.setAttribute('aria-current', 'true');
    }

    const view = document.createElement('span');
    view.className = 'pv';
    view.dataset.layout = layout;
    view.dataset.position = position;
    view.dataset.align = align;
    view.dataset.style = style;
    view.dataset.size = size;
    for (let i = 0; i < 3; i++) view.appendChild(document.createElement('i'));

    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = preset.name;

    card.addEventListener('click', () =>
      patch({ overlay: { ...settings.overlay, ...preset.config } })
    );

    card.append(view, name);
    return card;
  });

  host.replaceChildren(...cards);
}

/**
 * The chosen widgets, in the order they appear on the panel, draggable.
 *
 * The picker says WHICH widgets are on; nothing said what order they were in,
 * and nothing could change it. This is both.
 *
 * Drag is the obvious gesture but a bad only-option - it needs a mouse and
 * fine motor control - so each chip is focusable and moves with the arrow
 * keys too.
 */
function renderWidgetOrder() {
  const ids = (settings.overlay && settings.overlay.widgets) || [];
  const host = el('widget-order');
  const defs = window.WidgetDefs;
  const byId = new Map(((defs && defs.list()) || []).map((w) => [w.id, w]));

  const save = (next) => patch({ overlay: { ...settings.overlay, widgets: next } });

  /** Move one widget from index `from` to index `to`, and persist. */
  const move = (from, to) => {
    if (to < 0 || to >= ids.length || from === to) return;
    const next = [...ids];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    save(next);
  };

  if (!ids.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'Nothing chosen yet — tick a widget below.';
    host.replaceChildren(empty);
    return;
  }

  // Which chip is being dragged. Held here rather than in dataTransfer
  // because dataTransfer.getData is unreadable during dragover, which is
  // where the drop target has to decide whether to highlight itself.
  let dragFrom = null;

  const chips = ids.map((id, index) => {
    const def = byId.get(id);
    const name = def ? def.label : id;

    const chip = document.createElement('div');
    chip.className = 'wchip';
    chip.draggable = true;
    chip.tabIndex = 0;
    chip.setAttribute('role', 'listitem');
    chip.setAttribute('aria-label', `${name}, position ${index + 1} of ${ids.length}`);

    const grip = document.createElement('span');
    grip.className = 'wchip-grip';
    grip.textContent = '⠿';
    grip.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'wchip-name';
    text.textContent = name;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'wchip-x';
    remove.textContent = '×';
    remove.title = `Remove ${name}`;
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.addEventListener('click', () => save(ids.filter((w) => w !== id)));

    chip.addEventListener('dragstart', (event) => {
      dragFrom = index;
      chip.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      // Chromium refuses to start a drag with no payload set.
      event.dataTransfer.setData('text/plain', id);
    });
    chip.addEventListener('dragend', () => {
      dragFrom = null;
      for (const other of host.querySelectorAll('.wchip')) {
        other.classList.remove('dragging', 'over');
      }
    });
    chip.addEventListener('dragover', (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (dragFrom !== null && dragFrom !== index) chip.classList.add('over');
    });
    chip.addEventListener('dragleave', () => chip.classList.remove('over'));
    chip.addEventListener('drop', (event) => {
      event.preventDefault();
      chip.classList.remove('over');
      if (dragFrom !== null) move(dragFrom, index);
    });

    chip.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        move(index, index - 1);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        move(index, index + 1);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        save(ids.filter((w) => w !== id));
      }
    });

    chip.append(grip, text, remove);
    return chip;
  });

  host.setAttribute('role', 'list');
  host.replaceChildren(...chips);
}

/** Fill the preset list, keeping the current selection where possible. */
function renderPresets() {
  const select = el('preset-select');
  const presets = settings.presets || [];
  const previous = select.value;

  select.replaceChildren(
    ...(presets.length
      ? presets.map((p) => {
          const option = document.createElement('option');
          option.value = p.id;
          option.textContent = p.name;
          return option;
        })
      : [
          Object.assign(document.createElement('option'), {
            value: '',
            textContent: 'No saved looks yet',
          }),
        ])
  );

  if (presets.some((p) => p.id === previous)) select.value = previous;

  const none = presets.length === 0;
  el('btn-preset-apply').disabled = none;
  el('btn-preset-delete').disabled = none;
}

/** Reflect weather settings, including the place already resolved. */
function renderWeather() {
  const w = settings.weather || {};
  el('weather-enabled').checked = w.enabled === true;
  el('weather-options').hidden = w.enabled !== true;
  el('weather-place').textContent =
    w.place && w.latitude != null ? w.place : 'no place set';
}

/**
 * Look up a place and offer the matches.
 *
 * Deliberately explicit rather than automatic: nothing leaves the machine until
 * this button is pressed, and the user picks which match to use.
 */
async function findPlace() {
  const query = el('weather-query').value.trim();
  if (query.length < 2) return;

  const button = el('btn-find-place');
  button.disabled = true;
  button.textContent = 'Finding…';

  try {
    const results = await window.control.searchPlace(query);
    const row = el('weather-results-row');
    const select = el('weather-results');

    if (!results.length) {
      row.hidden = true;
      el('weather-place').textContent = 'no matches — try just the city name';
      return;
    }

    select.replaceChildren(
      ...results.map((r, i) => {
        const option = document.createElement('option');
        option.value = String(i);
        option.textContent = r.label;
        return option;
      })
    );
    row.hidden = false;

    const use = (index) => {
      const r = results[index];
      if (!r) return;
      patch({
        weather: {
          ...settings.weather,
          place: r.label,
          latitude: r.latitude,
          longitude: r.longitude,
        },
      });
    };

    select.onchange = (e) => use(Number(e.target.value));
    use(0); // first match is the most likely one
  } finally {
    button.disabled = false;
    button.textContent = 'Find';
  }
}

/* ---------- persistence ---------- */

async function patch(update) {
  settings = await window.control.updateSettings(update);
  render();
}

/**
 * Why a widget would draw nothing right now, or null if it is fine.
 *
 * Kept in terms of what the user can DO about it, not what is technically
 * absent: "turn on Weather below" is actionable, "no weather data" is not.
 */
function unmetRequirement(requires) {
  if (!requires) return null;

  if (requires === 'weather') {
    if (!settings.weather || !settings.weather.enabled) return 'needs Weather switched on';
    if (settings.weather.latitude == null) return 'needs a place';
    return null;
  }

  if (requires === 'lhm') {
    return lastStatus && lastStatus.lhmAvailable ? null : 'needs the hardware monitor';
  }

  if (requires === 'gpu') {
    // Only claim this once the main process has actually reported, so it does
    // not accuse a perfectly good GPU during the first second after launch.
    if (!lastStatus || lastStatus.hasGpu == null) return null;
    return lastStatus.hasGpu ? null : 'no GPU detected';
  }

  return null;
}

/* ---------- sensor sources ---------- */

const formatReading = (r) =>
  r && Number.isFinite(r.value)
    ? `${Number(r.value.toFixed(r.unit === 'V' ? 3 : 1))} ${r.unit}`.trim()
    : '—';

/** Build one <select> per slot, or just refresh the readings in place. */
async function refreshSources() {
  const list = el('source-list');
  if (!list || !window.control.listSensors || !settings) return;
  const { slots, sensors, automatic } = await window.control.listSensors();
  const choices = settings.sensorSources || {};

  for (const slot of slots) {
    let select = el(`source-${slot.id}`);
    if (!select) {
      const row = document.createElement('label');
      row.className = 'row';
      const key = document.createElement('span');
      key.className = 'key';
      key.textContent = slot.label;
      select = document.createElement('select');
      select.id = `source-${slot.id}`;
      select.addEventListener('change', () => {
        select.blur();
        patch({ sensorSources: { ...settings.sensorSources, [slot.id]: select.value } });
      });
      row.append(key, select);
      list.append(row);
    }

    const chosen = choices[slot.id] || '';
    const matching = sensors.filter((s) => !slot.types || slot.types.includes(s.type));
    const auto = automatic[slot.id];
    const wanted = [
      {
        value: '',
        group: '',
        text: auto ? `Automatic (${formatReading(auto)}) — ${auto.name}` : slot.id.startsWith('custom') ? 'None' : 'Automatic',
      },
      ...matching.map((s) => ({
        value: s.key,
        group: s.hardwareName,
        text: `${s.name}${slot.types ? '' : ` (${s.type})`} — ${formatReading(s)}`,
      })),
    ];
    if (chosen && !matching.some((s) => s.key === chosen)) {
      wanted.push({ value: chosen, group: '', text: `Unavailable — ${chosen}` });
    }

    // Replacing options would shut an open dropdown, so only do it when the
    // set of sensors changes; otherwise just update the text.
    const signature = wanted.map((o) => o.value).join('\n');
    if (select.dataset.signature !== signature) {
      const groups = new Map();
      const nodes = [];
      for (const o of wanted) {
        const option = new Option(o.text, o.value);
        if (!o.group) {
          nodes.push(option);
          continue;
        }
        if (!groups.has(o.group)) {
          const group = document.createElement('optgroup');
          group.label = o.group;
          groups.set(o.group, group);
          nodes.push(group);
        }
        groups.get(o.group).append(option);
      }
      select.replaceChildren(...nodes);
      select.dataset.signature = signature;
    } else {
      const text = new Map(wanted.map((o) => [o.value, o.text]));
      for (const option of select.options) option.textContent = text.get(option.value);
    }
    select.value = chosen;
  }
}

// Live readings while the tab is on screen.
setInterval(() => {
  const panel = document.querySelector('[data-panel="readouts"]');
  if (panel && panel.classList.contains('active') && !document.hidden) void refreshSources();
}, 2000);

/* ---------- LibreHardwareMonitor ---------- */

/**
 * Reflect the monitor's real state, and offer only the action that applies.
 *
 * A message the user cannot act on is just noise, so "not installed" gets a
 * Locate button and a link, while "installed but not running" gets Start.
 * The transient message from a button press outranks the polled state for a
 * few seconds, otherwise a once-a-second status broadcast would wipe it
 * before it had been read.
 */
let lhmMessage = null;

function renderLhm(status) {
  const state = el('lhm-state');
  if (!state) return;

  const start = el('btn-lhm-start');
  const locate = el('btn-lhm-locate');

  if (lhmMessage && Date.now() < lhmMessage.until) {
    state.textContent = lhmMessage.text;
    state.className = `state ${lhmMessage.tone}`;
  } else if (status.lhmAvailable) {
    state.textContent = 'Running — CPU temperature is live';
    state.className = 'state ok';
  } else if (status.lhmState === 'starting') {
    state.textContent = 'Starting…';
    state.className = 'state';
  } else if (!status.lhmFound) {
    state.textContent = 'Not installed';
    state.className = 'state warn';
  } else {
    state.textContent = 'Installed, not running';
    state.className = 'state warn';
  }

  // Nothing to start until we can find it.
  start.disabled = !status.lhmFound || status.lhmAvailable;
  locate.hidden = status.lhmAvailable;
}

function sayLhm(text, tone = '', forMs = 6000) {
  lhmMessage = { text, tone, until: Date.now() + forMs };
  const state = el('lhm-state');
  if (state) {
    state.textContent = text;
    state.className = `state ${tone}`;
  }
}

/* ---------- wiring ---------- */

function wire() {
  /*
   * Wired from the DOM rather than a hard-coded list of ids. The list was
   * ['mode-theme', 'mode-media'] and adding the Wallpaper Engine button did
   * not update it, so the button rendered, highlighted on hover, and did
   * nothing at all. Anything carrying data-mode is now a mode button by
   * definition, so the next one cannot be forgotten.
   */
  /*
   * These switch the VIEW only. Nothing on the panel changes until something
   * inside the view is chosen - so browsing the wallpaper library no longer
   * blanks the screen you were watching.
   */
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => {
      uiSource = button.dataset.source || button.dataset.mode;
      applyModeUI();
      if (uiSource === 'wallpaper') renderWallpapers();
    });
  }

  for (const button of document.querySelectorAll('[data-unit]')) {
    button.addEventListener('click', () => patch({ units: button.dataset.unit }));
  }

  // Picking a theme is what switches to theme mode - the view button no longer
  // does, so choosing here is the act that changes the panel.
  el('theme-select').addEventListener('change', (e) =>
    patch({ mode: 'theme', theme: e.target.value })
  );

  el('btn-pick').addEventListener('click', async () => {
    const chosen = await window.control.pickMedia();
    if (!chosen) return;
    // Choosing a file implies wanting to see it.
    await patch({ mode: 'media', media: { ...settings.media, path: chosen } });
  });

  el('media-fit').addEventListener('change', (e) =>
    patch({ media: { ...settings.media, fit: e.target.value } })
  );
  el('media-loop').addEventListener('change', (e) =>
    patch({ media: { ...settings.media, loop: e.target.checked } })
  );
  el('btn-preset-save').addEventListener('click', async () => {
    const name = el('preset-name').value.trim();
    if (!name) return;
    settings = await window.control.savePreset(name);
    el('preset-name').value = '';
    render();
    // Select what was just saved, so Load obviously refers to it.
    const saved = (settings.presets || []).find((p) => p.name === name);
    if (saved) el('preset-select').value = saved.id;
  });

  el('btn-preset-apply').addEventListener('click', async () => {
    const id = el('preset-select').value;
    if (!id) return;
    settings = await window.control.applyPreset(id);
    render();
    el('preset-select').value = id;
  });

  el('btn-preset-delete').addEventListener('click', async () => {
    const id = el('preset-select').value;
    if (!id) return;
    settings = await window.control.deletePreset(id);
    render();
  });

  el('preset-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') el('btn-preset-save').click();
  });

  el('weather-enabled').addEventListener('change', (e) =>
    patch({ weather: { ...settings.weather, enabled: e.target.checked } })
  );
  el('btn-find-place').addEventListener('click', findPlace);
  el('weather-query').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') findPlace();
  });

  el('overlay-enabled').addEventListener('change', (e) =>
    patch({ overlay: { ...settings.overlay, enabled: e.target.checked } })
  );
  el('overlay-layout').addEventListener('change', (e) =>
    patch({ overlay: { ...settings.overlay, layout: e.target.value } })
  );
  el('overlay-position').addEventListener('change', (e) =>
    patch({ overlay: { ...settings.overlay, position: e.target.value } })
  );
  el('overlay-align').addEventListener('change', (e) =>
    patch({ overlay: { ...settings.overlay, align: e.target.value } })
  );
  el('overlay-style').addEventListener('change', (e) =>
    patch({ overlay: { ...settings.overlay, style: e.target.value } })
  );
  el('overlay-size').addEventListener('change', (e) =>
    patch({ overlay: { ...settings.overlay, size: e.target.value } })
  );

  const sensorIds = {
    'sensor-cpu': 'cpu',
    'sensor-gpu': 'gpu',
    'sensor-mem': 'memory',
    'sensor-disk': 'disk',
  };
  for (const [id, key] of Object.entries(sensorIds)) {
    el(id).addEventListener('change', (e) =>
      patch({ sensors: { ...settings.sensors, [key]: e.target.checked } })
    );
  }

  // Sliders update their label live but only persist on release, so dragging
  // does not spray dozens of writes at the panel.
  const slider = (id, outId, key) => {
    el(id).addEventListener('input', (e) => {
      el(outId).value = e.target.value;
    });
    el(id).addEventListener('change', (e) => patch({ [key]: Number(e.target.value) }));
  };
  slider('brightness', 'brightness-out', 'brightness');
  slider('quality', 'quality-out', 'quality');
  slider('max-fps', 'max-fps-out', 'maxFps');

  el('flip').addEventListener('change', (e) => patch({ flipped: e.target.checked }));
  el('btn-studio').addEventListener('click', () => window.control.openStudio());
  el('btn-studio-show').addEventListener('click', () => patch({ mode: 'studio' }));
  el('btn-lhm-start').addEventListener('click', async () => {
    sayLhm('Waiting for Windows to ask…');
    const result = await window.control.startLhm();
    if (result && result.ok) {
      // Success is the endpoint answering, not the launch call returning, so
      // leave the polled status to confirm it rather than claiming it here.
      sayLhm('Starting — approve the Windows prompt');
    } else if (result && result.reason === 'not-found') {
      sayLhm('Could not find it — use Locate', 'warn');
    } else {
      sayLhm('Could not start it', 'warn');
    }
  });

  el('btn-lhm-locate').addEventListener('click', async () => {
    const result = await window.control.locateLhm();
    if (!result || result.reason === 'cancelled') return;
    if (result.ok) sayLhm('Found it', 'ok');
    else sayLhm(result.reason || 'That file was not accepted', 'warn');
  });

  for (const id of ['lhm-autostart', 'lhm-autostart-app']) {
    el(id).addEventListener('change', (e) =>
      patch({ lhm: { ...settings.lhm, autoStart: e.target.checked } })
    );
  }

  /*
   * Accent writes on 'change' rather than 'input'. A color picker fires
   * 'input' continuously while the user drags, and each one is a settings
   * write plus a push to the panel - the output beside it updates live so the
   * choice is still visible while dragging.
   */
  el('accent').addEventListener('input', () => {
    el('accent-out').value = el('accent').value;
  });
  el('accent').addEventListener('change', (e) =>
    patch({ appearance: { ...settings.appearance, accent: e.target.value } })
  );
  el('btn-accent-reset').addEventListener('click', () =>
    patch({ appearance: { ...settings.appearance, accent: '#35e0d0' } })
  );
  el('clock24').addEventListener('change', (e) =>
    patch({ appearance: { ...settings.appearance, clock24: e.target.checked } })
  );

  el('sleep-enabled').addEventListener('change', (e) =>
    patch({ sleep: { ...settings.sleep, enabled: e.target.checked } })
  );
  el('sleep-follow').addEventListener('change', (e) =>
    patch({ sleep: { ...settings.sleep, followSystem: e.target.checked } })
  );
  el('sleep-after').addEventListener('input', () => {
    el('sleep-after-out').value = el('sleep-after').value;
  });
  /*
   * Sleep the panel briefly so rest mode can be watched rather than trusted.
   *
   * The alternative is sitting still for the whole display timeout and hoping,
   * which is why nobody could say whether this feature had ever worked.
   */
  el('btn-sleep-test').addEventListener('click', async () => {
    const button = el('btn-sleep-test');
    const out = el('sleep-test-result');
    button.disabled = true;
    button.textContent = 'Sleeping…';
    out.textContent = 'Watch the panel.';
    const result = await window.control.testSleep();
    button.textContent = 'Test now';
    button.disabled = false;
    out.textContent = result && result.ok
      ? 'Woke back up. Did it go dark?'
      : `Could not sleep the panel — ${(result && result.reason) || 'unknown reason'}`;
  });

  el('sleep-after').addEventListener('change', (e) =>
    patch({ sleep: { ...settings.sleep, afterMinutes: Number(e.target.value) } })
  );

  el('auto-start').addEventListener('change', (e) => patch({ autoStart: e.target.checked }));
  el('start-min').addEventListener('change', (e) =>
    patch({ startMinimised: e.target.checked })
  );

  /*
   * Force the current content back onto the panel, reopening the device first
   * if it is missing. Confirmation is the button reporting back, because the
   * panel cannot tell us what it is displaying - only that a transfer was
   * acknowledged, which is what "Sent" here means.
   */
  el('btn-refresh').addEventListener('click', async () => {
    const button = el('btn-refresh');
    const original = 'Refresh panel';
    button.disabled = true;
    button.textContent = 'Sending…';
    const result = await window.control.refreshPanel();
    button.textContent = result && result.ok ? 'Sent ✓' : 'Panel unavailable';
    setTimeout(() => {
      button.textContent = original;
      button.disabled = false;
    }, 1800);
  });

  /*
   * Drop cached transcodes and re-apply.
   *
   * Separate from Refresh because it is a different failure: refresh fixes a
   * panel showing the wrong thing, this fixes a CLIP that is wrong - a
   * transcode interrupted partway leaves a file that looks valid and plays
   * badly, and nothing else can tell the app to encode it again.
   */
  el('btn-clear-cache').addEventListener('click', async () => {
    const button = el('btn-clear-cache');
    button.disabled = true;
    button.textContent = 'Clearing…';
    const result = await window.control.clearVideoCache();
    button.textContent =
      result && result.ok
        ? `Cleared ${result.removed} file${result.removed === 1 ? '' : 's'}`
        : 'Failed';
    setTimeout(() => {
      button.textContent = 'Clear video cache';
      button.disabled = false;
    }, 2200);
  });

  el('btn-tray').addEventListener('click', () => window.control.minimiseToTray());
  el('btn-quit').addEventListener('click', () => window.control.quit());
}

/* ---------- live status and preview ---------- */

window.control.onStatus((status) => {
  /*
   * The widget list annotates itself from live state (is the monitor running,
   * is there a GPU), so it has to be rebuilt when those change - but ONLY when
   * they change. Re-rendering the settings pane once a second would fight with
   * whatever the user is typing.
   */
  const previous = lastStatus;
  lastStatus = status;
  const relevantChanged =
    !previous ||
    previous.lhmAvailable !== status.lhmAvailable ||
    previous.hasGpu !== status.hasGpu;
  if (relevantChanged && settings) render();

  const dot = el('status-dot');
  dot.classList.toggle('ok', status.connected && !status.error);
  dot.classList.toggle('err', !!status.error);

  if (status.asleep) {
    // Say so plainly: a dark panel and a broken panel look identical.
    el('status-text').textContent = 'Panel asleep — resting';
    el('preview-meta').textContent = '';
    el('info-fps').textContent = 'asleep';
    return;
  }

  if (status.videoError) {
    // Native playback failed and we fell back to streaming; say so rather than
    // looking identical to success.
    el('status-text').textContent = `Video: ${status.videoError}`;
    dot.classList.add('err');
  } else if (status.error) {
    el('status-text').textContent = status.error;
  } else if (status.videoStatus) {
    // Converting or uploading a clip for the panel's own decoder.
    el('status-text').textContent = status.videoStatus;
  } else if (status.connected) {
    el('status-text').textContent = `${status.device || 'Panel'} · ${status.fps} fps`;
  } else {
    el('status-text').textContent = 'Panel not connected';
  }

  el('preview-meta').textContent = status.connected
    ? `${status.width}×${status.height} · ${status.frameKB} KB/frame · ${status.frameMs} ms`
    : '';

  renderLhm(status);

  el('info-device').textContent = status.connected ? status.device : 'Not connected';
  el('info-res').textContent = `${status.width} × ${status.height}`;
  el('info-fps').textContent = status.nativeVideo
    ? 'native playback'
    : status.connected
      ? `${status.fps} fps`
      : '—';
  el('info-frame').textContent = status.connected
    ? `${status.frameKB} KB · ${status.frameMs} ms`
    : '—';

  // Transfer time is what limits the frame rate, and it scales with frame size:
  // every 1012 bytes is one acknowledged USB packet. Showing the ceiling makes
  // the quality/smoothness trade-off concrete instead of guesswork.
  const ms = Number(status.frameMs);
  /*
   * Say when the requested rate is not the rate being used.
   *
   * Asking for more frames than the panel can absorb is the cause of flicker,
   * and the app now floors the gap at the measured frame time rather than
   * obeying blindly. That silent correction would be confusing without saying
   * so - the slider would read 8 while the panel ran at 5.
   */
  const capped =
    status.connected &&
    Number(status.effectiveFps) > 0 &&
    Number(status.effectiveFps) < status.requestedFps - 0.3;

  el('info-headroom').textContent = !status.connected || !(ms > 0)
    ? '—'
    : capped
      ? `${status.effectiveFps} fps — capped to stop flicker`
      : `up to ${Math.floor(1000 / ms)} fps at this size`;
  el('info-headroom').classList.toggle('capped', !!capped);
});

// Frames arrive at the panel's native 1480x720, so they draw straight in.
const previewImage = new Image();
previewImage.onload = () => {
  const canvas = el('preview');
  canvas.getContext('2d').drawImage(previewImage, 0, 0, canvas.width, canvas.height);
  canvas.classList.add('live');
  el('preview-empty').classList.add('hidden');
};

window.control.onPreview((dataUrl) => {
  previewImage.src = dataUrl;
});

/* ---------- init ---------- */

(async () => {
  settings = await window.control.getSettings();

  const themes = await window.control.listThemes();
  const select = el('theme-select');
  select.replaceChildren(
    ...themes.map((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name.charAt(0).toUpperCase() + name.slice(1);
      return option;
    })
  );
  select.value = settings.theme;

  // Open on the view the current content came from, so a Wallpaper Engine clip
  // reopens in the wallpaper browser rather than the file picker.
  uiSource = sourceForSettings(settings);

  render();
  wire();
  wireTabs();
  wireRgb();
  wireWallpapers();
  wireErrors();
})();

/* ---------- problems ---------- */

/**
 * Show what has gone wrong, in the app.
 *
 * The log file has always had this, but a log file only helps someone who
 * already suspects a problem and knows where to look. Nearly every fault in
 * this project first appeared as "the screen stopped working", with the
 * explanation sitting in a file nobody had reason to open.
 */
function renderErrors(errors) {
  const list = el('errors-list');
  const state = el('errors-state');
  const badge = el('tab-badge-app');
  if (!list || !state) return;

  const items = errors || [];
  state.textContent = items.length
    ? `${items.length} recent`
    : 'None';
  state.className = items.length ? 'state warn' : 'state ok';

  // A count on the tab, so a problem is visible without hunting for it.
  if (badge) {
    badge.hidden = items.length === 0;
    badge.textContent = String(items.length);
  }

  el('btn-errors-clear').disabled = items.length === 0;

  // Newest first: the thing that just broke is the thing being looked for.
  list.replaceChildren(
    ...[...items].reverse().map((e) => {
      const row = document.createElement('div');
      row.className = 'err';

      const when = document.createElement('span');
      when.className = 'err-when';
      when.textContent = new Date(e.at).toLocaleTimeString();

      const src = document.createElement('span');
      src.className = 'err-src';
      src.textContent = e.source;

      const text = document.createElement('span');
      text.className = 'err-text';
      text.textContent = e.text;
      text.title = e.text;

      row.append(when, src, text);

      if (e.count > 1) {
        const count = document.createElement('span');
        count.className = 'err-count';
        count.textContent = `x${e.count}`;
        row.appendChild(count);
      }
      return row;
    })
  );
}

function wireErrors() {
  const clear = el('btn-errors-clear');
  if (!clear) return;

  clear.addEventListener('click', async () => {
    await window.control.clearErrors();
    renderErrors([]);
  });

  el('btn-errors-log').addEventListener('click', async () => {
    const result = await window.control.openLog();
    if (result && !result.ok) {
      el('errors-state').textContent = result.error || 'Could not open the log';
      el('errors-state').className = 'state warn';
    }
  });

  window.control.onErrors(renderErrors);
  window.control.listErrors().then(renderErrors);
}

/* ---------- Wallpaper Engine ---------- */

/**
 * Scanned once and cached, because the scan reads dozens of project.json files
 * off disk and the list does not change while the window is open.
 */
let wallpapers = null;

async function renderWallpapers({ rescan = false } = {}) {
  const state = el('we-state');
  const list = el('we-list');
  if (!state || !list) return;

  if (!wallpapers || rescan) {
    state.textContent = 'Scanning…';
    state.className = 'state';
    wallpapers = await window.control.listWallpapers();
  }

  const items = (wallpapers && wallpapers.items) || [];
  const usable = items.filter((w) => w.supported);

  if (!items.length) {
    state.textContent = wallpapers && wallpapers.installed
      ? 'No wallpapers subscribed'
      : 'Wallpaper Engine not found';
    state.className = 'state warn';
    list.replaceChildren();
    return;
  }

  // Lead with what is usable; the total is context for why the list is shorter
  // than their library, which is otherwise the obvious "where did they go?".
  state.textContent = `${usable.length} usable of ${items.length}`;
  state.className = usable.length ? 'state ok' : 'state warn';

  const current = (settings.media && settings.media.path) || (settings.web && settings.web.path);

  list.replaceChildren(
    ...items.map((w) => {
      const card = document.createElement('button');
      card.className = 'wp' + (w.supported ? '' : ' unsupported');
      card.disabled = !w.supported;
      if (w.supported && current && w.file === current) card.classList.add('on');
      card.title = w.supported
        ? `${w.title}\n${w.kind}${w.sizeMB != null ? ` · ${w.sizeMB} MB` : ''}`
        : `${w.title}\n${w.why}`;

      if (w.preview) {
        const img = document.createElement('img');
        // file:// is fine here: these are local paths this app scanned itself.
        img.src = `file:///${w.preview.replace(/\\/g, '/')}`;
        img.loading = 'lazy';
        card.appendChild(img);
      } else {
        card.appendChild(document.createElement('span')).className = 'wp-noimg';
      }

      const name = document.createElement('span');
      name.className = 'wp-name';
      name.textContent = w.title;

      const badge = document.createElement('span');
      badge.className = `wp-kind ${w.kind}`;
      badge.textContent = w.kind;

      card.append(name, badge);

      if (w.supported) {
        card.addEventListener('click', async () => {
          card.classList.add('busy');
          const result = await window.control.applyWallpaper(w.id);
          card.classList.remove('busy');
          if (result && result.ok) {
            settings = await window.control.getSettings();
            render();
            renderWallpapers();
          } else {
            state.textContent = (result && result.error) || 'Could not load it';
            state.className = 'state warn';
          }
        });
      }
      return card;
    })
  );
}

function wireWallpapers() {
  const rescan = el('btn-we-rescan');
  if (!rescan) return;
  rescan.addEventListener('click', () => renderWallpapers({ rescan: true }));

  // Populate immediately when this view is ALREADY open: otherwise the list
  // sits on "Looking..." until the user clicks a button they are already on.
  if (uiSource === 'wallpaper') renderWallpapers();
}

/* ---------- tabs ---------- */

/**
 * Plain show/hide, no routing. The panel keeps rendering whatever it was
 * showing regardless of which tab is open - these are settings groups, not
 * pages, and nothing here is destructive.
 */
function wireTabs() {
  const tabs = [...document.querySelectorAll('.tab')];
  const panels = [...document.querySelectorAll('.tabpanel')];

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const name = tab.dataset.tab;
      for (const t of tabs) t.classList.toggle('active', t === tab);
      for (const p of panels) p.classList.toggle('active', p.dataset.panel === name);
      // The RGB tab reads live hardware, so refresh it when it comes forward
      // rather than polling a device nobody is looking at.
      if (name === 'rgb') refreshRgb();
    });
  }
}

/* ---------- motherboard RGB ---------- */

/**
 * What to do when the controller refuses software control.
 *
 * Shown in the UI rather than buried in a log, because every one of these is
 * a physical action only the user can take.
 */

/**
 * The help, built around what is actually running on this machine.
 *
 * This used to be a fixed string that opened by blaming PawnIO. Two things
 * were wrong with that: the cause was never established, and a program
 * re-asserting its own lighting - iCUE, MSI's own Mystic Light service -
 * produces exactly the same failed read-back. Lead with what is present.
 */
function rgbBlockedHelp(result) {
  const competing = (result && result.competing) || [];
  const pawnIo = result && result.pawnIo;

  let first = '';
  if (competing.length) {
    first =
      '<li><strong>Another program is driving this lighting: ' +
      competing.map((n) => `<em>${n}</em>`).join(', ') +
      '.</strong> Any of them re-asserting its own colors looks exactly ' +
      'like this — the write lands and is overwritten before the read-back. ' +
      'Note that quitting the tray app does not stop the service behind it, ' +
      'which is what actually drives the lighting. ' +
      '<code>scripts/rgb-bisect.js</code>, run from an administrator prompt, ' +
      'stops each one in turn and retries the write, which settles this in ' +
      'one go rather than by hand.</li>';
  }
  if (pawnIo) {
    first +=
      '<li><strong>PawnIO is loaded.</strong> It is the ring-0 driver ' +
      'LibreHardwareMonitor installs, and MSI Center reaches your board ' +
      'through its own (<code>MsIo</code>). Two kernel drivers arbitrating ' +
      'the same hardware can drop writes. Run <code>sc.exe stop PawnIO</code> ' +
      'in an administrator prompt — with the <code>.exe</code>, because bare ' +
      '<code>sc</code> is a PowerShell alias for <code>Set-Content</code> and ' +
      'will quietly write a file instead — then press Apply again. ' +
      '<em>Unconfirmed:</em> nobody has yet pressed Apply with this driver ' +
      'actually unloaded, so this remains a theory.</li>';
  }
  return RGB_BLOCKED_HELP_HEAD + '<ol>' + first + RGB_BLOCKED_HELP_TAIL;
}

const RGB_BLOCKED_HELP_HEAD = `
  <strong>The color did not stick.</strong>
  Writing it and reading the controller straight back gave the old value.
  That says the change did not take. It does not say why, so here are the
  candidates rather than a verdict.
  <details>
    <summary>What to try</summary>
`;

/* The candidates that do not depend on what happens to be running. */
const RGB_BLOCKED_HELP_TAIL = `
    <li><strong>Try it in MSI Center.</strong> This is the fastest way to tell
        the two possibilities apart. If MSI Center changes the color and this
        app cannot, the fault is here. If MSI Center cannot either, the board
        is refusing software control and no program will get through.</li>
    <li><strong>Check LED control in the UEFI.</strong> MSI boards carry an
        onboard lighting setting (Settings &rsaquo; Advanced &rsaquo; LED
        Lighting, or EZ LED Control on the EZ page). With the LEDs held under
        hardware control, a write is accepted and ignored in exactly this way,
        and nothing you do in Windows will change that.</li>
    <li><strong>Repair the MSI Center SDK.</strong> Its version can drift from
        the MSI Center app&rsquo;s, a known cause of "the UI works but nothing
        changes".</li>
  </ol>
  <p><em>Note:</em> writes to this controller were broken for weeks because
  this app wrote to feature report 0x90, which the hardware reports but does
  not act on. The live state is 0x50. If Apply is failing now it is something
  new, not that.</p>
  </details>
`;

async function refreshRgb() {
  const state = el('rgb-state');
  const controls = el('rgb-controls');
  const blocked = el('rgb-blocked');
  if (!state) return;

  state.textContent = 'Reading…';
  state.className = 'state';

  const info = await window.control.rgbRead();

  if (!info || !info.available) {
    state.textContent = (info && info.error) || 'Not found';
    state.className = 'state warn';
    controls.hidden = true;
    blocked.hidden = true;
    return;
  }

  state.textContent = `${info.product} · ${info.zones.length} zones`;
  state.className = 'state ok';
  controls.hidden = false;

  // Nothing to warn about up front any more: writes land. A failed Apply
  // still explains itself, but pre-emptively blaming a driver was exactly the
  // wrong-headedness that sent this project chasing PawnIO for days.
  blocked.hidden = true;

  /*
   * Pattern picker, built from the modes the controller actually accepted.
   *
   * Names come from the hardware being watched, not from a community Mystic
   * Light table - those vary by board, and shipping "Wave" against a guessed
   * number would be presenting it as fact. Unidentified ones stay numbered
   * until someone looks at the board and says what they do.
   */
  const modeSelect = el('rgb-mode');
  if (modeSelect && info.modes) {
    modeSelect.replaceChildren(
      ...info.modes.map((m) =>
        Object.assign(document.createElement('option'), {
          value: String(m.value),
          textContent: m.known ? m.name : `${m.name} — not yet identified`,
        })
      )
    );
    modeSelect.value = String(info.mode);
  }

  // Zone picker, plus swatches showing what each zone currently holds.
  const select = el('rgb-zone');
  const previous = select.value;
  select.replaceChildren(
    Object.assign(document.createElement('option'), { value: 'all', textContent: 'All zones' }),
    ...info.zones.map((z) =>
      Object.assign(document.createElement('option'), {
        value: String(z.index),
        textContent: `Zone ${z.index + 1}`,
      })
    )
  );
  select.value = previous || 'all';

  el('rgb-zones').replaceChildren(
    ...info.zones.map((z) => {
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = z.color;
      sw.title = `Zone ${z.index + 1} — ${z.color}`;
      return sw;
    })
  );
}

function wireRgb() {
  const color = el('rgb-color');
  if (!color) return;

  color.addEventListener('input', () => {
    el('rgb-color-out').value = color.value;
  });

  el('btn-rgb-refresh').addEventListener('click', refreshRgb);

  el('rgb-mode').addEventListener('change', async (event) => {
    const blocked = el('rgb-blocked');
    const result = await window.control.rgbSetMode(Number(event.target.value));
    if (result && result.ok) {
      blocked.hidden = true;
    } else {
      // A clamped mode is rolled back by the module, so the select has to go
      // back too rather than showing something the controller is not doing.
      blocked.textContent = (result && result.error) || 'Could not change the pattern.';
      blocked.hidden = false;
      if (result && Number.isInteger(result.mode)) event.target.value = String(result.mode);
    }
  });

  el('btn-rgb-apply').addEventListener('click', async () => {
    const button = el('btn-rgb-apply');
    const blocked = el('rgb-blocked');
    button.disabled = true;
    button.textContent = 'Applying…';

    const result = await window.control.rgbApply(color.value, el('rgb-zone').value);

    if (result && result.ok) {
      blocked.hidden = true;
      button.textContent = 'Applied ✓';
      await refreshRgb();
    } else if (result && result.rejected) {
      // Distinguish "the hardware refused" from "something went wrong": only
      // the first has a list of things the user can actually do.
      blocked.innerHTML = rgbBlockedHelp(result);
      blocked.hidden = false;
      button.textContent = 'Rejected';
    } else {
      blocked.textContent = (result && result.error) || 'Could not apply.';
      blocked.hidden = false;
      button.textContent = 'Failed';
    }

    setTimeout(() => {
      button.textContent = 'Apply';
      button.disabled = false;
    }, 1800);
  });
}
