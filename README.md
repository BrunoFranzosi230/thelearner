# TheLearner

A revision site that adapts to the student:

- **Spaced repetition.** Missed questions come back within a few turns. Known ones come back after 1, 3, 7, 16 and 35 days, capped so everything is reviewed again before the exam date.
- **Panorama hints.** A wrong answer is never revealed. The wrong option is crossed out and the page shows the bigger picture:
  - the matching passage from the student's own uploaded notes, with the key word blanked out;
  - related facts from the same topic;
  - a stronger hint on each further miss.
- **Finnish-style habits.** These include:
  - "I knew it / I guessed" self-assessment;
  - 20-question sessions with a break and a short reflection;
  - questions interleaved across topics;
  - an exam-date plan with a daily target.
- **Learn from any file.** Upload PDF, Word (.docx), PowerPoint (.pptx) or text files. The built-in question maker is free and runs in the browser. An optional AI mode writes better questions and can also use pictures.
- **Works with any files.** Nothing is built in: every study set comes from a file the student uploads. A question list (options numbered i–iv or a–d) is read as real questions. Answers marked with * or "Answer: B" are used as they are; if the file has no answer key, the student confirms each answer against their notes the first time, and from then on it is marked automatically.
- **Past exams (concursos).** Upload an exam paper and its answer key, as separate files or with the key at the end of the paper, or paste the key. A to E questions and Certo/Errado items are both read, along with subject headings and shared texts ("Texto I"). Cancelled questions are left out. When one answer key covers many jobs or exam versions (one table per "CARGO"), the app picks the one that matches the paper by job title and number of questions, and you can change it from a list. The exam time is read from the paper's instructions when it is stated there. Practise the questions with hints that point back to the text, or sit the whole exam in the original order against the clock, leaving questions blank if you want. The report shows right, wrong and blank answers by subject, with the Cebraspe net score (right − wrong) when that rule is on.
- **Flashcards.** Pick Flashcards under "Answer by": think of the answer, flip the card, then tap Didn't know, Almost or Knew it. Your rating feeds the same spaced repetition.
- **Study a topic from the web.** Type a topic in Sets and pick Wikipedia articles (Portuguese or English). They become study material like an uploaded file: questions, flashcards and hints. Free, no key needed.
- **Delete several sets at once.** In Sets, tap **Select to delete**, pick the sets (or **Select all**) and confirm.
- **Smooth motion.** Spring animations in the spirit of SwiftUI: screens slide in the direction you move, cards and options arrive one after another, buttons give under your finger and spring back, the tab highlight glides, flashcards flip in 3D and XP counts up. Everything respects the system's "reduce motion" setting.
- **App layout.** Home, Sets, Study and Progress tabs (bottom bar on phones, side rail on computers), a page per study set with a Start button, full-screen study mode with a bottom answer sheet, and an original mascot.

- **Mock exams.** Timed, mixed-topic tests with no hints. The report shows the score, results by topic, comparison with the last attempt and the questions to review. Missed questions return first in practice. Scores are practice estimates, not official grades.
- **What to do next.** A card lists missed questions, due reviews and new ones, names the weakest topic and offers to focus on it.
- **Mastery stages.** Each topic shows Not started, Introduced, Developing, Proficient, Advanced or Needs revision, with the number of answers behind it.
- **Mix-ups to watch.** Options chosen wrongly more than once, so patterns are easy to spot. The right answer is not revealed.
- **Study time per day.** The daily target fits the time available, and the plan puts due and weak questions first when time is short.
- **Readiness over time.** A small chart of exam readiness across practice days.

- **Written answers.** Choose Choices, Mix or Typing under each question. In Mix, questions you have already seen are answered by typing from memory. Small typos are accepted, near misses get one spelling retry, and wrong answers get the panorama hint instead of the answer.
- **Game feel.** Bright chunky cards, XP and levels, combos for answers in a row, confetti on level-ups and finished sessions, and sound effects with a mute button in the top corner. Nothing is ever taken away for a wrong answer.
- **English or Portuguese.** The EN | PT switch in the top corner changes the whole interface. Phones set to Portuguese open in Portuguese. Questions stay in the language of the uploaded material.

Everything is stored in the student's browser. There are no accounts. Use **Download backup / Restore backup** to move progress between devices.

## On a phone

Open the Vercel link in Safari (iPhone) or Chrome (Android).

