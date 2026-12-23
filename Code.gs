/**
 * Daily Standup Bot for Google Chat (Apps Script, Workspace add-on style Chat app)
 *
 * One deployment serves any number of Chat spaces. Each space keeps its standups in its OWN
 * Google Sheet and can set its OWN days, times and time zone.
 *
 * Flow (on each space's standup days, for every active space that has a Sheet linked, at its times)
 *   prompt    posts a "Submit standup" button, @-mentions everyone active
 *   reminder  @-mentions only people who have NOT submitted yet
 *   summary   posts today's standups + who is still missing
 * A single trigger runs tick() every 15 minutes and does whatever is due in each space.
 *
 * Setting up a space
 *   1. Add the app to the space (this registers the space).
 *   2. Create a Google Sheet and share it (Editor) with the bot's service account (the
 *      client_email in SA_KEY). Sharing it with the team is optional: only the bot reads and writes it.
 *   3. In the space, @-mention the bot with the Sheet's link. The bot creates the tabs it needs.
 *
 * All reads and writes of team Sheets go through the Sheets API as the service account, so the
 * bot owner doesn't need access to any team's Sheet and team members don't need access to submit.
 *
 * Commands (@-mention the bot in the space)
 *   settings                     show this space's schedule
 *   days mon wed fri             set the standup days (also: weekdays, every day, mon-thu, fri)
 *   times 09:00 10:00 11:00      set prompt, reminder and summary times
 *   prompt 08:30 | reminder 09:30 | summary 10:30   set one (reminder/summary accept "off")
 *   timezone Asia/Jakarta        set the time zone
 *   <Google Sheet link>          save this space's standups to that Sheet
 *
 * Each team Sheet has these tabs (created automatically):
 *   Roster    UserId | Name | Active   (Active: TRUE, FALSE = left out by the team lead,
 *             LEFT = the bot marked someone who left the space; back to TRUE if they rejoin)
 *   Standups  Date | UserId | Name | Yesterday | Today | Blockers | SubmittedAt
 *   Holidays  (optional, create it yourself) one date per row in column A: no posts that day
 *
 * The list of spaces and their settings lives in Script Properties (one "space:spaces/XXXX"
 * entry per space), so nobody needs access to a central sheet. Run listSpaces() to see them.
 *
 * Script Properties (Project Settings -> Script Properties):
 *   SA_KEY       required: full JSON key of the service account linked to the Chat app's GCP project
 *                (the project must have the Google Chat API and the Google Sheets API enabled)
 *   SPACE_NAME + SHEET_ID  optional, legacy: an older single-space setup. Imported once as the
 *                first space (its Sheet keeps its existing Roster/Standups tabs).
 */

/** Defaults for spaces that haven't set their own schedule or time zone. */
const CONFIG = {
  TIMEZONE: 'Asia/Singapore',
  DAYS: 'mon,tue,wed,thu,fri',
  PROMPT: '09:00',     // jobs run within ~15 min after the set time
  REMINDER: '10:00',
  SUMMARY: '11:00',
  SHEETS: {
    ROSTER: 'Roster',
    STANDUPS: 'Standups',
    HOLIDAYS: 'Holidays',
  },
};

const STANDUP_HEADERS = ['Date', 'UserId', 'Name', 'Yesterday', 'Today', 'Blockers', 'SubmittedAt'];
const ROSTER_HEADERS = ['UserId', 'Name', 'Active'];
const SPACE_PREFIX = 'space:';
const RAN_PREFIX = 'ran:';
const DUE_WINDOW_MIN = 60; // a job still runs if the trigger is up to this late (it never runs twice a day)

/* ------------------------------------------------------------------ *
 * Scheduler: tick() runs every 15 minutes (see installTriggers)
 * ------------------------------------------------------------------ */

const JOBS = [
  { key: 'prompt', label: 'prompt', run: function (s) { promptSpace_(s); }, warnInSpace: true },
  { key: 'reminder', label: 'reminder', run: function (s) { remindSpace_(s); } },
  { key: 'summary', label: 'summary', run: function (s) { digestSpace_(s); } },
];

/** Runs every job that is due in each space. One failing space doesn't stop the others. */
function tick() {
  const now = new Date();
  const errors = [];
  linkedSpaces_().forEach(function (space) {
    const tz = space.tz;
    if (daysOf_(space.days).indexOf(Number(Utilities.formatDate(now, tz, 'u'))) < 0) return; // 1=Mon .. 7=Sun
    const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    const nowMin = Number(Utilities.formatDate(now, tz, 'H')) * 60 + Number(Utilities.formatDate(now, tz, 'm'));

    JOBS.forEach(function (job) {
      const at = minutesOf_(space[job.key]);
      if (at === null || nowMin < at || nowMin >= at + DUE_WINDOW_MIN) return;
      if (!claimJob_(space, job.key, today)) return; // already ran (or is running) today
      try {
        if (isHoliday_(space)) return;
        job.run(space);
      } catch (e) {
        console.error(label_(space) + ' ' + job.label + ': ' + e);
        errors.push(label_(space) + ' ' + job.label + ': ' + e.message);
        if (job.warnInSpace && e.noAccess) warnNoAccess_(space);
      }
    });
  });
  // Re-throw so Apps Script's trigger-failure email tells you which spaces failed.
  if (errors.length) throw new Error(errors.length + ' job(s) failed:\n' + errors.join('\n'));
}

/** Old trigger names from the fixed-schedule version: they just run tick(). Run installTriggers to replace them. */
function sendPrompt() { tick(); }
function sendReminder() { tick(); }
function sendDigest() { tick(); }

/**
 * Marks a job as done for today before it runs, so overlapping ticks can't post twice.
 * (A job that fails is not retried that day; the trigger-failure email reports it.)
 */
