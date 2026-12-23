# <img src="avatar.png" alt="Standup Bot avatar" width="48" align="absmiddle"> Standup Bot (Google Chat + Apps Script)

A Google Chat app that prompts team members for a standup (daily by default), reminds the ones who haven't submitted, and posts a summary. Each team's answers are stored in that team's own Google Sheet. It runs entirely on Google Apps Script, so there is no server to host.

- **Team leads:** the bot is already set up for you. Follow the [Quick start for team leads](#quick-start-for-team-leads) to add it to your space (about 5 minutes).
- **Bot owner:** do the [one-time setup](#for-the-bot-owner-one-time-setup) once for the whole organisation.

**Schedule.** Each space can choose its own days (for example weekdays, Mon/Wed/Fri, or weekly on Fridays), times and time zone. Spaces that don't set their own use these defaults:

| Default time (weekdays, Asia/Singapore) | Job | What it does |
|------|----------|--------------|
| 09:00 | prompt | Posts a "Submit standup" button and @-mentions every active team member |
| 10:00 | reminder | @-mentions only those who haven't submitted, with the button again |
| 11:00 | summary | Posts everyone's answers (🚧 marks a blocker) and lists who is still missing |

Each job runs up to about 15 minutes after its time. Days that aren't one of the space's standup days, and any date listed on a team's `Holidays` tab, are skipped.

Team members click the button (or type `/standup`), fill in a dialog (yesterday / today / blockers; for spaces that don't meet every weekday the questions become "since the last standup" / "before the next one"), and the answer is saved as a row in their team's Sheet. Submitting again on the same day overwrites the earlier answer.

---

## Quick start for team leads

### 1. Add the app to your space
Open the space → Apps & integrations → add the standup bot (ask the bot owner for its name if you can't find it). The bot replies with setup instructions.

### 2. Create your team's Sheet
Create a blank Google Sheet (or reuse an existing standup Sheet) and share it (**Editor**) with **the bot's address**, which ends in `iam.gserviceaccount.com`. The bot's welcome message shows the exact address. The bot reads and writes the Sheet itself, so without this nothing gets posted or saved.

You don't need to share it with your team: they submit through Chat. Share it with them (Viewer is enough) only if you want them to read the answers in the Sheet. You do need to be able to open the Sheet yourself to link it in the next step.

### 3. Link the Sheet
In the space, @-mention the bot with the Sheet's link, for example:

`@Standup Bot https://docs.google.com/spreadsheets/d/…/edit`

The bot creates the `Roster` and `Standups` tabs, fills the Roster with the space's members, and confirms which Sheet it will use. That's it: prompts start on the next standup day.

Use a separate Sheet for each space. If you link a Sheet that another space already uses, the bot refuses and names that space, because two teams on one Sheet would mix their rosters and answers.

### 4. Choose who is chased
In your Sheet, open the `Roster` tab and set **Active** to `FALSE` for anyone who doesn't need to give an update. They are then left out of the prompt, reminder and "not submitted" list, but can still submit if they want to. Any cell that isn't `FALSE` or `LEFT` counts as active.

People who leave the space are marked `LEFT` by the bot at the next prompt, so they stop being chased, and they go back to `TRUE` if they rejoin. You never need to set `LEFT` yourself.

Do not delete rows to remove someone. Anyone still in the space is re-added as active each morning, so the row would come back. Setting `FALSE` is permanent because the bot never changes a `FALSE` you set.

### 5. Optional: change the schedule
Anyone in the space can @-mention the bot with:

| Command | Effect |
|---------|--------|
| `settings` | Shows this space's schedule, time zone and whether a Sheet is linked |
| `days mon wed fri` | Sets the standup days. Also accepts `weekdays`, `every day`, ranges such as `mon-thu`, or one day such as `fri` for a weekly standup |
| `times 08:30 09:30 10:30` | Sets the prompt, reminder and summary times |
| `prompt 08:30` / `reminder 09:30` / `summary 10:30` | Sets one time. `reminder off` or `summary off` turns that job off (the prompt can't be off) |
| `timezone Asia/Jakarta` | Sets the time zone (an IANA name such as `Asia/Singapore`, `Asia/Kolkata`, `Europe/London`) |

Times can be written `09:30`, `9:30`, `9am` or `2:30pm`. Changes take effect within 15 minutes. Each job runs at most once a day, so if you move a time after that job has already run, it next runs on the next standup day. If you move a time to within the last hour, that job runs within 15 minutes.

All three jobs (prompt, reminder, summary) run on the same days. Only weekly-style patterns are supported: "every other week" or "first Monday of the month" isn't. Submissions only count for the day they're made, so ask people to submit on the standup day itself.

### 6. Optional: holidays
In your Sheet, create a tab named `Holidays` and list dates (one per row, column A). The bot posts nothing in your space on those days.

### Good to know
- **First click:** each team member approves the app's permissions once, the first time they click the button. It shows as "unverified" because it is an internal app.
- **Names:** the Roster's Name column starts blank and fills in the first time each person submits. A blank name means that person hasn't submitted yet.
- **New joiners** are added to the Roster automatically at the next prompt, and people who leave are marked `LEFT`. A new joiner who submits before that is added straight away.
- **Reminders** are @-mentions in the space, not direct messages.
- **Privacy:** only the bot and the people you share the Sheet with can see your team's answers. Other teams and the bot owner can't, unless you share it with them.
- **Who can change settings:** anyone in the space can change the schedule or link a different Sheet. The bot's confirmation is posted in the space, so changes are visible to everyone. A new Sheet link switches the space to that Sheet; the old Sheet is left as it is.
- **Direct messages:** `/standup` in a direct message with the bot saves to the team whose Roster lists you, and shows a Team dropdown if you're on more than one.
- **Stopping the bot:** remove the app from the space. Your Sheet is kept, and adding the app back resumes with the same Sheet and settings.

### Troubleshooting

| Symptom | Likely cause and fix |
|---------|----------------------|
| The app can't be found or added to the space | Ask the bot owner to make the app visible to you and your team. |
| "I couldn't open that Sheet as you" when linking | Check the link is a Google Sheet that you can open yourself. |
| "I can't open that Sheet yet" when linking | Share the Sheet (Editor) with the bot's address shown in the message, then post the link again. |
| You can't share the Sheet with the bot's address | Your organisation may block sharing outside its domain. Ask the bot owner (they may need a Workspace admin to allow it). |
| "I can't open this team's Google Sheet" on submit, or "I can't open this space's standup Sheet" posted in the morning | The Sheet is no longer shared with the bot. Share it again (Editor), or link a new Sheet. |
| No prompt at the expected time | @-mention the bot with `settings` to check the days, times and time zone, and that a Sheet is linked. |
| The bot ignores my message with the Sheet link | In a space the bot only sees messages that @-mention it, so @-mention it in the same message. The link must be a native Google Sheet (`docs.google.com/spreadsheets/d/…`), not a Drive folder, a shortened link or an uploaded Excel file. For an Excel file, open it and choose **File → Save as Google Sheets**, then link that one. |
| "That Sheet is already used by …" when linking | Each space needs its own Sheet, otherwise two teams' rosters and answers get mixed. Create a new Sheet for this space and link that one. |
| "Could not load dialog", or the button does nothing | Approve the permission prompt the first time you click (Advanced → Go to the app → Allow), then click again. Use the button in the latest prompt, because buttons in much older messages may stop working. If it fails for everyone, tell the bot owner. |
| `/standup` in a direct message says it couldn't tell which team you're in | A direct message only works if you're on a team's Roster. Use the button or `/standup` inside your team's space instead. New joiners get onto the Roster at the next prompt. |
| The bot replied ❌ to `days`, `times` or `timezone` | Use `days mon wed fri`, `times 09:00 10:00 11:00` and an IANA time zone name such as `timezone Asia/Singapore` (not "SGT"). `settings` shows what is set now. |
| A team lead, or anyone who doesn't give updates, keeps being @-mentioned | Set their **Active** cell on the `Roster` tab to `FALSE`. People who have left the space are marked `LEFT` by the bot automatically at the next prompt. |
| A new joiner isn't being chased | New members are added to the Roster at the next prompt. If they submit before then, they're added straight away. |
| Someone shows as "not submitted" although they submitted | A standup counts for the day it is submitted, in the space's time zone. Check `settings` and fix the time zone with `timezone …` if it's wrong, and ask people to submit on the standup day itself. |
| No reminder or summary was posted | The reminder is only posted when someone is still missing, so none is normal when everyone has submitted. Either one may also be switched off: check `settings`. |

---

## For the bot owner (one-time setup)

**One deployment, one Google Sheet per space.** You set the bot up once: one Apps Script project, one Google Cloud project, one service account. After that, team leads add the bot to their own spaces with the Quick start; you don't need to do anything per space, and you don't need access to any team's Sheet: teams share their Sheet with the service account instead. Never share your `SA_KEY` (see step 3).

The list of spaces, their Sheets and their settings is kept in the script's Script Properties, not in a sheet (see "Managing spaces").

### What's in this package

- `Code.gs`: the bot
- `appsscript.json`: the Apps Script manifest (scopes, time zone, Chat add-on block)
- `avatar.png`: the bot's avatar image. Host it at a public link and use that link as the **Avatar URL** in step 6.
- `LICENSE`: the MIT license
- `README.md`: this guide

### Before you start

You need:
- A Google Workspace account that can create Google Cloud projects and Chat apps (ask your admin if unsure).
- Permission to create a service account key. Some organisations block this (see Troubleshooting).

### 1. Create the Apps Script project
1. Go to [script.google.com](https://script.google.com), signed in with your organisation account, and click **New project**. Click the title ("Untitled project") at the top and rename it, for example "Standup Bot".
2. In the **Editor** (the `< >` icon in the left sidebar), open `Code.gs`, delete the sample code, and paste in the contents of this package's `Code.gs`. Press Cmd+S (Ctrl+S on Windows) to save.
3. Click the **Project Settings** gear icon in the left sidebar, tick **Show "appsscript.json" manifest file in editor**, then go back to the Editor, open `appsscript.json` in the file list, and replace its contents with this package's `appsscript.json`. Save.
4. Optional: change the **defaults** in `CONFIG` at the top of `Code.gs`: `DAYS` (for example `"mon,tue,wed,thu,fri"`), `PROMPT`, `REMINDER`, `SUMMARY` (as `"HH:MM"`) and `TIMEZONE`. These apply to every space that hasn't set its own.

### 2. Set up the Google Cloud project
Everything in this step happens in the Google Cloud console at [console.cloud.google.com](https://console.cloud.google.com), signed in with your organisation account. Menu names change from time to time, so if a label differs slightly, use the search bar at the top of the console to find the page by name.

**a. Create or pick the project**
1. Click the **project picker** at the top left of the console (next to the Google Cloud logo; it shows the current project's name, or "Select a project").
2. Click **New project**, name it (for example `standup-bot`), choose your organisation or folder if asked, and click **Create**. To reuse an existing project instead, select it in the picker.
3. Check that the project's name now appears in the picker. Every page below works on the project shown there, so if you see the wrong name, switch before continuing.

**b. Enable the two APIs**
1. Open the **navigation menu** (☰, top left) → **APIs & Services** → **Library**.
2. Search for **Google Chat API**, open it, and click **Enable**.
3. Go back to the Library, search for **Google Sheets API**, open it, and click **Enable**.

(If you prefer links: [Google Chat API](https://console.cloud.google.com/apis/library/chat.googleapis.com) and [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com).)

**c. Configure the OAuth consent screen**
1. Open the navigation menu (☰) → **Google Auth Platform**. (In older consoles this is **APIs & Services** → **OAuth consent screen**.) If you see a **Get started** button, click it and follow the wizard; the settings below are the same either way.
2. **Branding** (left sidebar): set the app name, for example "Standup Bot", and your support email.
3. **Audience** (left sidebar): set the user type to **Internal**. This keeps the app inside your organisation and avoids Google's app verification.
4. **Data Access** (left sidebar; older UI: the **Scopes** step) → **Add or remove scopes**. Scroll to the **Manually add scopes** box at the bottom of the panel and paste these three scopes in full, including `https://www.googleapis.com` (a shortened form such as `.../auth/spreadsheets` is rejected as invalid), then click **Add to table** and **Update**, then **Save**:
   - `https://www.googleapis.com/auth/script.external_request`
   - `https://www.googleapis.com/auth/spreadsheets`
   - `https://www.googleapis.com/auth/script.scriptapp`

   This step is a declaration only. If the box still rejects a scope, skip it: the permission prompt each user sees comes from `appsscript.json`, not from this list.

**d. Link the Apps Script project to this Google Cloud project**
1. In the Cloud console, find the **project number**: open the navigation menu (☰) → **Cloud overview** → **Dashboard** and look in the **Project info** card. It is the number (for example `123456789012`), not the project ID, which contains letters and dashes.
2. Open your Apps Script project at [script.google.com](https://script.google.com) and click the **Project Settings** gear icon in the left sidebar.
3. Scroll to **Google Cloud Platform (GCP) Project** and click **Change project**.
4. Paste the project number and click **Set project**.

### 3. Create the service account and key
Back in the Google Cloud console ([console.cloud.google.com](https://console.cloud.google.com)), check that the project from step 2 is still the one shown in the project picker at the top left. (Menu names can differ slightly; use the console's search bar if a label isn't where described.)

**a. Create the service account**
1. Open the navigation menu (☰) → **IAM & Admin** → **Service Accounts**.
2. Click **Create service account** at the top.
3. Under **Service account details**, set the name to `standup-bot` (the ID fills in by itself) and click **Create and continue**.
4. Skip the optional "Grant this service account access to project" and "Grant users access to this service account" steps (click **Continue**, then **Done**). Chat needs no IAM role here.

**b. Create and download the key**
1. In the Service Accounts list, click the email address of `standup-bot`.
2. Open the **Keys** tab → **Add key** → **Create new key**.
3. Choose **JSON** and click **Create**. A `.json` file downloads. Google keeps no copy.
4. Open the file in a text editor, select everything, and copy it into the Script Property `SA_KEY` (next step). Then delete the downloaded file or store it somewhere private. Anyone who has it can post as your bot and read every team's Sheet.

The service account must be in the same GCP project you linked in step 2. Its email address (`client_email` in the key, ending in `iam.gserviceaccount.com`) is what teams share their Sheets with; the bot shows it in its setup messages. You can also copy it from the Service Accounts list.

**Check sharing before you invite teams.** The service account's address is outside your organisation's domain. If your Workspace blocks sharing files outside the domain, teams won't be able to share their Sheet with it. Try sharing a test Sheet with it first (in Google Sheets: **Share**, paste the address, role **Editor**); if that's blocked, a Workspace admin needs to allow sharing with that address (for example as a trusted domain or an exception).

### 4. Add the Script Properties
1. In the Apps Script editor, click the **Project Settings** gear icon in the left sidebar.
2. Scroll down to **Script Properties** and click **Edit script properties** → **Add script property**.
3. Enter the property below, then click **Save script properties**.

| Property | Value |
|----------|-------|
| `SA_KEY` | The entire contents of the JSON key file from step 3, from the opening `{` to the closing `}` |

Don't list spaces here yourself: the bot adds one `space:spaces/…` entry per space when it's added and linked. `SPACE_NAME` and `SHEET_ID` are only used when upgrading (see below).

### 5. Deploy (use a versioned deployment)
1. In the Apps Script editor, click **Deploy** (top right) → **New deployment**.
2. Click the gear icon next to **Select type** and choose **Add-on**. (If **Add-on** isn't listed, check that `appsscript.json` was replaced in step 1 and saved.)
3. Add a description such as "v1" and click **Deploy**.
4. Copy the **Deployment ID** (a long string starting with `AKfycb…`). It is not the web app URL. You can find it again any time under **Deploy → Manage deployments**.

Do not rely on "Test deployments". A test deployment generally works only for people with edit access to the script, so other users may see "Could not load dialog".

**Chat uses this deployed version, not your latest saved code.** After any later change to `Code.gs`, publish a new version (see "Updating the code" under Managing spaces), otherwise button clicks, `/standup` and the bot's replies keep running the old code. (The 15-minute trigger always runs the latest saved code.)

### 6. Configure the Chat app
1. In the Cloud console, open the navigation menu (☰) → **APIs & Services** → **Enabled APIs & services**, click **Google Chat API**, then open the **Configuration** tab. (Or type "Google Chat API" in the search bar and choose **Manage** → **Configuration**.)
2. **App name:** for example "Standup Buddy".
3. **Avatar URL:** a public HTTPS link straight to a square PNG or JPG image, 256×256 or larger. A file in a public repository works well. If the avatar doesn't show up afterwards, see Troubleshooting.
4. **Description:** under 40 characters, for example "Daily standups for your team in Chat".
5. **Functionality:** tick **Join spaces and group conversations**.
6. **Connection settings:** choose **Apps Script project** and paste the Deployment ID from step 5.
7. **Slash commands:** click **Set up** → **Add a slash command**. Set the name to `standup`, the command ID to `1`, add a short description, and tick **Opens a dialog**. Click **Done**.
8. **Visibility:** choose **Make this Chat app available to specific people and groups in your domain** and add the people or Google Groups who will use it, or make it available to your whole domain. It must cover **everyone in all the spaces that will use it** (the people who add it and everyone who will click the button).
9. Click **Save** at the bottom of the page. It can take a few minutes for the app to appear in Chat.

### 7. Install the trigger
1. In the Apps Script editor, open `Code.gs` and pick `installTriggers` from the function dropdown in the toolbar (next to **Run** and **Debug**).
2. Click **Run**. On the first run a permission dialog appears: click **Review permissions**, choose your account, then **Advanced** → **Go to Standup Bot (unsafe)** → **Allow**. It shows as "unverified" because it is an internal app.
3. Click the **Triggers** clock icon in the left sidebar and check that there is exactly one trigger, for `tick`, running every 15 minutes.

This creates one trigger that runs `tick` every 15 minutes and handles every space at its own days and times. Re-running `installTriggers` replaces it (and removes old `sendPrompt`/`sendReminder`/`sendDigest` triggers), so it is safe to repeat.

### 8. Set up a first space and test
1. Follow the [Quick start for team leads](#quick-start-for-team-leads) in a test space.
2. In the Apps Script editor, pick `listSpaces` from the function dropdown and click **Run**. Open the **Execution log** at the bottom: it should show the space as `[active]` with its Sheet.
3. Run `testPromptNow` the same way: it posts a "Test prompt" into the most recently added space that has a Sheet. Click it and submit once to confirm a row appears in that Sheet's `Standups` tab.

Then share the Quick start with team leads.

### Managing spaces
- **`listSpaces`** lists every registered space with its schedule and Sheet, and flags any Sheet the bot can't open (ask that team to share it with the service account) and any Sheet used by more than one space.
- **`testPromptAll`** posts a "Test prompt" with the button into every active space that has a Sheet (`testPromptNow` posts only to the newest one). It doesn't touch the Sheets or the once-a-day job limits.
- **`syncRoster`** refreshes every team's Roster on demand (it also runs before each prompt).
- **Edit by hand (rarely needed):** each space is a Script Property named `space:spaces/<ID>` whose value looks like `{"sheet":"<Sheet ID>","active":true,"name":"Team A","added":1733300000000,"prompt":"08:30","tz":"Asia/Jakarta"}` (`days`, `prompt`, `reminder`, `summary` and `tz` appear only once the space has set them; `days` looks like `"mon,wed,fri"`). Set `"active":false` to pause a space, or delete the property to forget it. The bot also keeps `ran:spaces/<ID>:<job>` properties recording the last date each job ran; leave those alone.
- **Changing the defaults:** edit `CONFIG` and save (see step 1 for what it holds). Scheduled jobs pick it up at the next tick; the Chat replies use it after you publish a new version.
- **Updating the code:** save your changes, then go to Deploy → Manage deployments, click the pencil, choose Version: **New version** and Deploy. Editing the existing deployment keeps the same Deployment ID, so the Chat API configuration doesn't change.

### How it runs
- **All Sheet reads and writes** (saving answers, the roster, the prompt, reminder and summary) go through the Google Sheets API as the service account. Neither you nor the team members need access to a team's Sheet. If the bot loses access, it posts a warning in that space at prompt time and you get a trigger-failure email.
- **Button clicks and the dialog** run as the person clicking, so each team member approves the app's permissions once.
- **Linking a Sheet** also checks that the person posting the link can open it themselves, so nobody can point a space at a Sheet they don't have access to, such as another team's.
- **The scheduled jobs** run under your account (the person who ran `installTriggers`), but only to call the Chat and Sheets APIs as the service account.
- **Answers are stored exactly as typed**: text starting with `=` is never turned into a formula.
- **Timing:** the trigger runs every 15 minutes. A job still runs if the trigger is up to an hour late, and never runs twice in a day. A job that fails isn't retried that day; the trigger-failure email lists each failing space.
- **Dates** in each `Standups` tab use that space's own time zone.

### Upgrading from the single-space version
1. Paste in the new `Code.gs`. Leave the `SPACE_NAME` and `SHEET_ID` Script Properties in place. Enable the **Google Sheets API** in the GCP project, and share your existing Sheet (Editor) with the service account's address (`client_email` in `SA_KEY`).
2. Save, then publish a new version of the deployment (see "Updating the code" under Managing spaces).
3. Run `listSpaces`. On first run the bot imports your existing space with your existing Sheet (same `Roster`, `Standups` and `Holidays` tabs, no data moves) and sets `LEGACY_IMPORTED`. After that you can delete `SPACE_NAME` and `SHEET_ID`.
4. Run `installTriggers` to replace the old three daily triggers with the single 15-minute one. (Until you do, the old triggers still run `tick`, but only at their old hours, so jobs set for other times are missed.)
5. Share the Quick start with the other teams.

### Troubleshooting

| Symptom | Likely cause and fix |
|---------|----------------------|
| `Roster sync failed ... Chat API 404: <h1>Not Found</h1>` (HTML) | A space name in Script Properties is malformed. The property must be exactly `space:spaces/<ID>`. A proper API error is JSON, so an HTML 404 means the URL path is wrong. |
| `Chat API 403` or a JSON 404 | The app isn't in the space, the service account is in a different GCP project than the one linked in Apps Script, or the Chat API isn't enabled. |
| `Missing Script Property: SA_KEY` | Set `SA_KEY` (step 4). |
| A space gets no prompts | Run `listSpaces`. The space must be `[active]` and have a Sheet the bot can open. A space with no Sheet linked is skipped until someone posts a Sheet link. |
| `Sheets API 403` mentioning `SERVICE_DISABLED` or "has not been used" | Enable the Google Sheets API in the GCP project (step 2). |
| "Create new key" is greyed out | Your organisation enforces the `iam.disableServiceAccountKeyCreation` policy. A Workspace admin must allow it for this project. |
| The app can't be found or added to a space | Visibility isn't set for that person, **Join spaces and group conversations** isn't ticked, or the configuration was saved moments ago. Wait a few minutes. |
| The app's avatar doesn't show | Chat can only use a public link that opens as a bare image, so check the URL in **Configuration → Avatar URL**. Use the **raw** link of a file in a **public** GitHub or GitLab repository, for example `https://raw.githubusercontent.com/<user>/<repo>/<branch>/avatar.png`. The normal `github.com/.../blob/...` link opens a web page, not the image. Test the link: it must open as a bare image in a private browser window, and `curl -sL -o /dev/null -w "%{http_code} %{content_type}\n" "<URL>"` should print `200 image/png` (or `image/jpeg`). Avoid Google Drive links: even with sharing set to anyone-with-the-link, Chat may not show the image. The avatar is part of this configuration, so it needs no redeploy: click **Save**, wait about 10 minutes, then reload Chat fully. |
| Triggers duplicated or missing | Run `installTriggers` once more. It leaves exactly one `tick` trigger. |
| Deployment fails or complains about the manifest | The `addOns.chat` block in `appsscript.json` follows Google's Apps Script Chat add-on documentation. Compare it with Google's current Chat quickstart in case the format has changed. |
| A job didn't run at the new time | It had already run today (each job runs once a day), today isn't one of the space's standup days, or the time is more than an hour in the past. Run `listSpaces` to check the space's schedule. |

### Security

- `SA_KEY` lets anyone post as your bot. Keep it only in Script Properties, never in the code, a Sheet, chat or email.
- If a key leaks, delete it in GCP (Service Accounts → Keys) and create a new one.
- Anyone with edit access to the Apps Script project can read its Script Properties, including `SA_KEY`. Limit who can edit it.
- Whoever holds `SA_KEY` can read every Sheet that teams have shared with the service account. Treat it accordingly.