- **iPhone:** tap Share, then **Add to Home Screen**.
- **Android:** tap **Install app** in the Progress section, or use the browser menu and choose **Add to Home screen**.

It then opens full-screen like an app and keeps working offline. Notes can be uploaded from Files, Google Drive or iCloud.

## Deploy to Vercel (free)

**Option A: no command line**

1. Create a free account at github.com and make a new repository, for example `thelearner`.
2. Upload every file in this folder to the repository, keeping the `api` folder.
3. Go to vercel.com and sign in with GitHub. Click **Add New → Project**, pick the repository, then click **Deploy**. There's nothing to configure.
4. Vercel gives you a link like `thelearner.vercel.app`. Share the link with whoever is studying.

**Option B: command line**

```
npm i -g vercel
cd thelearner
vercel --prod
```

## Optional: study a topic with AI (free with Gemini, 5 a day per account)

Signed-in students write a request (for example "15 questions on the LDB, articles 58 to 60"). The server reads the matching Wikipedia articles and an AI model writes questions with hints, notes and the sources used. Each account gets **5 AI requests a day** (the day turns at midnight Brasília time); failed requests don't count. Guests don't get AI, and everything else stays free and unlimited.

To switch it on (accounts must be on first), add one of these in Vercel as a **Sensitive** variable and redeploy:

- `GEMINI_API_KEY`: free key from Google AI Studio (aistudio.google.com → Get API key). No card needed. On the free tier Google may use the requests to improve its products; the privacy page says so. Optional: `GEMINI_MODEL` (default `gemini-3.5-flash`, falls back to `gemini-3.1-flash-lite`).
- or `ANTHROPIC_API_KEY`: paid Claude API, which also searches the open web. Optional: `ANTHROPIC_MODEL`.

Optional: `AI_DAILY_LIMIT` (default 5).

## Accounts and sync (optional, free)

Students can **sign in** (e-mail and password, or Google) to keep their progress online and use it on any device, or **continue as a guest** and keep everything in the browser. A guest's sets move into the account the first time they sign in on that device.

To switch accounts on, add these in Vercel (**Project → Settings → Environment Variables**, or through **Storage**):

| Variable | Where it comes from | Needed for |
|---|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Vercel **Storage → Upstash for Redis** (free plan). Connecting it to the project fills these in. | Accounts and sync |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs & Services → Credentials → OAuth client (Web application). Authorised redirect URI: `https://YOUR-SITE/api/google` | "Continue with Google" |
| `SITE_URL` (optional) | Your site address, for example `https://thelearner.vercel.app` | Fixes the Google return address |

Without them the site works as before, guest only.

## Security

- Strict Content Security Policy (scripts only from the site itself and cdnjs), HSTS, `X-Frame-Options: DENY`, `nosniff`, a tight `Permissions-Policy` and same-origin isolation headers (`vercel.json`).
- Passwords are hashed with scrypt and a random salt and compared in constant time. Unknown e-mails take as long to check as real ones.
- Sessions are random 256-bit tokens stored hashed on the server, in `__Host-` cookies that are `HttpOnly`, `Secure` and `SameSite=Lax`, for 30 days.
- Every write needs a custom header and a same-site `Origin`, which blocks cross-site request forgery.
- Rate limits on sign-up, sign-in (per address and per e-mail), saving, and a daily cap on AI research.
- Google sign-in uses the authorization-code flow with PKCE and a one-time `state` that is checked and then deleted.
- AI web research only works for signed-in users, 5 times a day each, so strangers can't spend the owner's credit.
- No secrets live in the code. They are environment variables in Vercel.

Report a problem privately to the repository owner rather than in a public issue.

## Files

- `index.html`, `app.js`, `app.css`: the app.
- `api/status.js`: tells the page whether AI is switched on.
- `api/research.js`: optional AI study helper (Gemini or Claude), 5 a day per signed-in student.
- `api/auth.js`, `api/google.js`, `api/progress.js`, `api/_lib.js`: accounts, Google sign-in and progress sync.
- `manifest.webmanifest`, `sw.js`: let it install on a phone home screen and work offline.
- `icons/`, `favicon.svg`: the app icon (`icons/icon.svg` is the editable master).

## Privacy

No course material is included in this repository. Study sets are made in each student's browser from the files they upload, and nothing is sent to a server unless the optional AI mode is switched on.

## License

MIT. See [LICENSE](LICENSE).