function claimJob_(space, jobKey, today) {
  const props = PropertiesService.getScriptProperties();
  const key = RAN_PREFIX + space.name + ':' + jobKey;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (props.getProperty(key) === today) return false;
    props.setProperty(key, today);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function warnNoAccess_(space) {
  try {
    postMessage_(space, { text: '⚠️ I can\'t open this space\'s standup Sheet, so no standup today. ' +
      'Please share the Sheet (Editor) with ' + saHint_() + ', or @-mention me with a link to a new Sheet.' });
  } catch (e) {
    console.error('Could not warn ' + label_(space) + ': ' + e);
  }
}

function promptSpace_(space) {
  syncRoster_(space);
  const active = activeUserIds_(space);
  const text = '☀️ *Good morning! Time for ' + words_([space]).title + '.*\n' +
    'Click the button below (or type `/standup`) and answer 3 quick questions.\n' +
    mentions_(active);
  postMessage_(space, { text: text, cardsV2: [promptCard_(space)] });
}

function remindSpace_(space) {
  const missing = missingUserIds_(space);
  if (missing.length === 0) return;
  const text = '⏰ *Standup reminder.* Still waiting on: ' + mentions_(missing) +
    '\nIt only takes a minute:';
  postMessage_(space, { text: text, cardsV2: [promptCard_(space)] });
}

function digestSpace_(space) {
  const rows = todaysRows_(space);
  const missing = missingUserIds_(space);
  const w = words_([space]);
  const lines = ['📋 *Standup summary, ' + Utilities.formatDate(new Date(), space.tz, 'EEE d MMM') + '*'];

  if (rows.length === 0) lines.push('\nNo standups submitted today.');
  rows.forEach(function (r) {
    const blockers = r.blockers;
    const hasBlocker = blockers && !/^(none|no|nil|n\/a|-)\.?$/i.test(blockers);
    lines.push('\n*' + (r.name || r.userId) + '*' + (hasBlocker ? ' 🚧' : ''));
    lines.push('• ' + w.done + ': ' + r.yesterday);
    lines.push('• ' + w.next + ': ' + r.today);
    lines.push('• Blockers: ' + (blockers || 'none'));
  });
  if (missing.length) lines.push('\n⚠️ *Not submitted:* ' + mentions_(missing));

  chunk_(lines.join('\n'), 3800).forEach(function (part) { postMessage_(space, { text: part }); });
}

/* ------------------------------------------------------------------ *
 * Chat interaction handlers (called by Google Chat, run as the user)
 * ------------------------------------------------------------------ */

/** The app was added to a space: register it, then ask for a Sheet if it has none yet. */
function onAddedToSpace(event) {
  const space = eventSpace_(event);
  if (isDirectMessage_(space)) {
    return reply_({ text: 'Hi! Type `/standup` here any time to submit your standup to your team.' });
  }
  const entry = registerSpace_(space);
  const clash = entry.sheetId ? otherSpaceUsing_(entry.name, entry.sheetId) : null;
  if (clash) {
    // This space was linked to a Sheet that another space has since taken over: keep the teams apart.
    updateSpace_(entry.name, function (s) { s.sheetId = ''; });
    return reply_({ text: '👋 Welcome back! The Sheet this space used before is now used by ' + label_(clash) +
      ', so I\'ve unlinked it to keep the two teams\' answers apart.\n\n' + notLinkedText_() });
  }
  if (entry.sheetId) {
    return reply_({ text: '👋 Welcome back! I\'ll keep saving standups to the same Google Sheet as before.\n' +
      scheduleText_(entry) });
  }
  return reply_({ text: '👋 Thanks for adding me! ' + scheduleText_(entry) + '\n\n' + notLinkedText_() +
    '\n\n' + helpText_() });
}

/** The app was removed from a space: stop posting there (the space's Sheet is untouched). */
function onRemovedFromSpace(event) {
  const name = eventSpace_(event).name;
  if (spaceByName_(name)) updateSpace_(name, function (s) { s.active = false; });
  return {};
}

/** User messages the bot directly or @-mentions it: commands, a Sheet link, or a help reply. */
function onMessage(event) {
  const space = eventSpace_(event);
  const msg = ((event.chat && event.chat.messagePayload) || {}).message || {};
  const args = String(msg.argumentText || msg.text || '').trim();
  const fullText = args + ' ' + (msg.text || '');

  if (!isDirectMessage_(space)) {
    const sheetId = (fullText.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1];
    if (sheetId) return reply_({ text: linkSheet_(space, sheetId) });

    const answer = handleCommand_(space, args);
    if (answer) return reply_({ text: answer });

    const entry = spaceByName_(space.name);
    if (!entry || !entry.sheetId) return reply_({ text: notLinkedText_() + '\n\n' + helpText_() });
  }
  return reply_({
    text: 'Hi! Use the button below or type `/standup` to submit your standup.' +
      (isDirectMessage_(space) ? '' : '\n\n' + helpText_()),
    accessoryWidgets: [openDialogButton_(space.name)],
  });
}

/** Settings commands. Returns the reply text, or '' if args isn't a command. */
function handleCommand_(space, args) {
  let m;
  if (/^(settings|status|schedule|help)$/i.test(args)) {
    const entry = spaceByName_(space.name) || registerSpace_(space);
    return scheduleText_(entry) + '\nGoogle Sheet: ' + (entry.sheetId ? 'linked' : 'not linked yet') +
      '\n\n' + helpText_();
  }

  if ((m = args.match(/^days?\s+(.+)$/i))) {
    const days = parseDays_(m[1]);
    if (!days) {
      return '❌ I couldn\'t read those days. Examples: `days weekdays`, `days mon wed fri`, `days mon-thu`, ' +
        '`days fri` (weekly), `days every day`.';
    }
    return saveSettings_(space, function (s) { set_(s, 'days', days); });
  }

  if ((m = args.match(/^times?\s+(\S+)\s+(\S+)\s+(\S+)$/i))) {
    const p = parseTime_(m[1]), r = parseTime_(m[2], true), d = parseTime_(m[3], true);
    if (!p || !r || !d) return badTime_();
    return saveSettings_(space, function (s) { set_(s, 'prompt', p); set_(s, 'reminder', r); set_(s, 'summary', d); });
  }

  if ((m = args.match(/^(prompt|reminder|summary|digest)\s+(\S+)$/i))) {
    const which = m[1].toLowerCase() === 'digest' ? 'summary' : m[1].toLowerCase();
    const t = parseTime_(m[2], which !== 'prompt');
    if (!t) return badTime_();
    return saveSettings_(space, function (s) { set_(s, which, t); });
  }

  if ((m = args.match(/^(timezone|time zone|tz)\s+(\S+)$/i))) {
    const tz = m[2];
    if (!validTz_(tz)) return '❌ I don\'t know the time zone `' + tz + '`. Use a name like `Asia/Singapore` or `Asia/Jakarta`.';
    return saveSettings_(space, function (s) { set_(s, 'tz', tz); });
  }
  return '';
}

/** Sets one of the space's own settings (days / tz / prompt / reminder / summary). */
function set_(s, key, value) { s[key] = value; s.custom[key] = value; }

function saveSettings_(space, mutate) {
  registerSpace_(space);
  const entry = updateSpace_(space.name, mutate);
  return '✅ Saved. ' + scheduleText_(entry) +
    '\n(A job that already ran today won\'t run again until its next standup day.)';
}

function badTime_() {
  return '❌ I couldn\'t read that time. Use 24-hour `HH:MM` like `09:30` (or `9am`, `2:30pm`). ' +
    'The reminder and summary can also be `off`.';
}

/** Slash command /standup (configure the command in the Chat API settings). */
function onAppCommand(event) {
  return openStandupDialog(event);
}

/** Opens the standup form dialog. Wired to the button via interaction: OPEN_DIALOG. */
function openStandupDialog(event) {
  const name = param_(event, 'space') || eventSpace_(event).name;
  const direct = spaceByName_(name);
  let candidates;
  if (direct) {
    if (!direct.sheetId) return dialog_([{ textParagraph: { text: notLinkedText_() } }]);
    candidates = [direct];
  } else {
    candidates = spacesForUser_(userId_(event)); // e.g. /standup in a DM with the bot
  }
  if (candidates.length === 0) {
    return dialog_([{ textParagraph: { text:
      'I couldn\'t tell which team this standup is for. Please open it from your team\'s space.' } }]);
  }

  const widgets = [];
  if (candidates.length > 1) {
    widgets.push({ selectionInput: { name: 'space', label: 'Team', type: 'DROPDOWN',
      items: candidates.map(function (s, i) { return { text: label_(s), value: s.name, selected: i === 0 }; }) } });
  }
  const w = words_(candidates);
  widgets.push(
    { textInput: { name: 'yesterday', label: w.doneQ, type: 'MULTIPLE_LINE' } },
    { textInput: { name: 'today', label: w.nextQ, type: 'MULTIPLE_LINE' } },
    { textInput: { name: 'blockers', label: 'Any blockers?', type: 'MULTIPLE_LINE',
                   hintText: 'Write "none" if you are clear' } });
  const params = candidates.length === 1 ? [{ key: 'space', value: candidates[0].name }] : [];
  widgets.push({ buttonList: { buttons: [{ text: 'SUBMIT',
    onClick: { action: { function: 'submitStandup', parameters: params } } }] } });
  return dialog_(widgets);
}

/** Saves the submitted form. Re-submitting the same day overwrites the earlier answer. */
function submitStandup(event) {
  const yesterday = input_(event, 'yesterday');
  const today = input_(event, 'today');
  const blockers = input_(event, 'blockers') || 'none';

  if (!yesterday || !today) {
    // Keep the dialog open and tell the user what is missing.
    return notify_('Please answer the first two questions.');
  }

  const space = spaceByName_(param_(event, 'space') || input_(event, 'space'));
  if (!space || !space.sheetId) {
    return notify_('Sorry, I couldn\'t tell which team this is for. Please try again from your team\'s space.');
  }

  const user = (event.chat && event.chat.user) || {};
  try {
    saveStandup_(space, user.name || 'unknown', user.displayName || '', yesterday, today, blockers);
  } catch (e) {
    console.error('Save failed for ' + label_(space) + ': ' + e);
    return notify_(e.noAccess
      ? 'I couldn\'t save your standup: I can\'t open this team\'s Google Sheet. Ask your team lead to share it (Editor) with ' + saHint_() + '.'
      : 'Sorry, saving failed. Please try again in a minute.');
  }

  return { action: {
    navigations: [{ endNavigation: { action: 'CLOSE_DIALOG' } }],
    notification: { text: '✅ Standup submitted. Thanks!' },
  }};
}

/**
 * Links a Sheet to a space. Two checks: the person posting the link must be able to open it
 * themselves (so nobody can point a space at a Sheet they have no access to, such as another
 * team's), and the bot's service account must be able to edit it.
 */
function linkSheet_(space, sheetId) {
  let name;
  try {
    name = SpreadsheetApp.openById(sheetId).getName(); // runs as the person who posted the link
  } catch (e) {
    console.error('Link failed (user access) for ' + space.name + ': ' + e);
    return '❌ I couldn\'t open that Sheet as you. Check the link, and that you have access to the Sheet.';
  }
  const other = otherSpaceUsing_(space.name, sheetId);
  if (other) {
    return '❌ That Sheet is already used by ' + label_(other) + '. Each space needs its own Sheet, otherwise the two ' +
      'teams\' rosters and answers get mixed. Create a new Sheet for this space and link that one instead.';
  }
  const probe = { name: space.name, sheetId: sheetId };
  try {
    ensureTab_(probe, CONFIG.SHEETS.ROSTER, ROSTER_HEADERS, false);
    ensureTab_(probe, CONFIG.SHEETS.STANDUPS, STANDUP_HEADERS, true);
  } catch (e) {
    console.error('Link failed (bot access) for ' + space.name + ': ' + e);
    return e.noAccess
      ? '❌ I can\'t open that Sheet yet. Share it (Editor) with ' + saHint_() + ', then send the link again.'
      : '❌ Something went wrong setting up that Sheet. Please try again in a minute.';
  }
  registerSpace_(space);
  const entry = updateSpace_(space.name, function (s) { s.sheetId = sheetId; s.active = true; });
  syncRoster_(entry);
  return '✅ Standups for this space will be saved to *' + name + '*.\n' +
    'Only the bot needs access to the Sheet. Share it with your team as well if you want them to see the answers there.\n' +
    scheduleText_(entry);
}

/* ------------------------------------------------------------------ *
 * Space registry (Script Properties: "space:spaces/XXXX" -> JSON)
 * ------------------------------------------------------------------ */

/** Parses a registry value, filling in CONFIG defaults for anything not set. */
function parseSpace_(name, raw) {
  const v = JSON.parse(raw);
  return {
    name: name,
    sheetId: v.sheet || '',
    active: v.active !== false,
    displayName: v.name || '',
    added: v.added || 0,
    tz: v.tz || CONFIG.TIMEZONE,
    days: v.days || CONFIG.DAYS,
    prompt: v.prompt || CONFIG.PROMPT,
    reminder: v.reminder || CONFIG.REMINDER,
    summary: v.summary || CONFIG.SUMMARY,
    custom: { tz: v.tz, days: v.days, prompt: v.prompt, reminder: v.reminder, summary: v.summary },
  };
}

function allSpaces_() {
  const props = PropertiesService.getScriptProperties();
  importLegacy_(props);
  const all = props.getProperties();
  const out = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(SPACE_PREFIX) !== 0) return;
    try {
      out.push(parseSpace_(k.slice(SPACE_PREFIX.length), all[k]));
    } catch (e) {
      console.error('Ignoring malformed Script Property ' + k + ': ' + e);
    }
  });
  return out.sort(function (a, b) { return a.added - b.added; });
}

