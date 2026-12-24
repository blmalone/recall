import Link from "next/link";

export const metadata = { title: "Privacy · Baseline" };

export default function Privacy() {
  return (
    <main className="policy">
      <Link href="/">← Baseline</Link>
      <h1>Privacy policy</h1>
      <small>December 24, 2026</small>
      <p>
        Baseline is a private, invitation-only dashboard. Each account has
        separate records and connections. The person who invited you can’t
        browse your dashboard through their account. Only the site owner can
        issue setup links, and only for approved addresses without a passkey.
        These public pages contain no dashboard data.
      </p>

      <h2>What the dashboard uses</h2>
      <p>
        Google verifies the owner’s email and account ID. The owner can add or
        remove a passkey in Settings. Invitees create a passkey with a private,
        single-use link valid for 24 hours. Keep it secret. If you joined with
        Gmail, you can link that Google account by confirming your passkey.
        Unlink it in Settings to end Google sessions.
      </p>
      <p>
        We encrypt passkey IDs, public keys, counters and linked Google account
        IDs. Your device keeps your biometric data and passcode. A signed cookie
        keeps you signed in for up to 14 days. Temporary cookies protect sign-in
        and connections. Invited accounts start in the device’s time zone. You
        can change it in Settings.
      </p>
      <p>
        Height and weight are optional. The full-history AI brief includes them
        if saved. Clear a value and save to remove it.
      </p>
      <p>
        With permission, Baseline reads daily sleep, overnight measurements,
        readiness, activity, stress, heart rate, heart health, blood oxygen,
        workouts and sessions from Oura. The activity list uses type, start
        time, duration, effort, recording method, distance and energy when
        available. Custom labels are excluded. The server passes selected
        readings to the open dashboard for charts and comparisons with your
        habits and workouts. Baseline saves the encrypted connection. By
        default, API readings stay in the open view. A site owner with written
        approval from Oura can configure storage of daily summaries. Settings
        explains which mode is active. Individual heart rate samples aren’t
        stored. The optional AI brief is described below.
      </p>
      <p>
        You can also import a personal Oura export. The browser reads the ZIP or
        CSV locally. Saving the preview sends dates and daily measurements to
        the private database. The original file, personal details, notes, tags
        and individual samples stay on the device. Remove the saved export in
        Settings to clear that copy and keep the Oura connection.
      </p>
      <p>
        The same registered Oura application can serve multiple accounts. Each
        person grants access separately. The server stores the Oura account
        identifier with the encrypted connection to match notifications to your
        ring. It does not request your Oura email or profile details. For live
        updates, Oura and Hevy can notify this dashboard about changes. A
        verified notification updates the time of the last change. Baseline
        discards the notification body and retrieves data through the connected
        account. An open dashboard also checks for changes while visible.
      </p>
      <p>
        HabitKit files are read on the device. Only habit names, identifiers,
        dates, tracking flags, units, goals and amounts are imported. Notes and
        reminders stay on the device. A linked backup folder is optional. The
        browser saves a read-only reference for that device. If enabled, checks
        run when the dashboard opens and while it remains visible.
      </p>
      <p>
        Hevy supplies workout titles and identifiers, session times, exercises,
        sets, weights, repetitions, distances and durations. Private workout
        notes, photos and descriptions are omitted. If you use a workout CSV,
        filtering takes place in your browser before upload.
      </p>
      <h2>Focus</h2>
      <p>
        Daily focus is optional. Each test runs in your browser and saves
        separately when you finish. Baseline records the test, date, completion
        time, alertness rating and input method. Reaction time saves the median
        response time and tap counts. Matching saves correct matches and errors.
        Working memory saves your longest correct digit span and the number of
        sequences you reversed correctly. Individual tap times, symbols, digits
        and answers stay on your device.
      </p>
      <p>
        A completed redo replaces only that test for today. Open How to read
        this in Daily focus to remove an individual result or all tests for a
        day.
      </p>
      <p>
        From noon you can separately rate your focus at work. Baseline saves the
        date, time and rating. No work description is collected. Use Edit or
        Details on Overview to remove a rating. Clear focus history in Settings
        removes both checks and ratings.
      </p>

      <h2>Mood history</h2>
      <p>
        Logging is optional. You decide whether to save a mood rating, a window
        or wave, how your day was affected, symptoms, a medication marker, a
        note or answers to the two-week PHQ-2 check. Baseline encrypts these
        entries on the server. Dates and last edit times are stored separately.
        Nobody monitors entries or receives alerts.
      </p>
      <p>
        Use <Link href="/#journal">Mood history</Link> to change or remove a
        day’s mood and details, or to separately remove a two-week check.
        Journal data lets you download a spreadsheet, with written notes
        excluded by default, or erase all journal entries. Keep downloaded
        copies private. Clearing the journal does not erase those copies.
      </p>
      <h2>Optional AI brief</h2>
      <p>
        AI starts off. Each person chooses whether to use it. OpenAI processes
        one brief when you open Overview for the day. Invited members can retry
        once if it fails. Only the owner can refresh a completed brief for their
        own account.
      </p>
      <p>
        Turning on the full brief includes mood details and daily readings from
        a connected, approved Oura ring. If you turned on a narrower brief
        before, it stays that way until you choose the full brief.
      </p>
      <p>
        <strong>Full history</strong> lets OpenAI select comparisons across all
        recorded days. It gets a list of measurements, including habit and
        exercise names, recent values, averages and counts. Baseline calculates
        the comparisons and sends the results, selected daily records, and any
        saved height and weight. Records can include workout sets, local times,
        habit quantities, mood and work ratings and focus results.
      </p>
      <p>
        <strong>Mood details</strong> include notes, patterns, symptoms, their
        impact, medication changes and two-week check-in answers. Names and
        notes can identify you.
      </p>
      <p>
        <strong>Oura readings</strong> require approval for your account. OpenAI
        receives selected daily sleep, recovery, heart, activity and stress
        measurements, averages and comparisons. The encrypted brief can contain
        cited readings, group averages and counts, including results from
        similar mornings. The charts use your dashboard data. Changing the
        connection clears the Oura brief. Choose <strong>Use all data</strong>{" "}
        to include a new connection. When Oura is separate, your browser can
        still compare similar mornings on your device.
      </p>
      <p>
        Older 90-day summaries use totals and comparisons for training, habit
        counts, mood and work ratings, alertness and focus tests. They exclude
        habit and exercise names, profile measurements and journal details.
      </p>
      <p>
        Baseline excludes individual pulse samples, uploaded Oura files, sign-in
        details and provider credentials from AI requests.
      </p>
      <p>
        Baseline asks OpenAI to disable response storage. OpenAI may keep
        request and response content for up to 30 days for abuse monitoring
        under its{" "}
        <a
          href="https://developers.openai.com/api/docs/guides/your-data"
          rel="noreferrer"
        >
          data policy
        </a>
        . Baseline keeps one encrypted brief until it is replaced or cleared.
        Turning it off in Settings clears your brief and stops new requests.
        Requests already sent cannot be recalled. The last two request times
        stay on file to prevent duplicate requests and enforce the daily limit
        for invited members.
      </p>
      <h2>Storage and sharing</h2>
      <p>
        Vercel runs the application and Supabase hosts its private database.
        They process requests or store records to provide those services.
        Connection secrets are encrypted before storage. Database rules isolate
        each account. The site administrator controls the server, database and
        encryption keys and could access stored records. Consider this before
        entering sensitive information. Hosting providers may retain operational
        logs and backups according to their retention settings.
      </p>
      <p>
        Baseline uses no advertising or third-party tracking. It does not sell
        or publish health data. Connected services apply their own privacy
        policies.
      </p>

      <h2>Control and deletion</h2>
      <p>
        Open <Link href="/#settings">Settings</Link> to inspect connections,
        unlink a local folder or remove a source. Imported Oura, HabitKit and
        Hevy history and connection details are kept while that source is in
        use. Removal deletes the source’s records and credentials from the
        active database. Close any other open tabs to clear their current view.
        The originals stay with the provider or on the device.
      </p>
      <p>
        To stop Oura access, remove Oura in Settings and revoke the app in{" "}
        <a href="https://cloud.ouraring.com/" rel="noreferrer">
          Oura Cloud
        </a>
        . Remove the workout notification in Hevy Developers and revoke the key
        there. Clear site data in the browser to remove local settings and
        folder references. Preferences remain until changed or removed. Contact
        the site administrator to disable your login or remove your account.
        Disabling access alone leaves stored history intact.
      </p>
      <Link href="/terms">Terms of service →</Link>
    </main>
  );
}
