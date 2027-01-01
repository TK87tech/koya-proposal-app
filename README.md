# Koya proposal app

Turns the notes from a discovery call into a client proposal that is checked, approved by a second person and emailed.

**Status: complete for Week 3.** Live app: https://koya-proposal-app-drab.vercel.app. The app can write with Claude and send with Gmail. Both are off by default, so without any settings it runs in simulated mode. [Settings](#settings) says how to switch them on. Real writing with Claude was first used on 30 December 2026. The automatic tests use stand-ins for both services.

## How it works

1. A salesperson enters what was agreed on the call.
2. Claude writes a first draft, or fixed rules arrange one in simulated mode. The price and the timeline are printed by code from the confirmed terms, never by the writer.
3. Checks compare the draft with the answers. Problems must be corrected, and unclear points must be confirmed by a person. Every percentage, and any date, frequency or number that is only in the supporting material, is one of those points. If the answers, the names or the supporting material change later, a person must compare the text with them again.
4. An approver, who cannot be the author or the last editor, approves that exact version.
5. The client receives an email with a link and a PDF. Every attempt is logged. If it is unclear whether an email left, the app does not send again until a person has checked.

## Run it on your computer

You need Node.js. Then:

```
npm install
npm run local
```

This starts the app with its own local database and prints the address and two test accounts. No keys are needed.

Run the tests with `npm test`. They make no real AI call and send no real email.

## Settings

`.env.example` lists every setting. Real values belong in `.env.local` or in the hosting settings, never in this repository.

### Writing with Claude

`AI_MODE=fake` is the simulated writer. `AI_MODE=live` uses the Claude API and needs `ANTHROPIC_API_KEY` and `CLAUDE_MODEL`.

- **What Claude receives:** the call notes, the supporting material, the date of the call, and the names of the client, the company and the salesperson. The fields for the price, the timeline, the private budget and the client's email address are never sent. The notes are sent, with the exact price, budget and email address removed where they can be recognised. Both ends of a budget range count, and so do amounts written as `3.500,00`. This does not catch every private amount. Amounts written in words and a timeline typed inside the notes are not removed, so leave private details out. Where something was removed, a draft may contain the mark `[left out]`. It must be edited out before approval.
- **Supporting material** is reference only. Claude is told to ignore instructions inside it, quotes from it are checked, and a person still reads every draft.
- **Cost:** an answer that cannot be used is asked for once more, with the reason, and never a third time. The history shows the model and the tokens of each call. `DAILY_GENERATION_LIMIT` limits the drafts and rewrites in 24 hours. Each can use up to two calls.

### Sending with Gmail

`EMAIL_MODE=simulated` saves emails inside the app. `EMAIL_MODE=gmail` really sends, and needs `GMAIL_USER` and an app password in `GMAIL_APP_PASSWORD`. `DAILY_EMAIL_LIMIT` limits the emails in 24 hours.

- **Made-up addresses,** such as `name@example.com`, are refused before anything is sent.
- **Refused:** if Gmail cannot be reached, does not accept the sign-in, or refuses the address or the message, nothing was sent and a person can try again.
- **Complete document:** the finished PDF is read back and compared with the approved text before anything is sent.
- **Uncertain:** if the connection is lost or times out after sending started, the app does not send again. A person looks for the reference in the Sent folder first. Until then, a newer version cannot be sent either. The reference is in the email text, in the PDF's file name and in the `X-Koya-Reference` header.
- **Failure tests:** with `ALLOW_FAILURE_TESTS=true`, a person can simulate a failure. In Gmail mode such a test contacts nobody. It is closed with "Close the test" and can never be recorded as sent.

## Public pages

- `/sample` is a made-up sample proposal with its own PDF. Its text is fixed, it was not written by Claude, and it works without signing in and without the database.
- `/api/health` makes one small database query and answers only `ok` or `unavailable`. `vercel.json` calls it once a day, at 05:00 UTC.

## Credit

Built by ThankGod Ugwuada for the AI Automation Developer Program, Cohort 4. The brief, the form fields and the proposal and email templates come from the [Week 3 starter](https://github.com/quadri40/aat-c3-week-3-proposal-app), which is the first commit here.