/** Another active space that already saves to this Sheet, or null. Two spaces on one Sheet would mix their rosters and answers. */
function otherSpaceUsing_(spaceName, sheetId) {
  return allSpaces_().filter(function (s) {
    return s.active && s.sheetId === sheetId && s.name !== spaceName;
  })[0] || null;
}

/** Active spaces that have a Sheet linked: the ones the scheduler serves. */
function linkedSpaces_() {
  return allSpaces_().filter(function (s) { return s.active && s.sheetId; });
}

function spaceByName_(name) {
  if (!name) return null;
  const raw = PropertiesService.getScriptProperties().getProperty(SPACE_PREFIX + name);
  if (!raw) return allSpaces_().filter(function (s) { return s.name === name; })[0] || null; // may import legacy
  return parseSpace_(name, raw);
}

/**
 * Writes an entry. Only settings a space set explicitly are stored, so changing CONFIG
 * still changes the defaults for spaces that never chose their own.
 */
function saveSpace_(s) {
  const v = { sheet: s.sheetId || '', active: s.active !== false, name: s.displayName || '', added: s.added || Date.now() };
  ['tz', 'days', 'prompt', 'reminder', 'summary'].forEach(function (k) {
    if (s.custom && s.custom[k]) v[k] = s.custom[k];
  });
  PropertiesService.getScriptProperties().setProperty(SPACE_PREFIX + s.name, JSON.stringify(v));
}

