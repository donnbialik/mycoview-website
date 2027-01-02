// NEO Myco settings and the facts shown in "The basics" on /neo-myco/.
// Edit the text here; the page updates on the next build.

// Buttondown account for the launch-updates sign-up form: shared with the MycoView newsletter,
// set in src/data/site.ts. If it is emptied there, the form says sign-up is not open yet.
export { buttondownUsername } from './site';

// Interests a person can tick on the sign-up form. Each one becomes a Buttondown tag.
export const interests: [tag: string, label: string][] = [
  ['year-one-projects', 'Year One Projects'],
  ['forays', 'Forays'],
  ['workshops', 'Workshops'],
  ['microscopy', 'Microscopy'],
  ['dna-barcoding', 'DNA barcoding'],
  ['organizing', 'Helping organize'],
];

// "The basics". Use 'To be announced' for anything not settled yet.
export const basics: [label: string, value: string][] = [
  ['Where', 'Northeast Ohio. Counties and parks to be announced.'],
  ['When', 'First events in 2027. Dates to be announced.'],
  ['Cost', 'Members pay dues. Non-members pay for events. Amounts to be announced.'],
  ['Collecting', 'Only where it’s permitted, following each site’s rules.'],
  ['Who', 'Founded by MycoGeeky. We plan to affiliate with the North American Mycological Association (NAMA).'],
  ['Resources', 'Planned: field documentation, specimen preservation, microscopy and DNA sequencing, as capacity and permissions allow.'],
];
