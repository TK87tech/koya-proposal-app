import { EXAMPLE } from './fields';
import { IntakeSchema } from './intake';
import type { ClientProposal } from './proposals';
import { STANDARD_NEXT_STEPS } from './sections';
import { feeTerm, timelineTerm } from './terms';

/** The public sample. Fixed text for the made-up client in lib/fields.ts, so it needs no sign-in, no database and no Claude. */
export const SAMPLE_INTAKE = IntakeSchema.parse({ ...EXAMPLE, date_of_call: '2026-12-28' });
export const SAMPLE_LABEL = 'Made-up example. The client, the people and the price are not real, and this is not an offer';
export const SAMPLE: ClientProposal = {
  ref: 'SAMPLE', version: 1, simulated: false, prepared: new Date('2026-12-30T09:00:00Z'),
  company_name: SAMPLE_INTAKE.company_name, client_name: SAMPLE_INTAKE.client_name, salesperson_name: SAMPLE_INTAKE.salesperson_name,
  fee: feeTerm(SAMPLE_INTAKE), timeline: timelineTerm(SAMPLE_INTAKE),
  sections: {
    introduction: 'Thank you for speaking with us on 28 December 2026. You told us that your staff copy about 120 orders a day from email into a spreadsheet. The work takes three hours every day, and mistakes reach the kitchen.\n\nYou want to cut manual entry and reduce errors in orders. This proposal explains how we would help.',
    scope: 'We will automate order intake for one shared inbox, from the email to the order sheet. We will also add a monthly report of orders.\n\nNot included:\n- Other inboxes.\n- Changes to the accounting system.',
    approach: 'We will start by confirming with your team how an order moves from the inbox to the order sheet today.\n\nYour orders arrive as PDF files from 14 shops, so we will design the workflow around those files.',
    deliverables: '- Order intake workflow for the shared inbox.\n- Monthly report of orders.\n- Training session of 2 hours for the team.',
    next_steps: STANDARD_NEXT_STEPS,
  },
};