/**
 * Read-modify-write of one entry under the script lock. mutate(s) may change sheetId, active,
 * displayName, or use set_() for the settings days / tz / prompt / reminder / summary.
 */
function updateSpace_(name, mutate) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const s = spaceByName_(name);
    if (!s) throw new Error('Unknown space ' + name);
    mutate(s);
    saveSpace_(s);
    return parseSpace_(name, PropertiesService.getScriptProperties().getProperty(SPACE_PREFIX + name));
  } finally {
    lock.releaseLock();
  }
}

/** Adds the space to the registry, or re-activates it (keeping its Sheet and settings). Returns the entry. */
function registerSpace_(space) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const entry = spaceByName_(space.name) ||
      parseSpace_(space.name, JSON.stringify({ added: Date.now() }));
    entry.active = true;
    if (space.displayName) entry.displayName = space.displayName;
    saveSpace_(entry);
    return entry;
  } finally {
    lock.releaseLock();
  }
}

/** One-time import of an older single-space setup (SPACE_NAME + SHEET_ID). */
function importLegacy_(props) {
  if (props.getProperty('LEGACY_IMPORTED')) return;
  const name = (props.getProperty('SPACE_NAME') || '').trim();
  const sheetId = (props.getProperty('SHEET_ID') || '').trim();
  if (name && sheetId && !props.getProperty(SPACE_PREFIX + name)) {
    props.setProperty(SPACE_PREFIX + name, JSON.stringify({ sheet: sheetId, active: true, name: '', added: 1 }));
    console.log('Imported legacy space ' + name + ' with Sheet ' + sheetId);
  }
  props.setProperty('LEGACY_IMPORTED', 'true');
}

/** Spaces whose roster lists this user. Sheets the user can't open are skipped. */
function spacesForUser_(userId) {
  if (!userId) return [];
  return linkedSpaces_().filter(function (s) {
    try { return activeUserIds_(s).indexOf(userId) >= 0; }
    catch (e) { return false; }
  });
}

function label_(space) {
  return space.displayName || space.name;
}

