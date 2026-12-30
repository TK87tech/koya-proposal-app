import type { Intake } from './intake';

/** Names for the screen. */
export const FIELD: Record<keyof Intake, string> = {
  client_name: 'Client name', client_email: 'Client email', company_name: 'Company name', date_of_call: 'Date of the call', salesperson_name: 'Salesperson on the proposal',
  client_needs_summary: 'What the client needs', project_scope: 'Project scope', exclusions: 'Not included', goals_and_objectives: 'Goals', recommended_services: 'Services or deliverables',
  timeline_status: 'Is the timeline agreed?', timeline_min: 'Shortest time', timeline_max: 'Longest time', timeline_unit: 'Time unit', timeline_notes: 'Note about the timeline',
  pricing_status: 'Is the price agreed?', fee_basis: 'Kind of fee', fee_min: 'Amount', fee_max: 'Highest amount', currency: 'Currency', pricing_notes: 'Note about the price',
  private_budget: 'Private budget', supporting_material: 'Supporting material', supporting_name: 'Name of the supporting material',
};
export const fieldName = (k: string) => FIELD[k as keyof Intake] ?? k;

/** Only offered in simulated mode or while tests are switched on (ALLOW_FAILURE_TESTS), never in normal use. Everything in it is made up. */
export const EXAMPLE: Partial<Record<keyof Intake, string>> = {
  client_name: 'Ada Obi', client_email: 'ada.obi@example.com', company_name: 'Obi Foods', salesperson_name: 'Sam Lee',
  client_needs_summary: 'Staff copy about 120 orders a day from email into a spreadsheet. It takes three hours every day and mistakes reach the kitchen.',
  project_scope: 'Automate order intake for one shared inbox, from the email to the order sheet. Add a monthly report of orders.',
  exclusions: 'Other inboxes are not included. No changes to the accounting system.',
  goals_and_objectives: 'Cut manual entry and reduce errors in orders.',
  recommended_services: 'Order intake workflow for the shared inbox. Monthly report of orders. Training session of 2 hours for the team.',
  timeline_status: 'agreed', timeline_min: '4', timeline_unit: 'weeks',
  pricing_status: 'agreed', fee_basis: 'one_time', fee_min: '6,000', currency: 'USD', pricing_notes: 'Please pay by bank transfer.', private_budget: '$10,000',
  supporting_name: 'Email from Ada', supporting_material: 'Orders arrive as PDF files from 14 shops, and staff check each order by hand. Last year another company quoted USD 9,000.',
};
