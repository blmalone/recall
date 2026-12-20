# Recall

A private AI tutor that helps you learn a topic, practise explaining it and remember it months later.

Start with a question, ask follow-ups and test your reasoning. See where you’re improving by topic, then add the questions you want to remember to a daily spaced repetition review. Recall runs on your own infrastructure. **No OpenAI API key is required** to import, edit or study a set of flashcards.

![Recall’s tutor, using synthetic lessons and results](docs/learn.png)

[Model picker on mobile](docs/model-picker.png) · [Daily review](docs/today.png) · [Topic progress on mobile](docs/progress.png) · [Run locally](#run-locally) · [Generate cards in ChatGPT](docs/prompt.txt) · [Example deck](docs/cards.json) · [Deploy your own](#deploy-your-own) · [Phone layout](docs/iphone.png) · [Dark mode review](docs/review.png)

## A first session

With an OpenAI API key, open **Learn**, ask a question and choose **Quiz me** after your lesson. **Progress** shows the results by topic. To get started without API costs, follow these steps.

1. Open **Library → Import → JSON cards** and copy the prompt. Paste it into an existing ChatGPT conversation. Copy the resulting JSON back into Recall, or try the [synthetic example](docs/cards.json).
2. Inspect each answer, the required points and the source excerpt. Edit, discard or approve. Only approved questions enter the review queue.
3. On **Today**, start your review. Try to explain the answer before revealing it. Use **Again** for a miss, **Hard** for a correct answer with effort, **Good** for a comfortable answer or **Easy** for immediate recall.
4. **Library** searches questions, answers, key points, tags and excerpts. Filter by source, topic or type. Suspending a question preserves its schedule. **Progress** shows activity, repeat-review accuracy, estimated retention, workload and topics.

| Key | Action |
| --- | --- |
| Space | Show answer |
| 1 / 2 / 3 / 4 | Again / Hard / Good / Easy |
| Z | Undo the last rating in this session, including from the summary |
| Esc | Leave the session. Saved answers stay saved |

### Topics and plans

The desktop sidebar can collapse to icons and remembers that choice on this device. On smaller screens use the bottom navigation. **Library** includes **Import** and a **Drafts** tab when there are questions to approve.

- **Questions** searches your cards and topic aliases.
- **Plans** reopens a course at its current lesson.
- **Topics** brings together plans, questions and their sources. Choose **Manage topic** to rename a topic, add aliases, merge duplicates or remove a topic. A merge keeps the old names as aliases. Removing a topic unlinks it without deleting its cards, plans or reviews.

Recall matches capitalization, spacing, common separators and a short list of abbreviations such as RL for Reinforcement Learning. It applies the same rules to existing data on first load and to new plans, imports, card edits and lessons. For other abbreviations, add an alias. These operations use no AI. Topic IDs, aliases and connections travel with your JSON export.

Choose **Connect another topic** to explain a relationship in your own words. Approved Connections questions with exactly two topics also link them using the question as evidence. These links are available in Library without a visual map.

### Learn a topic

With AI enabled, Recall opens on **Learn**. Type a question or subject and tap the send arrow. The reply appears as it’s written, with support for tables, code and math. The first request creates an explanation, two questions and an outline for continuing. Recall saves the opening question, topic and completed lesson.

Choose **Guided plan** to plan 3–5 lessons first. Guided plans store the goal you enter.

- **Teach me from scratch** starts with everyday examples and introduces new terms as you go. This is the default. There’s no opening quiz and the tutor starts without sending your library cards.
- **Test my understanding** uses an optional warm-up and up to six related questions and tags from studied cards to set the starting level.

**Recommended topics** draws on missed lesson concepts, suggestions returned with your plans, active card topics and a few starter subjects. It skips existing plans. Choosing a suggestion fills the form. Only creating a plan uses API credit.

Read the lesson, then ask a question in **Ask your tutor**. You can request a simpler explanation, an analogy, an example or more depth with one tap. You can also reopen completed lessons and ask questions there.

When you’re ready, choose **Quiz me**. If you’ve chatted, Recall uses that discussion to replace the two lesson questions. Choose **Use existing questions instead** to skip this extra request. Select which questions to keep. **Finish & save** approves those for daily review under your usual new-card limit. Practice leaves review history and scheduling alone. Later lessons can revisit concepts you missed.

Each plan, lesson, tutor reply and chat-based quiz uses an OpenAI request. Lessons can use your topic, outline, warm-up result, previous score and missed concepts. Follow-ups include the current lesson, topic progress, the first lesson’s opening question when applicable, and up to 24 recent exchanges from that lesson (48,000 characters total for those exchanges). Check important claims.

Completed conversations are saved with the lesson so you can reopen them on another device. **Clear chat** deletes that lesson’s saved messages, including the opening question on the first lesson. The lesson, topic, guided goal, questions and results remain and can contain details from the conversation. Delete a plan to remove all its conversations. Your JSON export includes the plans and saved messages. Deleting a plan leaves saved cards, source labels and topic scores intact.

### Choosing a model

**6.3 Astra High** is the default across lessons, chat, imports, quizzes, extra practice and written grading. Higher effort can increase response time and API costs. For a lower-cost setup, use `OPENAI_MODEL=gpt-5.4-mini`.

Tap the model name beside the send arrow. Drag the slider or use the arrow keys to adjust thinking effort. Tap the name inside the picker to change models. Tap outside or press Escape to dismiss. A successful send saves the choice for that plan.

In **Settings → AI models**, set separate defaults for new chats, quizzes and imports, and written grading. Choose **Save settings**. Questions included with a lesson use the tutor model. A fresh quiz based on the discussion uses the quiz model.

- **6.3 Astra** and **6.2 Sol** support Low, Medium, High, Extra high and Max.
- **5.4 Mini** starts at Instant and goes up to Extra high.
- **Automatic** is optional. A local rule selects Astra for prompts over 700 characters or containing phrases like “go deeper” or “step by step”. Otherwise it selects Mini. The rule uses the question when available and the request input otherwise.

OpenAI bills API use separately from ChatGPT. Your API project must have access to the model you choose. If a request fails, you can switch models and resend. Recall never silently substitutes a different model.

### Understanding by topic

Open **Progress** and select a topic to see quiz history, missed ideas, lessons, cards and a new two-question quiz. **Quiz this topic** works even without saved cards. It uses the topic name, recent quiz results, missed concepts, up to eight studied chapter titles and up to four active card questions. Lessons and follow-ups can also use the recent score and missed concepts.

Levels use the most recent ten graded answers per topic. A correct answer earns one point, a partial answer earns half and a miss earns zero. Reveals, warm-ups and daily review ratings are excluded.

| Level | Evidence |
| --- | --- |
| Untested | No graded answers |
| Getting started | One to three graded answers |
| Needs practice | At least four answers and a score under 60% |
| Developing | At least four answers and a score of 60% or more, until the Strong criteria are met |
| Strong | At least four answers, at least 80%, two local study days and three distinct cards or concepts |

These levels describe recent performance. They are separate from estimated memory retention. A card with multiple topics contributes once to each, and once to the activity chart. Today groups graded answers by day and topic alongside daily reviews. Imports stay in Library and never count as study activity. Merging topics combines results without double counting. Deleting a card removes its linked quiz results. Lesson results save together when you finish the lesson, even if you keep neither card. Older plans retain their lesson scores. The dated history starts with newly recorded answers.

### Practice quizzes

Choose **Quiz me** on Today, pick a topic and practise up to five approved cards. Practice is separate from daily scheduling and review history.

- **Multiple choice** uses one OpenAI request per round to create plausible alternatives. Tap an option for immediate feedback and compare it with the original answer.
- **Written answer** lets you explain your reasoning. **Check answer** sends the question, reference, key points and your response to OpenAI for feedback. AI evaluations can be wrong. **Reveal answer** skips the API call. Without an API key, written practice uses self-comparison only.

The private collection and JSON export include each grade, time, quiz mode and applicable topic and card IDs or concept label. Written responses stay in the tab after grading. Generation and grading can incur API charges.

### Keep going

After a daily review, quiz or lesson, tap **Keep going** for two new practice questions. Ask for another pair as often as you like. Each pair uses one OpenAI request with one active card from the session or your most recent lesson, plus up to eight recent practice prompts and missed concept labels. Extra practice updates topic scores. It never adds cards or changes review history.

### On iPhone

Open your deployed HTTPS site in Chrome, choose [Share → Add to Home Screen](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DiOS&hl=en), then open Recall from its icon. The installed app needs a network connection. The [Chrome extension runs on desktop](https://support.google.com/chrome/answer/2664769), so you can import a chat on your computer and review the cards on your phone using the same Recall account. For a private chat, copy the relevant passage or use the JSON prompt above. **Paste from clipboard** only reads when tapped.

For a shortcut, create an [Apple Shortcut that receives text from the share sheet](https://support.apple.com/guide/shortcuts/input-types-apd7644168e1/ios). Use *Copy to Clipboard* on Shortcut Input, then *Open URLs* with `https://your-host.example/#import`. From apps offering Share on selected text, run the shortcut and tap Paste. The text stays out of the URL. If an app offers only a link, copy the text instead.

### Choosing an import path

| Input | What happens |
| --- | --- |
| JSON cards | Paste or choose a file. The browser and server validate it. No OpenAI API call. |
| Text | Paste private chat excerpts, notes or article text. Generation requires the optional key. |
| [Webpage or selection](#import-from-a-webpage) | In desktop Chrome, click the Recall icon to preview the page or a highlighted passage. Edit it before generating drafts. |
| [Open chat](#import-from-an-open-chat) | Click **Import to Recall** on chatgpt.com to generate drafts from the conversation loaded in that tab. Requires desktop Chrome, the optional extension and a server API key. |
| ChatGPT export | [Request your export](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data), unzip it, and choose `conversations.json`. The browser reads the active branch of visible user and assistant text. Select specific conversations before generation. Only selections are transmitted, one at a time. |
| Shared link | Best effort for an **already public** ChatGPT share URL. Recall requests the public HTML without cookies, redirects or script execution. If messages are unavailable, paste text. [Anyone with a personal share link may be able to read it](https://help.openai.com/en/articles/7925741-sharing-conversations-and-scheduled-tasks-in-chatgpt). |

The [OpenAI Conversations API](https://developers.openai.com/api/docs/guides/conversation-state) manages API conversations. Recall has no ChatGPT history permissions. Use the export for a searchable list of past conversations, or open a specific conversation on the web to import it directly.

Imports of text are limited to 90,000 characters per selection. Files are parsed in browser memory, so large archives may need a desktop. Other export shapes, attachments and private chat URLs are unsupported. Duplicate checks compare normalized text and question wording. Rephrased duplicates may still need manual review.

## Run locally

Use Node.js **24.x**, npm, PostgreSQL (tested on 18), and an empty database on a development cluster where you can create roles. No cloud account is necessary. A PostgreSQL role is a database login with specific permissions.

```sh
git clone https://github.com/blmalone/recall.git
cd recall
npm ci
cp .env.example .env.local
createdb recall
psql -v ON_ERROR_STOP=1 -d recall -f migrations/001_recall.sql
psql -v ON_ERROR_STOP=1 -d recall -f migrations/002_tutor.sql
psql -d recall -c '\password recall_app'
```

Choose a random password at the prompt. Set `DATABASE_URL` in `.env.local` to the connection URL for **recall_app**. URL-encode special characters. Adjust the port for your installation. Leave the Google and OpenAI fields empty to start.

```sh
npm run seed     # optional, refuses to overwrite an existing library
npm run dev
```

Visit [127.0.0.1:3127](http://127.0.0.1:3127). The development server binds only to that address. The seed contains 20 synthetic questions and a fictional review history across formal verification, Ethereum, reinforcement learning, philosophy and economics. Use a dedicated development database. Never expose the development server through a tunnel or reverse proxy.

## Import from a webpage

[Install and pin the Chrome extension](#chrome-on-desktop). On a regular webpage, highlight a passage or leave nothing selected for the main text, then click Recall in the toolbar. Review the title and text in Recall. **Generate questions** sends the edited text to your Recall server and OpenAI. Cancel to discard the preview. Recall keeps the title and short card excerpts. The page URL is omitted.

Chrome grants [temporary access to the current tab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) when you click. The extension reads rendered text locally, skipping forms, editors, embedded frames and hidden sections. Check the preview for private material and missing passages. For long pages, select up to 90,000 characters. Chrome can block internal pages, extension stores and PDF viewers. On iPhone, copy a passage and tap **Library → Import → Paste from clipboard**.

## Import from an open chat

The optional [Chrome extension](extension) adds **Import to Recall** on chatgpt.com in desktop Chrome. Sign in to Recall in the same browser first. Open a chat, wait for the answer to finish and click the blue **Import to Recall** button on the page. If you pinned the extension, click its toolbar icon to check the destination and loaded message count before sending. The count stays in the browser. Only rendered text is included. Images and file attachments are skipped. Recall opens in a new tab with drafts to review. If the transfer expires, return to the chat and try again.

**What leaves your browser?** Clicking the button sends the page title and loaded user and assistant text to your Recall server. Generation uses your server's OpenAI API key and may incur costs. Recall saves the title, a duplicate detection hash, questions and short excerpts. The full conversation is excluded from the database. If you want to send only part of a conversation, use manual text import instead.

The extension reads the rendered chat page on click. It doesn't request cookies, use private endpoints or scan your chat list. Only the new Recall tab can collect the text from extension memory, once, within a minute. The URL contains a random identifier. Long chats may have earlier messages unloaded, and site layout changes can break extraction. Check the drafts and use a ChatGPT export for complete saved threads.

### Chrome on desktop

1. After `npm ci`, run `npm run extension` for local development or `npm run extension -- https://your-host.example` for your own trusted HTTPS deployment. The build prints a folder path. Check the destination in its manifest before installing.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select that folder. Enable only one Recall extension at a time.
3. Reload chatgpt.com. If you change the code, rebuild and reload both the extension and the tab. To remove the button, remove the extension.

## Deploy your own

Fork the repository and use a dedicated database and deployment project. No part of the application depends on the original author's website or accounts.

1. **PostgreSQL.** Create a dedicated Supabase Free project or use your own PostgreSQL host. Run [001_recall.sql](migrations/001_recall.sql) then [002_tutor.sql](migrations/002_tutor.sql) once each as an administrator in the SQL editor or with psql. If your installation already has the first migration, apply only 002 before updating the app. Set a strong password for `recall_app` with the psql command above over an administrator connection. The migration creates the role once per cluster. Keep the `recall` schema out of exposed Data API schemas.
2. **Connection.** For Vercel, copy the transaction pooler connection from Supabase's Connect dialog. Use [the custom role username](https://supabase.com/kb/troubleshooting/tenant-or-user-not-found) `recall_app.PROJECT_REF` and its password with the exact host from the dashboard. For example, `postgresql://recall_app.PROJECT_REF:PASSWORD@POOLER_HOST:6543/postgres?sslmode=verify-full`. Use a trusted certificate chain. The runtime refuses the administrator role.
3. **Google.** Create a web OAuth client in a dedicated Google Cloud project. Request only email and OpenID. If the consent screen is in testing, add your own address as a test user. Register the exact redirect URI `https://your-host.example/auth/callback`. Set the single verified address in `ALLOWED_EMAIL`. Optionally pin the account's stable Google identifier with `GOOGLE_SUB`. This is required for a [non-Gmail address outside Google Workspace](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
4. **Hosting.** For personal use, select a Vercel Hobby workspace and import your GitHub fork as a new Next.js project. Use Node 24 and the default build command. Add secrets to **Production only**. Keep preview environments separate from production data and review outside contributions before deploying. Select `main` as the production branch under project settings. [Vercel's Git integration](https://vercel.com/docs/git) redeploys when that branch changes.
5. **Domain.** Add only the intended hostname to this project. Follow the dashboard's verification and DNS instructions for that hostname. Set `APP_URL` to its final HTTPS origin without a trailing slash. Update the Google callback to match and redeploy after environment changes.
6. **Verify.** In a private window, `/api/recall` should return HTTP 401. Confirm an unrelated Google account cannot open the collection. Sign in with the owner account, import the example deck, approve one card, rate it and reload. Export the result and inspect the saved schedule. Test real AI generation with a synthetic passage before using sensitive data.

For a standalone Node server, run `npm ci`, `npm run build`, then `npm start` behind HTTPS with the original host header preserved. Production always requires login, including when the local development flag is accidentally enabled.

### Environment

All values are server-side. Copy [.env.example](.env.example) for development. Keep real values out of source control and CI logs.

| Name | Purpose |
| --- | --- |
| `APP_URL` | Exact trusted origin including scheme and port if applicable |
| `ALTERNATE_APP_URL` | Optional second HTTPS origin you control, without a trailing slash. Register its own Google callback too. Both addresses share a library and require separate sign-ins. Remove this value before giving up that domain. |
| `RECALL_LOCAL` | Set to `false` in production. Local bypass also requires Next development mode and a loopback hostname |
| `DATABASE_URL` | Restricted PostgreSQL login. Use TLS for remote connections |
| `DATABASE_CA` | For Supabase, paste the [database CA certificate](https://supabase.com/docs/guides/platform/ssl-enforcement) from Database Settings in PEM format. Both multiline values and escaped `\n` line breaks work. Leave empty for servers with a publicly trusted certificate. |
| `ALLOWED_EMAIL` | The single Google account authorized to sign in |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Web application credentials |
| `GOOGLE_SUB` | Optional additional account ID check as described above |
| `SESSION_SECRET` | Generate with `openssl rand -hex 32`. Rotate to invalidate all sessions |
| `OPENAI_API_KEY` | Optional. Leave blank to disable paid generation and regeneration |
| `OPENAI_MODEL` | Defaults to `astra-high`, Recall’s name for `gpt-6.3-astra` with high reasoning effort. Accepts [picker choices](lib/models.ts) for specific models or a model ID supporting Responses and Structured Outputs |

Hosting and database plans have usage limits. Check eligibility and quotas before deploying. API generation incurs provider charges. Keep the key unset for the no-API workflow. There are no scheduled workers, vector database or background model calls.

## Card format

Use [this reusable prompt](docs/prompt.txt) or produce JSON with another tool. A deck has a `title` (1–140 characters) and `cards` (1–100 objects). All fields are required and extra fields are rejected. See the [validator](lib/model.ts) and [valid example](docs/cards.json).

| Card field | Meaning |
| --- | --- |
| `question` | Standalone question, up to 800 characters |
| `answer` | Explanatory model answer, up to 2,400 characters |
| `keyPoints` | 1–8 strings, each up to 400 characters |
| `type` | Exactly `Recall`, `Reasoning`, `Application` or `Connections` |
| `tags` | 1–6 strings, each up to 48 characters |
| `excerpt` | Source quotation up to 600 characters. Use an empty string to omit it |
| `warning` | Claim or assumption to verify, up to 500 characters. Use an empty string if none |

## Architecture and privacy

- **Client.** Next.js App Router, TypeScript, React and Tailwind CSS. The installable web app uses locally served fonts and original artwork. The service worker keeps study data out of offline caches. Answer first, reveal, then rate. The browser never supplies its own schedule.
- **Authentication.** The server validates Google's signed identity response, the verified email and the login request's state. A signed, HTTP-only cookie lasts 14 days. API mutations check the request origin and the library revision so a stale tab cannot overwrite a newer change.
- **Storage.** PostgreSQL stores per-owner settings, source metadata and cards in a JSON document. Original text, lesson follow-ups and ordered review events live in separate tables. Every transaction uses the signed-in owner's ID. [Row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) restricts the rows visible to the application role. This trusts the server to set the owner, so protect the database login. The app reads the current library and compact history into memory, a deliberate tradeoff for small personal collections.
- **Generation.** The server sends selected text and up to six relevant studied questions and their tags to OpenAI. Word overlap ranks concepts locally. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) constrain the shape. The prompt treats input as untrusted, limits ordinary output to eight questions, permits zero and favors reasoning, transfer and connections. Unsupported quotations are removed and flagged. Review facts yourself. Regeneration uses a retained original or excerpt and sibling questions. Requests use `store: false`, which does not guarantee zero provider retention.
- **Scheduling.** [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) runs FSRS-7 with a 90% target. Each session starts with all currently due reviews followed by up to five new questions per local day. Later arrivals appear on Today. The time estimate uses 25 seconds for a repeat and 40 seconds for a new question. Each rating records the algorithm's review log and complete before/after state in one transaction. Undo restores that state and removes the event. Historical accuracy excludes first encounters. Estimated retention averages predicted recall probability over active studied questions.
- **Data control.** Full original text is opt-in. Deleting the source removes the title, excerpts and saved original, retaining the duplicate fingerprint and generated material. Check generated answers for sensitive wording too. Deleting a question deletes its history. Deleting the final question from a source also removes the source. Settings → Export all data downloads `recall-v1` JSON including settings, drafts, sources, retained originals, schedules and full history. This archive is separate from the card import format. Keep private backups outside the checkout. Settings → Delete all data clears the collection. Provider backups and external copies have independent retention.

### Storage and recovery

The app stores the library, schedules, topics, plans and quiz attempts together in one PostgreSQL JSON document per owner. This keeps related changes atomic. The cost is a whole-document write even for a single grade. If this becomes slow as a collection grows, measure the size and latency first. Separating quiz attempts and card schedules into indexed rows would let the app update them independently.

A rating and its review event commit together. The next question can appear during the save, but Recall waits for confirmation before accepting another rating. If the connection drops, the browser checks for the same review or quiz ID. It never repeats a paid request automatically. A conflicting edit requires a reload.

Run [check-integrity.sql](scripts/check-integrity.sql) with an administrator connection to check references, the last saved schedule for each reviewed card and database access settings. It only returns counts and a role check. The mismatch counts should be zero. All four application tables should enforce row-level security.

For recovery, keep private PostgreSQL backups outside the repository and periodically restore one to an isolated, empty database. Check the restored database with the same script. The JSON download is portable learning data, and the card importer only accepts decks. It cannot restore a complete account.

### Exploring Effect in Recall

The server uses [Effect 4](https://effect.website/docs/v4/getting-started/creating-effects) to describe work that can fail or be canceled. The React app and Chrome extension use their usual browser APIs. To follow one import through the code, start here.

1. [Prepare an import](lib/prepare.ts). Read `yield*` like `await` inside an Effect generator. A duplicate stops the workflow before any API call. JSON imports skip generation altogether.
2. [Generate questions](lib/generate.ts). `CardGenerator` describes the operation the import needs. The server supplies the OpenAI implementation. [The tests](tests/effect.test.ts) supply a local function instead. Mini at Instant has a 48-second budget per attempt and one retry after 500 ms for a server error before any text arrives. All explicit thinking levels have 105 seconds with no retry. The SDK's own retries are disabled. Quota errors, timeouts and rejected input stop immediately.
3. [Save the result](lib/db.ts). One Effect represents a whole PostgreSQL transaction. The driver rolls back on failure before the application converts it to a safe error. SQL writes are never automatically retried. The library revision is checked both before generation and inside the final write transaction.
4. [Run the workflow](app/api/recall/route.ts). Next.js passes the request's cancellation signal to `Effect.runPromiseExit`. The route handles the result in one place, keeping raw database and provider errors out of responses. Cancellation can stop pending network calls. It cannot undo a committed transaction or guarantee that a provider has stopped processing a request.

To experiment without credentials or a database, run `node --import tsx --test tests/effect.test.ts` after `npm ci`.

## Development and testing

```sh
npm run lint
npm run check
npm test
npm run build
```

For browser tests, use a disposable local database named **recall_test**. Tests clear its local development collection. On a separate PostgreSQL cluster, apply the full migration. On a cluster where the role already exists, skip only the role creation statement.

```sh
createdb recall_test
sed '/^create role recall_app/d' migrations/001_recall.sql | psql -v ON_ERROR_STOP=1 -d recall_test
psql -v ON_ERROR_STOP=1 -d recall_test -f migrations/002_tutor.sql
npx playwright install chromium
# Stop npm run dev before using the same Next.js build directory.
TEST_DATABASE_URL='postgresql://recall_app:REPLACE_ME@127.0.0.1:5432/recall_test' npm run test:e2e
```

GitHub Actions runs lint, type checks, tests, a disposable PostgreSQL instance, browser tests and a production build on pull requests and pushes to main. The browser suite uses a local synthetic OpenAI response through the real SDK. It checks saved chats, model selection, access controls, selection privacy, generation, regeneration, editing, approval, review, undo, persistence, export, deletion and duplicate handling. A separate test loads the actual extension in Chromium against synthetic chat markup and a simulated Recall API. Browser tests do not assess live model quality, real chat markup, physical iPhones or Google consent.

All sample data is synthetic. Please use invented examples in issues and pull requests. Keep personal exports, credentials and screenshots of real study material outside the repository.

## License

[MIT](LICENSE). The original artwork can be regenerated with `npm run art`. Bundled Funnel Display, Inter and IBM Plex Mono fonts retain their upstream licenses.