/* ------------------------------------------------------------------ *
 * Storage (each space's own Google Sheet, via the Sheets API as the service account)
 * ------------------------------------------------------------------ */

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets/';

/** Calls the Sheets API as the service account. A 403/404 means the Sheet isn't shared with it (err.noAccess). */
function sheetsApi_(method, path, body) {
  const opts = {
    method: method,
    headers: { Authorization: 'Bearer ' + appToken_() },
    muteHttpExceptions: true,
  };
  if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
  const resp = UrlFetchApp.fetch(SHEETS_API + path, opts);
  const code = resp.getResponseCode();
  const text = resp.getContentText();
  if (code >= 300) {
    const err = new Error('Sheets API ' + code + ': ' + text.slice(0, 500));
    // "API not enabled" is also a 403, but sharing the Sheet won't fix that one.
    if ((code === 403 || code === 404) && !/SERVICE_DISABLED|has not been used|is disabled/.test(text)) err.noAccess = true;
    throw err;
  }
  return JSON.parse(text || '{}');
}

/** The Sheet's title and its tabs (title -> sheetId), cached for this execution. */
const TABS_CACHE_ = {};
function tabs_(space) {
  if (!space.sheetId) throw new Error('no Google Sheet linked');
  if (!TABS_CACHE_[space.sheetId]) {
    const res = sheetsApi_('get', space.sheetId + '?fields=properties.title,sheets.properties(sheetId,title)');
    const tabs = {};
    (res.sheets || []).forEach(function (t) { tabs[t.properties.title] = t.properties.sheetId; });
    TABS_CACHE_[space.sheetId] = { title: (res.properties || {}).title || '', tabs: tabs };
  }
  return TABS_CACHE_[space.sheetId];
}

