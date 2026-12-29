# Koya proposal app

Turns the notes from a discovery call into a client proposal that is checked, approved by a second person and emailed.

**Status: in progress.** Writing and email run in simulated mode. No real AI call is made and no email leaves the app yet.

## How it works

1. A salesperson enters what was agreed on the call.
2. The app writes a first draft. The price and the timeline are printed by code from the confirmed terms, never by the writer.
3. Checks compare the draft with the answers. Problems must be corrected, and unclear points must be confirmed by a person.
4. An approver, who cannot be the author or the last editor, approves that exact version.
5. The client receives an email with a link and a PDF. Every attempt is logged. If it is unclear whether an email left, the app does not send again until a person has checked.

## Run it on your computer

You need Node.js. Then:

```
npm install
npm run local
```

This starts the app with its own local database and prints the address and two test accounts. No keys are needed.

Run the tests with `npm test`.

## Settings

`.env.example` lists every setting. Real values belong in `.env.local` or in the hosting settings, never in this repository.

## Credit

Built by ThankGod Ugwuada for the AI Automation Developer Program, Cohort 4. The brief, the form fields and the proposal and email templates come from the [Week 3 starter](https://github.com/quadri40/aat-c3-week-3-proposal-app), which is the first commit here.
