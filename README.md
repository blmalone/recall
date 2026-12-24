# Baseline

A private dashboard for mood, focus, recovery and training. Sign in with Google or a passkey. New members join by private invitation. Each person has their own records, settings and connections. Use [Oura](https://api.ouraring.com/v2/docs), [HabitKit](https://habitkit.app/help/data-backup-and-sync/export-and-import-your-data), and [Hevy](https://developers.hevy.com/) with or without an AI brief. AI is off by default.

- **Overview** compares a selected day with your preceding 30 days. Take a daily focus check, rate your focus at work from noon, see recovery and recent training, or tap an exercise for its progress.
- **Mood history** shows the days you logged and how you felt, with optional details, editable entries and a CSV download.
- **Trends** plots one or two metrics on separate labelled scales. Pick a date range, then touch, hover or use the arrow keys to see each reading and how many days contributed. The table always shows daily values.
- **Insights** compares mood with sleep and workout days and shows how morning readings relate to focus at work. Explore training or a specific habit alongside recovery. See averages, group sizes and missing dates.
- **Settings** manages connections, imports, time zone, weight units and data removal.

This is a personal log. A difference between groups can reflect timing, missing entries or other factors. It cannot establish that changing a habit caused a result.

## Today’s brief

Open Overview for a short observation about today and one next step. You can open a focus test, log a rating or go straight to a trend. Starting a test still requires a separate tap. When you save a result, the brief can show it immediately without calling OpenAI again.

**See why** shows the readings, prior averages, group sizes and any other comparisons Baseline could check. Small charts use the data on your device. Tap a reading to open Trends. For same-day comparisons, both lines open together. For a delayed comparison, the chart opens on the outcome. Individual exercises without their own chart stay in the evidence list. The source list shows what the model could consider, and the rows above it show what supports the brief.

**Oura** works without AI. Your browser compares last night with the previous 30 days and can pair sleep with mood or reaction time, workout logs with next-morning HRV, and a regularly logged habit with that night’s sleep. It chooses a habit logged yesterday by the number of days with and without a positive log, before checking the outcome. These browser calculations are independent of the optional brief.

**AI is optional.** Choose **Enable AI** on Overview or **Settings → Daily brief**. The full brief automatically includes mood details and daily readings from a connected, approved Oura ring. There are no separate data switches. Earlier choices stay in effect until that person expands their brief. Members with manual refresh can choose **Refresh full brief** on Overview to include their ring and generate a new brief immediately. For others, **Use full brief** applies to the next generation. Dismissing the suggestion hides it across devices. **Use all data** stays available in Settings.

- **Earlier 90-day summaries** use one request with fixed labels and up to 20 numeric observations plus up to 21 optional Oura observations. This includes Hevy totals, habit counts, mood and work ratings, alertness and cognitive tests. Habit and exercise names and journal details stay private.
- **Oura readings** require specific permission for this use. The [standard Oura agreement, section 4(d)](https://cloud.ouraring.com/legal/api-agreement) requires Oura’s MCP server for language models. Check that your deployment has permission before enabling a connected ring. For each covered member, an administrator can set `health.member_access.oura_brief_allowed` to true on that enrolled account only. This makes the full brief available. It does not turn it on or grant extra refreshes. Other members get morning comparisons in their browser.
- When enabled, Baseline fetches daily readings directly for the selected window. It sends recent measurements and 30-day comparisons for sleep, overnight heart rate, HRV, readiness, temperature, respiration, blood oxygen, activity, stress and recovery where available. The 90-day brief can also compare training with next-morning HRV and sleep with mood and reaction time. Full history can investigate other daily series. Open daytime totals wait until tomorrow. Individual pulse samples, uploaded archives, provider commentary and access tokens are excluded. If recent readings are missing, the previous brief stays in place. Changing the connection clears the Oura brief and resets permission.
- **Full history** uses two requests. First, [GPT‑6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) sees an index of measurements, names, counts, recent readings and averages. It can request up to eight distinct comparisons and three example dates. A given question gets one time window. Baseline checks those comparisons against your own records over 30, 90, 365 or all available days. A factor and outcome can be up to seven calendar days apart. The second request gets selected evidence, recent results, selected daily details such as exercises and sets, and any saved height and weight. Each request uses high reasoning. The model cannot run SQL or call providers.
- **Mood details** include notes, patterns, symptoms, impact, medication markers and screening answers. Every full brief includes them. The brief can use the latest details from the last week and entries on selected dates. Otherwise only the mood rating contributes. Turning off AI or narrowing access clears the cached report and cancels pending work. An already submitted request cannot be recalled.
- **Mornings like this** checks up to a year of prior mornings. If Oura is separate from the AI brief, the browser runs the same comparison using loaded readings, even with AI off. With full-history AI enabled and Oura separate, the initial sync includes the preceding year plus 30 days for the earliest reference period. Each date is compared with its own previous 30 days, with at least 14 readings per measure. A match means HRV and resting heart rate are in opposite outer thirds in the same direction as today. Otherwise Baseline checks the most unusual single reading among HRV, resting heart rate, sleep duration, deep sleep and readiness, only if it falls in the outer tenth. Ties do not count as higher or lower. At least 14 prior mornings must be comparable. Slide across the past 30 mornings to inspect matches and gaps.
- **Performance** uses the first outcome with enough paired dates, in order of reaction time, work focus, symbol matching, digit span and mood. Cognitive tests must match both the input method and the half of the local day. Until you test today, Baseline uses your last recorded method and the more common half of the day. Today’s score is always separate from both historical groups.
- **Evidence** excludes missing pairs and comparisons with fewer than seven days per group or differences that can reverse when one day is removed. For a directional takeaway, each chronological half also needs three dates per group and the same direction of difference. Otherwise you can still see the averages with their limitations. These are descriptive checks. They do not establish cause, predict an individual result or diagnose a condition. A missing log does not establish inactivity.
- **Usage** begins with one automatic brief on the first visit with recent data each local day. The owner and individually approved members can refresh their own brief at any time, even with unchanged data. Each refresh uses API credit. An administrator grants or revokes this by setting `health.member_access.brief_refresh_allowed` on the enrolled member’s row. This setting is independent of ring access. Other members and local development get one automatic brief per day and one retry if it fails or times out. The server reuses a completed brief until the next day or an explicit refresh. Clearing the brief or changing settings does not reset the daily limit. On-device comparisons can still update throughout the day. Tabs share an encrypted result. Reopening Overview and syncing sources never trigger another paid request that day. Only the server uses the host’s OpenAI API key. Each request allows up to 2,048 output tokens including reasoning. Summary input is capped at 3,600 characters or 8,000 with Oura. The planner accepts 14,000 characters. The full-history writer accepts 14,000. If needed, example records are trimmed before observations. These limits exclude instructions and schemas. Large catalogs prioritize core and recent measures. Response storage is disabled with `store: false`. [OpenAI’s data policy](https://developers.openai.com/api/docs/guides/your-data) allows up to 30 days of retention for abuse monitoring by default.

## Arrange Overview

Choose **Arrange** beside the Overview title. Drag a handle or tap the arrows, then **Save**. Your order follows your account across devices. **Reset order** restores the starting layout. Today’s brief appears first when available. Daily focus follows for the owner and Mood follows for invited members. Both are available to everyone. Sections without data keep their place for when they return.

## Daily mood

Tap one of five faces on Overview to save an overall mood for the day. You can change it, undo it or tap a recent day to go back. Open **History** for a four-week calendar. Pick any date to view or edit it, or switch to 90 days, a year or all your data for a chart. Logging is optional. Blank days are gaps, and a day has at most one rating. There are no streaks or reminders.

**Insights → Mood patterns** uses the date you rated, including backdated entries. Monday’s rating is paired with sleep ending Monday morning or workouts logged on Monday. Sleep is rounded to minutes and split at the median of the paired nights in your range. Nights exactly at the cutoff go in the longer group. For workouts, a missing log only counts when there is tracking coverage. A rating may come before the workout.

Only completed days with both readings count. Each group needs five days before averages and their difference appear. This is a display minimum. A difference cannot show that sleep or exercise caused a change in mood.

- **Window, wave or note** adds optional context. A window means a period of relief and a wave means a flare of symptoms. Both can happen in the same day. These are [personal descriptions](https://www.nice.org.uk/guidance/ng215/evidence/d-withdrawal-symptoms-pdf-11018568641#page=77). They are never inferred from mood. Percentages use only days explicitly marked. A note, symptoms, how much they interfered and a medication change marker can be saved independently.
- The five faces are a personal scale. A separate, optional **[PHQ-2](https://pubmed.ncbi.nlm.nih.gov/14583691/)** asks about two symptoms over the past two weeks. It is a screening questionnaire scored from 0 to 6. A score of 3 or more is a reason to follow up with a clinician. A lower score does not rule out concerns. The next questionnaire becomes available 14 days after the last one. Existing answers can be corrected.
- The journal cannot distinguish withdrawal from returning depression or tell you when to change medication. Discuss symptoms and any changes with a prescriber. See [NICE guidance](https://www.nice.org.uk/guidance/ng222/chapter/Recommendations#stopping-antidepressant-medication). Nobody monitors the journal for emergencies.
- **Journal data** exports a local CSV. Notes are excluded unless you choose to include them. Protect downloaded files like other health records. Removing an entry or clearing the journal does not remove copies already exported.

## Daily focus

Open **Daily focus** on Overview or bookmark `/#focus`. Pick any test. Each one saves as soon as you finish. You can close the dashboard, pick up on another device or leave the other tests for another day. No provider connection is required.

| Test | Time | What to do |
| --- | --- | --- |
| Symbol matching | 90 seconds | Find the symbol in the key and tap or type its number. The key changes with each run. Correct answers and errors count separately. Answer at least five times. |
| Working memory | About 90 seconds | Recall eight sequences in reverse. If you see `7 2 9 4`, enter `4 9 2 7`. Use the keypad or number keys, Backspace to correct and Enter to submit. Digits appear once per second. Answer time does not affect the score. |
| Reaction time | 3 minutes | Tap the box or press space when the circle fills. A cue appears after a random 1.5 to 4 seconds. Aim to stay ready throughout the test. |

Rate your alertness from 1 (foggy) to 5 (sharp) before starting. If you choose another test in the same open check within ten minutes, your last selection is prefilled and you can change it. Each test keeps its own rating, completion time and input method. The daily **Felt alertness** trend uses the earliest saved test’s rating. For consistency, try each test on the same device around the same time each day.

**Reaction time** is the median of valid responses. Taps before the cue or within 100 ms count as early. Slow or missed is the share of cues with a response of at least 500 ms or no response within two seconds. Early taps are excluded. The test needs at least 20 timed responses, with neither misses nor early taps outnumbering them.

Memory starts at four digits. Each exact answer adds one digit. Two consecutive misses shorten the next sequence by one. Sequences range from two to nine digits. Passing counts as a miss. Switching apps during recall pauses the current round. Resume with fresh digits at the same difficulty. Switching apps during the reaction or matching test restarts that step.

**Digit span** is the longest sequence you reversed exactly, or zero if none were correct. **Recall accuracy** is the percentage of whole sequences you got right. Read them together because the difficulty changes. An older check with no memory results leaves a gap in the chart and is excluded from memory averages. Both measures are available in Trends and Focus & recovery. Focus at work uses span for its memory comparison.

**Continue** on Overview shows which tests you have finished today. You can stop between tests. Closing mid-test discards just that unfinished attempt. Only the summary of each completed test is saved. Individual taps, prompts and digit answers stay on your device. A missing result leaves a gap. After the dashboard day ends, the next day starts empty.

Open the saved results for comparisons with the preceding 30 days using the same test and input method. Choose any result to chart it. **Redo** replaces only the selected test for today, and only when the replacement saves successfully. Cancelling and failed saves leave the original intact. Two devices can finish different tests independently. An older tab cannot replace a newer result for the same test.

Open **How to read this** to review each test’s context or remove an individual result. You can also remove all tests for that date together. The work rating stays in place. **Settings → Clear focus history** removes all tests and work ratings.

In **Insights → Focus & recovery**, the selected dates are the nights before each test. For a Monday night, the result and Oura readings are both from Tuesday. The comparison uses that test’s latest input method in the range (touch, mouse or keyboard), omitting missing pairs. When comparing with alertness, it uses the rating for the selected test. It compares results on days at or above the paired median with days below. Differences appear once there are five readings per group. This display threshold does not establish statistical significance. Use **Measure → Focus · following day** in the training comparison for previous-day workouts.

These informal exercises draw on research on [reaction time](https://pubmed.ncbi.nlm.nih.gov/27325169/), [mobile symbol matching](https://pubmed.ncbi.nlm.nih.gov/38097924/) and [adaptive digit span](https://pmc.ncbi.nlm.nih.gov/articles/PMC2978794/). Baseline uses its own short visual version of digit recall. The checks have no clinical validation. Device timing, interruptions, time of day and practice can change the results. Use them for personal trends only.

### Focus at work

From noon until the end of the day in your dashboard time zone, rate how sharp you felt during your most demanding work on **Overview**. Tap a number from 1 (foggy) to 5 (sharp). You can skip the question or use it without doing a morning check. Tap the saved score to chart it. Choose **Edit** to correct or remove today's rating, or **Details** on a past day to remove a rating. Nothing about the work itself is collected.

**Insights → Focus at work** compares each afternoon rating against that day's sleep, HRV, readiness and morning check, plus the previous day's workout log. A date selected in Insights represents the preceding activity day. Each test must finish before local noon and before the rating to count in this comparison. For example, finishing matching in the morning and reaction time in the afternoon keeps matching eligible. An afternoon redo of matching replaces the morning matching result. The work rating and other tests stay intact. Each test uses its own latest morning input method in the range. Missing measurements are excluded.

- Group differences use at least five ratings per side. One side includes readings at or above the paired median, or at or below it for reaction time and the slow or missed rate. Workout comparisons use days with and without a log where tracking coverage is available.
- To check whether a signal helps estimate the rating, the browser works forward through the selected dates. For each date it uses up to 30 **earlier** paired observations to calculate the split and the average rating in the matching group. Each group needs at least five earlier observations. That day's rating is used only to check the estimate.
- Signals need ten or more later estimates. The comparison uses at least ten shared test dates and scores all eligible signals on those same dates. It compares the average absolute error in rating points with using the average of up to 30 previous ratings. Smaller errors mean closer estimates. A signal is highlighted only if it improves on the usual rating and leads at the displayed precision.

These are exploratory comparisons of a self-rating. Practice, workload, changes in routine and chance can affect the results. The app makes no clinical or causal claims.

## Connect your data

Sign in first. On a new dashboard, select any source. You can add the others later in Settings. Use Refresh to check connected sources on demand. A linked HabitKit folder can also update when you open the dashboard.

### Oura Ring

1. Create a personal application in the [Oura Developer Portal](https://developer.ouraring.com/applications). Use your dashboard URL for Website. Review and customize the public pages at `/privacy` and `/terms` before using those URLs for registration. Set the exact redirect shown in Settings, for example `https://example.org/api/oura/callback`. Select **Daily** and **Stress**. For the expanded view enable **Heartrate**, **Workout**, **Session**, **SpO2** and **Heart Health** too. Leave email, personal profile, device information and tags off. Review the [Oura agreement](https://cloud.ouraring.com/legal/api-agreement) before accepting it.
2. In Settings, choose **Oura Ring → Connect**. Enter the client ID and secret in the private form. Leave the extra measurements checked only when the five additional permissions are enabled. Never include credentials in a URL, public issue or commit.
3. Continue to Oura and grant **Daily** and any optional read permissions you want. Reconnect can use your existing encrypted app details. After authorization the dashboard retrieves historical summaries and the longest main sleep on each Oura day. Baseline never requests email, profile, ring configuration or personal tags.
4. Open Oura on your phone to sync the ring before refreshing the dashboard. Initial sync normally loads the preceding 90 days and today. Full-history briefs with on-device ring comparisons request 395 prior days. Choosing an earlier date retrieves readings back to that date. **All** or **Load full history** requests all available dates. A visible dashboard checks for new notifications every 15 seconds and reloads the last week after an Oura update or about every three minutes. The ring must sync to Oura first. Heart rate history loads in small batches, newest days first. The small heart rate chart on Overview shows the time of the latest Oura sample today. Move a finger, pointer or arrow keys along it to inspect readings. Gaps over 15 minutes break the line. Your last sync time is recorded separately. The active page holds the readings for charts and comparisons. By default, only the encrypted connection is saved. An optional AI brief may retain individual cited readings, group averages, counts and comparisons until it is cleared or replaced. The brief does not store the underlying time series. Removing the source disconnects it. Access can also be revoked at Oura.

The server uses [Oura API v2](https://api.ouraring.com/v2/docs) with the [authorization code flow](https://cloud.ouraring.com/docs/authentication), a random state and PKCE. Refresh tokens are rotated under a database lock. The API client can read daily sleep, readiness, activity, stress, resilience, blood oxygen, cardiovascular age, VO₂ max, sleep periods, workouts, sessions and heart rate. Extra collections require the matching permissions. Settings shows the dates available for each measurement. If an optional collection fails, the dashboard names the gap and keeps the other measurements usable. Oura supplies the date and scores. Sleep duration excludes naps. HRV is average overnight heart rate variability. Resting heart rate uses the lowest overnight reading, which can differ from the app’s five-minute minimum. Stress and restored time measure the high stress and high recovery zones. Active time includes medium and high activity. Some measurements depend on hardware, membership or wear time.

Heart-rate samples are read separately and reduced to daily minimum, maximum and mean, plus awake and workout means. Measurements are grouped by the selected time zone, so a sample can appear on a different date after travel. These are sample averages. They do not represent a continuous recording. Bedtime is shown in local time with the day changing at noon when calculating the average, so 23:50 and 00:10 average to midnight.

Individual Oura workout and meditation counts remain available separately. For these Oura-only comparisons, a date without a log must follow the first event in that collection, precede today, have steps and have fewer than 12 hours of recorded non-wear. The combined **Workout days** measure is explained below.

**Overview → Oura activities** shows recent activities through the selected day. Tap an activity for effort, energy and recording method when available. Select a type to see its history. Dates and local times follow Oura. Only the open view receives individual workout details. Custom labels, routes and notes are excluded. If activities are missing, check the **Workout** permission in Settings and sync your ring.

In **Trends**, choose a sport under **Oura activities** or tap **View trend** on a workout. Choose sessions, time or distance when available. Distances use miles with pounds and kilometres with kilograms. Missing measurements are flagged and omitted from totals. A run with no distance recorded cannot turn into a zero-mile week.

In **Insights**, choose that activity and an outcome such as HRV. Two runs on a day count as two sessions in Trends and one running day in Insights. Comparison days need coverage after the first log for that type, including complete activity details. A day without a run can still include a ride or a lift.

For Strava workouts, enable imports on each phone in **Oura → Settings → App integrations → Strava**. [Oura imports only the current day](https://support.ouraring.com/hc/en-us/articles/10766662499219-Strava-Integration). Baseline shows workouts already in Oura by activity type. The original app may be unknown.

### Optional Oura file import

Under **Settings → Oura Ring → Import Oura export**, choose the ZIP of CSV files from the [Oura Membership Hub](https://support.ouraring.com/hc/en-us/articles/4409086524819-Oura-Membership), or one CSV with its original filename. Check the dates and metric count, then choose **Save history**. This works with or without an API connection. A browser worker opens recognized files on your device. The server accepts only dates and numeric daily summaries. No tags, notes, raw sample lists, credentials or original files are uploaded.

- Supported collections include `dailyactivity`, `dailysleep`, `sleepmodel`, `dailyreadiness`, `dailystress`, `dailyresilience`, `dailyspo2`, `dailycardiovascularage`, `vo2max`, `workout`, `session` and `heartrate`. The parser accepts semicolon or comma delimiters. Each ZIP can include one file per collection.
- Each import updates the dates and fields provided. Repeating it cannot add a second workout or sleep for the same day. New live readings take precedence over matching file values in the active view. The personal archive remains a separate copy. **Manage Oura export → Remove saved export** deletes it and keeps your connection. Removing Oura deletes both.
- The limits are 256 MiB for the ZIP and total recognized contents, 128 MiB per recognized file and 3.9 MB for the saved daily summary. If needed, use individual CSV files or a smaller date range.

Storage of API readings is off by default. See [section 4(a)(xx) of the Oura API agreement](https://cloud.ouraring.com/legal/api-agreement). Only installations with prior written approval from Oura should enable the server option below. In that mode a successful request also saves daily summaries without the individual samples. Removing Oura deletes saved API history.

### HabitKit on iPhone

You can choose the latest [daily backup](https://habitkit.app/help/data-backup-and-sync/automatic-backups-and-recovery) in **iCloud Drive → HabitKit**. For changes since that backup, choose **Settings → Backup & Restore → Export a copy** in HabitKit and save the JSON in Files. On the dashboard, select **HabitKit → Choose JSON file**, check the preview and import. Repeat with a newer export whenever you want. The importer reads the file locally and only sends habit identifiers and names, dates, daily amounts, targets and tracking flags. Reminders, notes, descriptions and the original file stay on your device.

On a Mac with iCloud Drive, desktop Chrome also supports **Link backup folder**. Choose just the HabitKit folder in iCloud Drive. This reads the latest daily backup matching `habitkit_backup_*_<timestamp>.json`. After linking, **Refresh** checks the folder again. Optionally select **Sync on open and every minute while visible on this device**. The automatic check runs on load and roughly every minute while the page is visible and Chrome still grants read access. Settings shows the creation time of the backup separately from the last check. Unchanged files are skipped on automatic checks. If access expires, click Refresh to give permission again. Opening HabitKit on the phone and allowing iCloud to finish syncing may be necessary. Backups can lag same-day changes. For a same-day update, choose **Settings → Backup & Restore → Back up now** in HabitKit, wait for iCloud to sync, then click Refresh. You can also upload an export manually.

The browser stores a read-only folder handle in IndexedDB on that device. No iCloud password, server access to your folder or background job is involved. Unlink in Settings on that device or clear site storage. Other browsers can use file upload.

Each import replaces a snapshot. It never appends another copy. If a file removes habits, drops entries or lowers totals, a manual confirmation is required. Folder updates skip files with no new habits, entries or increases. They refuse to reduce history. You can still link a folder containing an older backup and keep your current data. To correct, rename or remove records, upload the new export manually. Daily totals use HabitKit’s recorded time-zone offset. The importer supports the formatVersion 2 backup with habits, completions and intervals. A raw file can be up to 64 MB, with a 4 MB limit on the normalized upload.

### Hevy

Generate a [personal API key](https://developers.hevy.com/api-key) in Hevy Pro. Connect in Settings. Hevy personal keys can modify data. Baseline uses only GET requests. It follows every page of `/v1/workouts` and checks `/v1/workouts/events` about once a minute while open. A notification can also request a specific saved workout by ID. Refresh replaces the snapshot after all pages succeed, so past edits or deletions are reflected. Workout descriptions, private notes and images are ignored. Open a session in Overview to see exercises, individual set types, weights and reps.

Alternatively, use **Hevy → Import CSV instead** in Settings with an [English Hevy export](https://help.hevyapp.com/hc/en-us/articles/43708290987415-Exporting-Your-Data-from-Hevy). The browser reads the file locally. Check your time zone first, preview the result and confirm to replace your uploaded workout history. This manual option does not need an API key. A file cannot overwrite a connected account.

Workouts use the local start date in your chosen zone. Volume sums positive recorded weight × reps, including warm-ups. Body weight and assistance estimates are excluded. Values are stored in kilograms and can be displayed in pounds.

**Exercise progress** uses working sets with at least one rep. Exercises match by name ignoring case and extra spaces, so equipment variations stay distinct. The top set is the heaviest set, with more reps breaking ties. Unweighted movements use the most reps in a set. Assisted movements use the least recorded assistance. A single session can have a different top set and total rep record.

The chart shows the top set for each training date, spaced by training day. The table and the latest and previous session comparison keep separate workouts on the same date. Personal bests use all available sessions through the day selected on Overview. Frequency counts sessions in the 28 calendar days ending on that day. Use **Hevy history** to open older workouts and the volume chart.

### Automatic updates

With a webhook owner configured, open Settings and select **Enable Oura notifications**. Baseline verifies the callback and requests changes to enabled collections. An open dashboard renews subscriptions near expiry. Notifications only record the delivery time. No Oura readings are included in the saved notification.

For Hevy, choose **Workout notifications**, then copy the URL and authorization header into the webhook form in [Hevy Developers](https://developers.hevy.com/api-key). A webhook is a message from Hevy when a workout is saved. Baseline verifies the header, acknowledges the message and reads the workout directly from Hevy, even while the dashboard is closed. If you replace a key, update that header too. Clear the webhook in Hevy when disconnecting.

The automatic checks pause in hidden tabs, when offline or while a form is open. They resume when the dashboard is active. A manual Refresh still checks each connected source. Delivery depends on each provider and phone sync. This is not a live sensor stream.

## Reading the charts

Training charts start with weekly totals for ranges over seven days. Other charts start with weekly averages for ranges over 90 days. Beyond 548 days both start monthly. Use the interval menu to change the grouping or return to daily values.

Each series is calculated independently. For example, overlaying running distance and HRV shows the total distance and the average HRV for each period. Hevy workouts, sets, reps, volume and duration also add up. **Workout days** shows the percentage of observed dates with a log. Weeks start on Monday. Striped bars show a week or month cut short by the selected dates.

## How comparisons work

- The personal average covers the 30 calendar days **before** the selected date. A real zero counts. A missing reading does not. There is no filling in gaps or carrying a prior measurement forward.
- For training and habit comparisons, the Insights filter selects **activity dates** through yesterday. Sleep and overnight outcomes use the following Oura day. Daytime outcomes such as stress and steps use the same day. A workout on Monday is paired with sleep ending Tuesday morning.
- **Workout days** combines Hevy sessions, Oura workouts and positive entries for a HabitKit habit named exactly “Workout” or “Exercise” after trimming and ignoring case. Inverse habits, skips, unrelated check-ins and entries outside the habit’s tracking dates are excluded. One or more logs on a date count once, regardless of overlap or number of sessions.
- **No workout logged** requires a completed date with an explicit zero for that habit or Oura workout coverage, steps and less than 12 hours off finger. An unobserved date stays unknown. A missing log cannot confirm a rest day. The separate **Hevy workouts** filter compares logging in Hevy alone from the first session through the last fully synced date.
- **Lower vs upper body** groups recognized Hevy exercises across all workouts on each date. Squats and leg curls are lower-body examples. Bench presses and pull-ups are upper-body examples. Mixed or unrecognized days are omitted. This is a name-based estimate and custom exercise names may be missed.
- The two highlights use fixed comparisons within the selected dates. Sleep prioritizes workout days against days without a log. HRV prioritizes lower against upper body. If a comparison lacks three paired days per group the other grouping is tried, then the highlight is omitted. Highlights are never ranked by how large the differences look.
- A positive habit entry is compared with zero or a day within the tracking period when only other habits were logged. Dates without any HabitKit tracking and marked skips are excluded. For quantity goals, switch between any amount and reaching the daily target in effect that day. A recorded event for a quit habit can mean a lapse.
- Days missing an outcome are excluded from both groups. Differences use unrounded means and are shown only when both groups have observations. Fewer than five observations on either side triggers a caution. With at least three days in each group, Baseline also flags a difference that can disappear or reverse when just one paired date is left out. From five observations, each group shows its middle 50% of readings (25th to 75th percentile). This describes day-to-day variation. It cannot establish confidence in the difference or causation. Temperature uses degrees Celsius. A change in efficiency uses percentage points.

## Local development

Use Node.js 24, npm and Postgres 18. The existing project name, cookie name, database role and migration history are retained for deployments upgrading from Recall.

```sh
npm ci
cp .env.example .env.local
createdb recall
psql recall -v ON_ERROR_STOP=1 -f migrations/001_recall.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/002_tutor.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/003_health.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/004_profile.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/005_updates.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/006_focus.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/007_work_focus.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/008_memory.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/009_independent_focus.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/010_private_journal.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/011_owner_passkey.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/012_strava.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/013_oura_activities.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/014_overview_order.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/015_daily_briefs.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/016_brief_scope.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/017_brief_oura.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/018_brief_retry.sql
psql recall -v ON_ERROR_STOP=1 -f migrations/019_brief_refresh.sql
psql recall -c '\password recall_app'
openssl rand -hex 32
```

In `.env.local`, set the restricted role’s database URL and the generated `HEALTH_ENCRYPTION_KEY`. Only run local mode on a loopback address with a disposable local database. Start with `npm run dev` and open [127.0.0.1:3127](http://127.0.0.1:3127). Development mode with `RECALL_LOCAL=true` bypasses Google for the local test owner. Production builds reject that bypass.

Postgres roles are cluster-wide. If you already created the restricted role in another database, skip the role creation statement when applying the first migration there. Apply only the migrations your installation is missing. Existing Recall deployments need 003 through 019. Apply 015 through 019 before deploying the daily brief, even if you leave AI off. Migration 019 adds per-member manual refresh access, off by default. Migration 018 adds member ring eligibility, one-time upgrade dismissal and retry tracking without storing extra health data. Apply 012 and 013 in order. Migration 013 retires direct Strava imports. If any still exist, it stops without deleting them. Review and remove those imports in the previous version before upgrading. Migration 011 adds optional passkey sign-in for the Google owner. Migration 010 adds separate encrypted journals and passkey accounts without changing any existing focus rows. For an upgrade from 008, stop new check submissions while switching versions, apply 009 with a database administrator able to see every row, then reopen the updated app. The migration separates the old combined results in one transaction. Each test keeps the original shared time, alertness and input because separate values were never collected. No memory result is added to days without one. The dashboard does not use the old learning tables.

### Verification

```sh
npm run lint
npm run check
npm test
npm run build
```

The browser suite requires a disposable, migrated local database called `recall_test`. It clears the test owner’s health data. Stop the development server before running it.

```sh
npx playwright install chromium
TEST_DATABASE_URL=postgresql://recall_app:REPLACE_ME@127.0.0.1:5432/recall_test npm run test:e2e
```

GitHub Actions runs all checks for pushes to main and pull requests. Tests use synthetic data and provider responses. Never attach personal backups or logs containing credentials to a report.

## Self-hosting

1. Create a Postgres database, for example a Supabase project. Apply migrations as an administrator, then set a strong login password for `recall_app`. Use only this restricted role in the runtime. The health schema must remain outside Supabase's exposed schemas.
2. Create a Google OAuth web application with `https://your-domain/auth/callback` as redirect URI. Only identity and email are requested. Set `ALLOWED_EMAIL` to the verified Google account. Pin `GOOGLE_SUB` to the account's stable Google identifier for third-party email domains or an additional identity restriction.
3. Import your repository into Vercel as a Next.js project, select Node 24 and connect your HTTPS domain. Set the following private server variables before deploying. Keep health credentials out of previews. Do not use a `NEXT_PUBLIC_` prefix.
4. Sign in, set your time zone and connect each source in Settings. Default preferences are America/New_York and kilograms. Invited accounts start with their device time zone when available.

| Variable | Value |
| --- | --- |
| APP_URL | Exact HTTPS origin with no trailing slash |
| ALTERNATE_APP_URL | Optional second HTTPS origin, also registered in Google |
| RECALL_LOCAL | false |
| DATABASE_URL | Postgres URL for recall_app, using the appropriate pooler user suffix if required |
| DATABASE_CA | Database certificate authority PEM, with literal `\n` for line breaks. Use certificate verification for remote databases |
| ALLOWED_EMAIL | Verified Google account for the site owner |
| MEMBER_EMAILS | Optional comma-separated list of addresses eligible for a private invitation |
| MEMBER_ORIGIN | Optional exact production HTTPS origin for passkeys, matching APP_URL (default) or ALTERNATE_APP_URL |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | Google OAuth credentials |
| GOOGLE_SUB | Optional Google subject restriction |
| HEALTH_WEBHOOK_OWNER | Optional stable Google subject ID for signed provider notifications. Defaults to GOOGLE_SUB. Requires a trusted HTTPS origin. |
| SESSION_SECRET | Random signing secret of at least 32 bytes |
| OURA_API_STORAGE_APPROVED | Leave false unless Oura has given prior written permission for API storage. Independent of personal file imports. |
| OPENAI_API_KEY | Optional server key with Responses API write access to GPT‑6.3 Astra. Leave blank to disable AI. |
| HEALTH_ENCRYPTION_KEY | Independent 32-byte key as 64 hex characters from `openssl rand -hex 32` |

Keep the encryption key stable and backed up securely. Losing it makes journals, saved passkeys and provider credentials unreadable. The public source code contains no production data or login credentials.

### Owner passkey

On the passkey domain, open **Settings → Account → Add a passkey**. Confirm your Google account if prompted, then select **Create passkey**. Either sign-in method opens the same dashboard. Google remains available for recovery.

One credential can be active at a time. To use it on multiple devices, save it with a password manager that syncs passkeys. Adding or removing it requires a Google sign-in within the last 10 minutes. Removal invalidates sessions opened with that passkey on their next request. Delete the saved copy from your password manager separately.

Passkeys require HTTPS, a stable encryption key and a single origin (`MEMBER_ORIGIN` or `APP_URL`). Use Google on other configured domains. Set `GOOGLE_SUB` to pin the account to its Google ID.

### Private invitations

Leave `MEMBER_EMAILS` empty to run for one person. To add someone, set the private variables above in production and redeploy. Each lowercased address identifies one stable account. The public sign-in page does not list addresses. Adding an address alone grants no access to records.

1. As the Google owner, sign in and open `/#invite` on the production domain. Enter an approved address, create a setup link and copy it. Share it privately with the intended recipient. There is no invitation panel in Settings, and the dashboard never receives the list of addresses. It is a secret, works once and expires after 24 hours. Replacing or cancelling a pending invitation invalidates its link. The server stores a digest of the link secret. There is no built-in email delivery service.
2. On their own device the recipient opens the link, enters the invited email and creates a passkey. They can return with **Continue with a passkey**. The browser verifies them with their device lock or biometrics. Use a passkey manager with recovery or sync. One passkey is registered per account. The owner cannot replace it in the app.
3. Each person can authorize Oura, connect Hevy or import files in Settings. If the owner configured Oura before issuing the invitation, the member can use that application registration to grant their own access. Tokens and measurements are never copied. With multiple accounts, notification routing checks the provider account or an account-specific credential. Foreground refresh works independently.

Members with a Gmail invitation can also choose **Continue with Google** on the passkey domain. The first time, select the exact invited Gmail address and confirm with the existing passkey within five minutes. Google must verify the email. Baseline binds the stable Google account ID to that member’s encrypted credential. No new dashboard is created. Members can confirm **Settings → Unlink Google** with their passkey to revoke those Google sessions. Passkey access remains available. Other invited addresses use passkeys only.

To suspend a member, remove the address from the production configuration and redeploy. This leaves their stored records intact. Removing an address does not revoke provider-side authorizations. Verify identity independently before recovering a lost passkey. Recovery requires an administrator to invalidate just that account’s access record and issue a new invitation. Never reuse an address for another person.

## Architecture and privacy

Next.js serves a static interface and authenticated route handlers. A signed, HTTP-only secure session identifies the owner. State-changing dashboard requests require a matching origin. Server responses containing health data are marked private and uncacheable. Charts use local SVG with keyboard, touch and pointer interaction. Only the optional daily brief calls OpenAI. Charts and the rest of the dashboard work without it.

Postgres enforces per-account access for sources, workout details, focus, journal entries, daily briefs, sign-in records and preferences. Journal content is encrypted on the server and bound to the account and date. Dates and edit timestamps remain visible. The host controls the keys and can technically read the contents. The restricted role sets the owner only within each transaction. Habit and workout summaries are small per-user JSON snapshots with revision checks. Oura readings are fetched into the active view and the Oura connection stores encrypted credentials. The authenticated dashboard receives a compact top set and rep total per exercise and session. Opening an individual workout loads the full set list separately. Stored measurements in Postgres are readable to database administrators. Provider credentials and tokens are additionally encrypted using AES-256-GCM and bound to their owner and purpose. Removing a source deletes its stored credentials, snapshot and related workout details from the active database. Provider-side grants can be revoked at the provider. Database backup retention is controlled by your host.

Licensed under [MIT](LICENSE).