/** A1 range for a tab, URL-encoded: 'Tab name'!A1:G1 */
function a1_(tab, range) {
  return encodeURIComponent("'" + tab.replace(/'/g, "''") + "'" + (range ? '!' + range : ''));
}

/** Creates the tab with a frozen header row if it doesn't exist. textFirstCol keeps column A as plain text. */
function ensureTab_(space, name, headers, textFirstCol) {
  const meta = tabs_(space);
  if (meta.tabs[name] !== undefined) return;
  let id;
  try {
    const res = sheetsApi_('post', space.sheetId + ':batchUpdate', { requests: [
      { addSheet: { properties: { title: name, gridProperties: { frozenRowCount: 1 } } } }] });
    id = res.replies[0].addSheet.properties.sheetId;
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
    delete TABS_CACHE_[space.sheetId]; // created meanwhile by another run
    return;
  }
  meta.tabs[name] = id;
  if (textFirstCol) {
    sheetsApi_('post', space.sheetId + ':batchUpdate', { requests: [{ repeatCell: {
      range: { sheetId: id, startColumnIndex: 0, endColumnIndex: 1 },
      cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
      fields: 'userEnteredFormat.numberFormat' } }] });
  }
  writeRange_(space, name, 'A1', [headers]);
}

/** All rows of a tab (header included) as raw values; [] if the tab doesn't exist. Dates come back as serial numbers. */
function readTab_(space, name) {
  if (tabs_(space).tabs[name] === undefined) return [];
  const res = sheetsApi_('get', space.sheetId + '/values/' + a1_(name) +
    '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER');
  return res.values || [];
}

/** Values are written RAW: answers are stored exactly as typed (a leading "=" never becomes a formula). */
function writeRange_(space, name, range, rows) {
  sheetsApi_('put', space.sheetId + '/values/' + a1_(name, range) + '?valueInputOption=RAW', { values: rows });
}

function appendRows_(space, name, rows) {
  sheetsApi_('post', space.sheetId + '/values/' + a1_(name, 'A1') +
    ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: rows });
}

/** Writes several single cells in one call. updates: [{ cell: 'C5', value: 'LEFT' }]. Values are written RAW. */
function setCells_(space, name, updates) {
  if (!updates.length) return;
  sheetsApi_('post', space.sheetId + '/values:batchUpdate', {
    valueInputOption: 'RAW',
    data: updates.map(function (u) {
      return { range: "'" + name.replace(/'/g, "''") + "'!" + u.cell, values: [[u.value]] };
    }),
  });
}

function standupRows_(space) {
  ensureTab_(space, CONFIG.SHEETS.STANDUPS, STANDUP_HEADERS, true);
  return readTab_(space, CONFIG.SHEETS.STANDUPS);
}

function rosterRows_(space) {
  ensureTab_(space, CONFIG.SHEETS.ROSTER, ROSTER_HEADERS, false);
  return readTab_(space, CONFIG.SHEETS.ROSTER);
}

function cell_(row, i) {
  return row[i] === undefined || row[i] === null ? '' : row[i];
}

function saveStandup_(space, userId, name, yesterday, today, blockers) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const values = standupRows_(space);
    const date = todayStr_(space.tz);
    let rowNum = -1;
    for (let i = 1; i < values.length; i++) {
      if (dateStr_(cell_(values[i], 0), space.tz) === date && String(cell_(values[i], 1)) === userId) { rowNum = i + 1; break; }
    }
    const row = [date, userId, name, yesterday, today, blockers,
      Utilities.formatDate(new Date(), space.tz, 'yyyy-MM-dd HH:mm:ss')];
    if (rowNum > 0) writeRange_(space, CONFIG.SHEETS.STANDUPS, 'A' + rowNum + ':G' + rowNum, [row]);
    else appendRows_(space, CONFIG.SHEETS.STANDUPS, [row]);

    // Remember the display name on the roster (the members API doesn't return it for apps).
    if (name) {
      const rv = rosterRows_(space);
      for (let i = 1; i < rv.length; i++) {
        if (String(cell_(rv[i], 0)) === userId) {
          if (!cell_(rv[i], 1)) writeRange_(space, CONFIG.SHEETS.ROSTER, 'B' + (i + 1), [[name]]);
          return;
        }
      }
      appendRows_(space, CONFIG.SHEETS.ROSTER, [[userId, name, true]]);
    }
  } finally {
    lock.releaseLock();
  }
}

function todaysRows_(space) {
  const date = todayStr_(space.tz);
  return standupRows_(space).slice(1)
    .filter(function (r) { return dateStr_(cell_(r, 0), space.tz) === date; })
    .map(function (r) {
      return { userId: String(cell_(r, 1)), name: cell_(r, 2), yesterday: cell_(r, 3), today: cell_(r, 4), blockers: cell_(r, 5) };
    });
}

/** Active = anyone on the space's Roster whose Active cell is not FALSE (set by hand) or LEFT (set by the bot). */
function activeUserIds_(space) {
  return rosterRows_(space).slice(1)
    .filter(function (r) { return cell_(r, 0) && isActiveCell_(cell_(r, 2)); })
    .map(function (r) { return String(r[0]); });
}

function isActiveCell_(v) {
  const s = String(v).toUpperCase();
  return s !== 'FALSE' && s !== 'LEFT';
}

function missingUserIds_(space) {
  const done = {};
  todaysRows_(space).forEach(function (r) { done[r.userId] = true; });
  return activeUserIds_(space).filter(function (id) { return !done[id]; });
}

/**
 * Keeps the space's Roster in step with the space's members: adds new human members, marks people
 * who left as LEFT (so they stop being chased), and flips them back to TRUE if they rejoin.
 * A hand-set FALSE is never touched.
 */
function syncRoster_(space) {
  let rows;
  try {
    rows = rosterRows_(space);
  } catch (e) {
    if (e.noAccess) throw e; // let the caller report a Sheet the bot can't open
    console.error('Roster sync failed for ' + label_(space) + ': ' + e);
    return;
  }
  try {
    const members = listHumanMembers_(space);
    const isMember = {};
    members.forEach(function (id) { isMember[id] = true; });

    const known = {};
    const changes = [];
    rows.slice(1).forEach(function (r, i) {
      const id = String(cell_(r, 0));
      if (!id) return;
      known[id] = true;
      // An empty member list is more likely an API problem than an empty space: change nothing then.
      if (!members.length) return;
      const status = String(cell_(r, 2)).toUpperCase();
      const cellRef = 'C' + (i + 2); // rows.slice(1) starts at sheet row 2
      if (!isMember[id] && isActiveCell_(status)) changes.push({ cell: cellRef, value: 'LEFT' });
      else if (isMember[id] && status === 'LEFT') changes.push({ cell: cellRef, value: true }); // rejoined
      // A hand-set FALSE is never changed.
    });

    const add = members.filter(function (id) { return !known[id]; })
      .map(function (id) { return [id, '', true]; });
    if (add.length) appendRows_(space, CONFIG.SHEETS.ROSTER, add);
    setCells_(space, CONFIG.SHEETS.ROSTER, changes);
  } catch (e) {
    console.error('Roster sync failed for ' + label_(space) + ' (add users manually on its Roster tab): ' + e);
  }
}

/** Run manually to seed (or refresh) the Roster of every linked space. */
function syncRoster() {
  linkedSpaces_().forEach(function (s) {
    try { syncRoster_(s); } catch (e) { console.error(label_(s) + ': ' + e); }
  });
}

/* ------------------------------------------------------------------ *
 * Chat API calls as the app (service account)
 * ------------------------------------------------------------------ */

function postMessage_(space, message) {
  return chatApi_('post', space.name + '/messages', message);
}

function listHumanMembers_(space) {
  const ids = [];
  let pageToken = '';
  do {
    const res = chatApi_('get', space.name + '/members?pageSize=100' +
      (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
    (res.memberships || []).forEach(function (m) {
      if (m.member && m.member.type === 'HUMAN' && m.state !== 'NOT_A_MEMBER') ids.push(m.member.name);
    });
    pageToken = res.nextPageToken || '';
  } while (pageToken);
  return ids;
}

function chatApi_(method, path, body) {
  const opts = {
    method: method,
    headers: { Authorization: 'Bearer ' + appToken_() },
    muteHttpExceptions: true,
  };
  if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
  const resp = UrlFetchApp.fetch('https://chat.googleapis.com/v1/' + path, opts);
  if (resp.getResponseCode() >= 300) {
    throw new Error('Chat API ' + resp.getResponseCode() + ': ' + resp.getContentText());
  }
  return JSON.parse(resp.getContentText() || '{}');
}

/** Service-account OAuth token (Chat as the app + Sheets), cached for ~50 min. No external library needed. */
function appToken_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('appToken:chat+sheets');
  if (cached) return cached;

  const key = JSON.parse(prop_('SA_KEY'));
  const now = Math.floor(Date.now() / 1000);
  const b64 = function (s) { return Utilities.base64EncodeWebSafe(s).replace(/=+$/, ''); };
  const unsigned = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/chat.bot https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const sig = Utilities.base64EncodeWebSafe(
    Utilities.computeRsaSha256Signature(unsigned, key.private_key)).replace(/=+$/, '');
  const resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig },
    muteHttpExceptions: true,
  });
  const data = JSON.parse(resp.getContentText());
  if (!data.access_token) throw new Error('Token request failed: ' + resp.getContentText());
  cache.put('appToken:chat+sheets', data.access_token, 3000);
  return data.access_token;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function openDialogButton_(spaceName) {
  const action = { function: 'openStandupDialog', interaction: 'OPEN_DIALOG' };
  if (spaceName) action.parameters = [{ key: 'space', value: spaceName }];
  return { buttonList: { buttons: [{ text: 'Submit standup', onClick: { action: action } }] } };
}

function promptCard_(space) {
  return { cardId: 'standup-prompt', card: { sections: [{ widgets: [openDialogButton_(space.name)] }] } };
}

function dialog_(widgets) {
  return { action: { navigations: [{ pushCard: {
    header: { title: 'Daily standup' },
    sections: [{ widgets: widgets }],
  }}]}};
}

function reply_(message) {
  return { hostAppDataAction: { chatDataAction: { createMessageAction: { message: message } } } };
}

function notify_(text) {
  return { action: { notification: { text: text } } };
}

function notLinkedText_() {
  return 'This space isn\'t linked to a Google Sheet yet. To set it up:\n' +
    '1. Create a Google Sheet.\n' +
    '2. Share it (Editor) with ' + saHint_() + '. Sharing it with your team is optional.\n' +
    '3. @-mention me here with the Sheet\'s link.';
}

function helpText_() {
  return 'Settings (@-mention me with one of these):\n' +
    '• `settings`: show this space\'s schedule\n' +
    '• `days mon wed fri`: set the standup days (`weekdays`, `every day`, `mon-thu`, or one day such as `fri` for weekly)\n' +
    '• `times 09:00 10:00 11:00`: set the prompt, reminder and summary times\n' +
    '• `prompt 08:30`, `reminder 09:30` or `summary 10:30`: set one time (`reminder off` / `summary off` turns it off)\n' +
    '• `timezone Asia/Jakarta`: set the time zone\n' +
    '• a Google Sheet link: save this space\'s standups to that Sheet';
}

function scheduleText_(space) {
  const t = function (v) { return v === 'off' ? 'off' : v; };
  return 'Schedule (' + formatDays_(space.days) + ', ' + space.tz + '): prompt ' + t(space.prompt) + ', reminder ' + t(space.reminder) +
    ', summary ' + t(space.summary) + '. Each runs within about 15 minutes of its time.';
}

const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/**
 * "weekdays", "every day", "mon wed fri", "mon,wed,fri", "mon-thu", "fri-mon", "friday", "weekly fri"
 * -> canonical "mon,wed,fri" (Monday first). Invalid -> null.
 */
function parseDays_(text) {
  const raw = String(text).toLowerCase().trim();
  if (/^(every ?day|daily|all|all days)$/.test(raw)) return DAY_NAMES.join(',');
  const s = raw.replace(/^(weekly|every|on)\s+/, '');
  if (/^(weekdays?|work ?days?)$/.test(s)) return 'mon,tue,wed,thu,fri';
  const dayNum = function (t) {
    const i = DAY_NAMES.indexOf(t.slice(0, 3));
    return i >= 0 && /^[a-z]+$/.test(t) ? i + 1 : 0;
  };
  const picked = {};
  const tokens = s.split(/[\s,;\/&]+|\band\b/).filter(function (t) { return t; });
  if (!tokens.length) return null;
  for (let i = 0; i < tokens.length; i++) {
    const range = tokens[i].split(/[-–]/);
    if (range.length === 1) {
      const d = dayNum(range[0]);
      if (!d) return null;
      picked[d] = true;
    } else if (range.length === 2) {
      const a = dayNum(range[0]), b = dayNum(range[1]);
      if (!a || !b) return null;
      for (let d = a; ; d = d % 7 + 1) { picked[d] = true; if (d === b) break; } // wraps past Sunday
    } else {
      return null;
    }
  }
  return daysToString_(Object.keys(picked).map(Number));
}

function daysToString_(nums) {
  return nums.sort(function (a, b) { return a - b; }).map(function (d) { return DAY_NAMES[d - 1]; }).join(',');
}

/** "mon,wed,fri" -> [1, 3, 5] (1=Mon .. 7=Sun). */
function daysOf_(str) {
  return String(str || '').split(',').map(function (t) { return DAY_NAMES.indexOf(t.trim()) + 1; })
    .filter(function (d) { return d > 0; });
}

/** "mon,tue,wed,thu,fri" -> "weekdays"; "mon,wed,fri" -> "Mon, Wed, Fri"; one day -> "Fri only". */
function formatDays_(str) {
  const days = daysOf_(str);
  if (days.join() === '1,2,3,4,5') return 'weekdays';
  if (days.length === 7) return 'every day';
  const names = days.map(function (d) { return DAY_NAMES[d - 1].charAt(0).toUpperCase() + DAY_NAMES[d - 1].slice(1); });
  return names.length === 1 ? names[0] + ' only' : names.join(', ');
}

/** Daily wording ("yesterday / today") for weekday or every-day standups, otherwise "since the last standup". */
function words_(spaces) {
  const daily = spaces.every(function (s) {
    const d = daysOf_(s.days).join();
    return d === '1,2,3,4,5' || d === '1,2,3,4,5,6,7';
  });
  return daily
    ? { title: 'daily standup', doneQ: 'What did you do yesterday?', nextQ: 'What will you do today?',
        done: 'Yesterday', next: 'Today' }
    : { title: 'standup', doneQ: 'What have you done since the last standup?',
        nextQ: 'What will you do before the next one?', done: 'Since last standup', next: 'Next' };
}

/** "9", "09:30", "9am", "2:30pm", "14:00" -> "HH:MM". "off" -> "off" when allowOff. Invalid -> null. */
function parseTime_(text, allowOff) {
  const s = String(text).trim().toLowerCase();
  if (s === 'off') return allowOff ? 'off' : null;
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === 'pm' ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return ('0' + h).slice(-2) + ':' + ('0' + min).slice(-2);
}

/** "HH:MM" -> minutes after midnight; "off" or invalid -> null. */
function minutesOf_(hhmm) {
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function validTz_(tz) {
  if (typeof Intl === 'undefined') return /^(UTC|[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)+)$/.test(tz);
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}

/** "the bot (standup-bot@project.iam.gserviceaccount.com)": the address teams share their Sheet with. */
function saHint_() {
  let email = '';
  try { email = JSON.parse(prop_('SA_KEY')).client_email || ''; } catch (e) { /* SA_KEY missing or malformed */ }
  return email ? 'the bot (' + email + ')' : 'the bot\'s service account';
}

/** The Chat space an interaction event came from ({} if none). */
function eventSpace_(event) {
  const c = (event && event.chat) || {};
  const p = c.buttonClickedPayload || c.appCommandPayload || c.messagePayload ||
            c.addedToSpacePayload || c.removedFromSpacePayload || c.widgetUpdatedPayload || {};
  return p.space || (p.message && p.message.space) || c.space || {};
}

function userId_(event) {
  return ((event.chat && event.chat.user) || {}).name || '';
}

function isDirectMessage_(space) {
  return space.spaceType === 'DIRECT_MESSAGE' || space.type === 'DM' || space.singleUserBotDm === true;
}

function mentions_(userIds) {
  return userIds.map(function (id) { return '<' + id + '>'; }).join(' ');
}

function input_(event, name) {
  const f = event.commonEventObject && event.commonEventObject.formInputs;
  const v = f && f[name] && f[name].stringInputs && f[name].stringInputs.value;
  return v && v[0] ? String(v[0]).trim() : '';
}

function param_(event, key) {
  const p = event.commonEventObject && event.commonEventObject.parameters;
  return p && p[key] ? String(p[key]) : '';
}

function prop_(key) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) throw new Error('Missing Script Property: ' + key);
  return v;
}

function todayStr_(tz) { return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'); }

/** A Date column value as "yyyy-MM-dd": text as is, a Sheets serial date number, or a Date. */
function dateStr_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  if (typeof v === 'number') { // days since 1899-12-30
    return Utilities.formatDate(new Date(Math.round((Math.floor(v) - 25569) * 86400000)), 'UTC', 'yyyy-MM-dd');
  }
  return String(v).trim();
}

/** True if today (in the space's time zone) is listed on the space's own Holidays tab. */
function isHoliday_(space) {
  const today = todayStr_(space.tz);
  return readTab_(space, CONFIG.SHEETS.HOLIDAYS)
    .some(function (r) { return cell_(r, 0) !== '' && dateStr_(r[0], space.tz) === today; });
}

function chunk_(text, size) {
  const out = [];
  let cur = '';
  text.split('\n').forEach(function (line) {
    if ((cur + '\n' + line).length > size) { out.push(cur); cur = line; }
    else cur = cur ? cur + '\n' + line : line;
  });
  if (cur) out.push(cur);
  return out;
}

/* ------------------------------------------------------------------ *
 * One-time setup / admin / manual testing (run from the editor)
 * ------------------------------------------------------------------ */

/**
 * Run once: replaces any old triggers with a single tick() every 15 minutes, which serves every
 * space at its own times. Re-running is safe. Changing times later needs no re-run.
 */
function installTriggers() {
  const ours = { tick: true, sendPrompt: true, sendReminder: true, sendDigest: true };
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (ours[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(15).create();
}

/** Logs every registered space: its schedule, its Sheet, and whether the bot's service account can open it. */
function listSpaces() {
  const spaces = allSpaces_();
  if (!spaces.length) { console.log('No spaces yet. Add the app to a space.'); return; }
  const bySheet = {};
  spaces.filter(function (s) { return s.active && s.sheetId; }).forEach(function (s) {
    (bySheet[s.sheetId] = bySheet[s.sheetId] || []).push(s);
  });
  spaces.forEach(function (s) {
    let sheet = 'no Sheet linked';
    if (s.sheetId) {
      try { sheet = tabs_(s).title + ' <https://docs.google.com/spreadsheets/d/' + s.sheetId + '/edit>'; }
      catch (e) { sheet = 'BOT CANNOT OPEN ' + s.sheetId + (e.noAccess ? ' (not shared with ' + saHint_() + ')' : ' (' + e.message + ')'); }
    }
    const sharing = s.active && s.sheetId ? (bySheet[s.sheetId] || []).filter(function (o) { return o.name !== s.name; }) : [];
    if (sharing.length) sheet += '  ⚠️ SAME SHEET AS ' + sharing.map(label_).join(', ') + ' (each space should have its own)';
    console.log((s.active ? '[active]   ' : '[inactive] ') + label_(s) + ' (' + s.name + ')\n' +
      '    ' + scheduleText_(s) + '\n    Sheet: ' + sheet);
  });
}

/** Testing from the editor: posts a test prompt to the most recently added linked space. */
function testPromptNow() {
  const spaces = linkedSpaces_();
  if (!spaces.length) throw new Error('No active space has a Sheet linked yet.');
  const space = spaces[spaces.length - 1];
  postMessage_(space, { text: '🧪 Test prompt', cardsV2: [promptCard_(space)] });
  console.log('Posted test prompt to ' + label_(space));
}


/**
 * Testing from the editor: posts a test prompt to EVERY active space that has a Sheet linked.
 * One failing space doesn't stop the others; the log lists what happened in each.
 */
function testPromptAll() {
  const spaces = linkedSpaces_();
  if (!spaces.length) throw new Error('No active space has a Sheet linked yet.');
  const failed = [];
  spaces.forEach(function (space) {
    try {
      postMessage_(space, { text: '🧪 Test prompt', cardsV2: [promptCard_(space)] });
      console.log('Posted test prompt to ' + label_(space));
    } catch (e) {
      console.error('FAILED ' + label_(space) + ': ' + e);
      failed.push(label_(space));
    }
  });
  console.log('Done: ' + (spaces.length - failed.length) + ' of ' + spaces.length + ' spaces' +
    (failed.length ? '. Failed: ' + failed.join(', ') : '.'));
}
