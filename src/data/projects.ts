// Open research projects: real questions, each broken into bounded tasks.
// Every task says who can do it, what it takes, where its result goes and how it is credited.
// Rendered on /investigate/projects/; tool cards in the Workbench list the projects that use them.
// Keep claims to what is documented. Counts that change (observations, species) are not copied here:
// link to the live source instead.
import { adoptHref, sendTreeHref, suggestEmail } from './provisionalTaxonomist';
import ny02 from './cases/panaeolus-ny02.json';

export type TaskLevel = 'Start here' | 'Some experience' | 'Experienced';
export type ProjectTask = {
  title: string;
  level: TaskLevel;
  /** Rough time for one round of the task. */
  time: string;
  /** Who may do it. Surveys under permit limit collecting to designated contributors. */
  openTo: string;
  /** Why the task matters, in one or two sentences: purpose before procedure. */
  why: string;
  /** What to do, briefly; the linked guide or tool has the detail. */
  how: string;
  links: [label: string, href: string][];
  /** Where the result ends up, so it outlasts the person who made it. */
  output: string;
  credit: string;
};
export type Project = {
  id: string;
  title: string;
  kind: 'Provisional code' | 'Park survey';
  status: string;
  question: string;
  context: string;
  /** Main page for the project (a case page, an iNaturalist project or observation). */
  home: [label: string, href: string];
  /** Workbench tool ids the tasks use; the tool cards link back here. */
  tools: string[];
  tasks: ProjectTask[];
};

const contact = `mailto:${suggestEmail}`;
const identify = (projectId: number) => `https://www.inaturalist.org/observations/identify?project_id=${projectId}&quality_grade=needs_id`;
const report = (projectId: number, title: string) => `/investigate/survey-report/?project_id=${projectId}&project=${encodeURIComponent(title)}`;

const surveyTasks = (projectId: number, title: string, rules: string): ProjectTask[] => [
  {
    title: 'Help identify the survey’s unresolved records',
    level: 'Start here', time: '15 minutes or more', openTo: 'Anyone with an iNaturalist account',
    why: 'Many of the survey’s observations still need identifications. Every careful identification moves a record toward being usable in the park’s checklist.',
    how: 'Open the records that need an ID and add one only where you can stand behind it; “Fungi” or a genus is a real contribution when that is as far as the photos go.',
    links: [['Records that need an ID', identify(projectId)], ['How to add IDs you can stand behind', '/investigate/field/identifying/']],
    output: 'Identifications on the survey’s iNaturalist records', credit: 'Your name on each identification in iNaturalist',
  },
  {
    title: 'Observe in the park, without collecting',
    level: 'Start here', time: 'One visit', openTo: 'Anyone; collecting is not allowed without a permit',
    why: 'The survey’s project shows designated contributors only, but observations from the wider iNaturalist community can be used in supplementary assessments of the park.',
    how: `Photograph fungi where they grow, including the underside and what they grow on, and post them to iNaturalist. ${rules}`,
    links: [['Photograph and document a mushroom', '/investigate/field/photography/#shots']],
    output: 'Your iNaturalist observations from the park', credit: 'Your name on your observations',
  },
  {
    title: 'Build the survey report yourself',
    level: 'Some experience', time: '15–30 minutes', openTo: 'Anyone',
    why: 'Anyone can check how complete the inventory is, what has been sequenced and when species fruit, straight from the public records.',
    how: 'Open the Survey Report with this project already chosen, pick a date range, and read the completeness estimate together with its stated limits.',
    links: [['Open this survey in the Survey Report', report(projectId, title)], ['What a report can and can’t say', '/investigate/observations-to-decisions/']],
    output: 'A report you can share; tell us if something looks wrong', credit: 'Acknowledged in survey reports when your check changes them',
  },
  {
    title: 'Join the field team',
    level: 'Experienced', time: 'Repeat visits through a season', openTo: 'By arrangement, under the survey’s collecting permit',
    why: 'Vouchered, sequenced collections are the survey’s strongest evidence, and they can only be made by designated contributors.',
    how: 'Get in touch about joining. Contributors document, voucher and dry collections to the Field Research Toolkit standard.',
    links: [['Get in touch', contact], ['Field Research Toolkit', '/investigate/field/']],
    output: 'Vouchered observations in the survey project; selected collections sequenced', credit: 'Listed as a survey contributor',
  },
];

export const projects: Project[] = [
  {
    id: 'russula-que01',
    title: 'Russula sp. ‘QUE01’',
    kind: 'Provisional code',
    status: 'Open. Nearest relatives not yet analysed.',
    question: 'Is ‘QUE01’ an existing Russula species that was never sequenced, a distinct lineage, or more than one species?',
    context: 'Many sequenced collections share this code, mostly from eastern North America, but some of the characters that separate Russula species are almost never written down.',
    home: ['Case page', '/investigate/provisional-taxonomist/cases/russula-que01/'],
    tools: ['pt-guide', 'provisional-finder', 'its-comparison'],
    tasks: [
      {
        title: 'Add missing characters to your ‘QUE01’ records',
        level: 'Start here', time: '20 minutes', openTo: 'Anyone who has collected ‘QUE01’',
        why: 'Spore print, host trees, substrate and odor are among the least-recorded characters for this code, and the people who collected it are the only ones who can add them.',
        how: 'Add what you remember to your observations’ notes: what it grew on, the trees within about 10 meters, odor. Never taste an unidentified fungus.',
        links: [['What is missing, with counts', '/investigate/provisional-taxonomist/cases/russula-que01/#missing']],
        output: 'Notes on your iNaturalist observations, counted at the next case snapshot', credit: 'Case page credits everyone whose records it uses',
      },
      {
        title: 'Record the gaps on every Russula you collect',
        level: 'Some experience', time: 'A few minutes per collection', openTo: 'Anyone collecting where it is permitted',
        why: '‘QUE01’ can only be recognized by its sequence, so the useful habit is to record these characters on every Russula you collect.',
        how: 'Take a spore print on white paper beside a white reference, note the trees and the substrate, and keep a dried voucher numbered on the observation.',
        links: [['If you find it this season', '/investigate/provisional-taxonomist/cases/russula-que01/#help'], ['Genus notes for Russula', '/investigate/field/genus-notes/']],
        output: 'Observation notes and a voucher number on iNaturalist', credit: 'Case page credits',
      },
      {
        title: 'Work out the nearest named relatives',
        level: 'Some experience', time: 'About 45 minutes', openTo: 'Anyone',
        why: 'This is the case’s first open job: until the nearest named species are known, no candidate name can be checked.',
        how: 'Build a tree from several ‘QUE01’ observations, note the nearest named species and its support value, and send us the tree. We run the ITS comparison and post the result.',
        links: [['The open job', '/investigate/provisional-taxonomist/cases/russula-que01/#relatives'], ['Beginner guide, step 3', '/investigate/provisional-taxonomist/guide/#step-3'], ['Send your tree', sendTreeHref('Russula sp. \'QUE01\'')]],
        output: 'A table of names, distances and the basis for each conclusion on the case page', credit: 'Named in the case changelog',
      },
      {
        title: 'Adopt the code for a season',
        level: 'Some experience', time: 'A season', openTo: 'Anyone, alone or with a group',
        why: 'A code makes progress when someone keeps coming back to it.',
        how: 'Tell us what you plan to work on; the adoption is listed on the case page.',
        links: [['Adopt by email', adoptHref]],
        output: 'An adoption listed on the case page, and a report back at the end', credit: 'Listed on the case page',
      },
    ],
  },
  {
    id: 'panaeolus-ny02',
    title: 'Panaeolus sp. ‘NY02’',
    kind: 'Provisional code',
    status: `${ny02.sequenced} sequenced collections from ${ny02.observers} collectors in ${ny02.regions.length} states or provinces, including one from Northeast Ohio (data pulled ${ny02.pulledAt}). No case page yet.`,
    question: 'Is ‘NY02’ a described Panaeolus species with no public sequence, a lineage not yet described, or part of a known species?',
    context: `The collections are spread across the country and ${ny02.genbank.length} of them have GenBank accessions, but in a keyword screen of their notes none mentions what the mushroom grew on, and only ${ny02.voucherRecorded} record a voucher.`,
    home: ['All ‘NY02’ records on iNaturalist', ny02.searchUrl],
    tools: ['provisional-finder', 'its-comparison', 'collection-check'],
    tasks: [
      {
        title: 'Record what your Panaeolus grew on',
        level: 'Start here', time: 'A few minutes per find', openTo: 'Anyone',
        why: 'A keyword screen finds no ‘NY02’ record whose notes say what it grew on, and Panaeolus species differ in whether they grow on dung, grass, mulch or wood chips. Any Panaeolus you record could later be sequenced as ‘NY02’.',
        how: 'Photograph the cap, gills and stem where it grew, and write in the notes what it was growing on and in.',
        links: [['Photograph and document a mushroom', '/investigate/field/photography/#shots']],
        output: 'Notes on your iNaturalist observations', credit: 'Your name on your observations',
      },
      {
        title: 'Voucher and sequence Panaeolus collections',
        level: 'Some experience', time: 'Per collection, plus sequencing time', openTo: 'Collectors where collecting is permitted',
        why: 'Only a sequence shows whether a collection is ‘NY02’, and only a kept voucher lets anyone examine it later.',
        how: 'Dry a numbered voucher, record it on the observation, and send tissue through a sequencing program. Then check that nothing stalled between the woods and GenBank.',
        links: [['From the woods to GenBank', '/investigate/field/start-to-finish/'], ['Collection Check', '/investigate/collection-check/']],
        output: 'Sequenced, vouchered observations carrying the code', credit: 'Credited on the case page when one is written',
      },
      {
        title: 'Find the nearest named Panaeolus',
        level: 'Experienced', time: '1–2 hours', openTo: 'Anyone',
        why: 'If ‘NY02’ falls inside a named species, the question may already be answered; if not, the nearest named species are the ones whose descriptions need checking.',
        how: 'Start from the tree already built for the Ohio collection, add other ‘NY02’ sequences and named Panaeolus, preferring type sequences, and note the nearest named species and its support value. Send us the tree; we run the ITS comparison.',
        links: [['Existing tree for the Ohio collection', 'https://dikarya.us/job/5hk4/view'], ['Beginner guide, step 3', '/investigate/provisional-taxonomist/guide/#step-3'], ['Send your tree', sendTreeHref('Panaeolus sp. \'NY02\'')]],
        output: 'A dated note of the nearest named species and the evidence', credit: 'Credited on the case page when one is written',
      },
      {
        title: 'Adopt the code for a season',
        level: 'Some experience', time: 'A season', openTo: 'Anyone, alone or with a group',
        why: 'A code makes progress when someone keeps coming back to it.',
        how: 'Tell us what you plan to work on, and we will list the adoption with the project.',
        links: [['Adopt by email', adoptHref]],
        output: 'An adoption listed with the project, and a report back at the end', credit: 'Listed with the project',
      },
    ],
  },
  {
    id: 'cvnp-survey',
    title: 'Cuyahoga Valley National Park fungal survey',
    kind: 'Park survey',
    status: 'Ongoing. Permitted long-term survey.',
    question: 'Which fungi live in the park, when do they fruit, and which records are backed by a specimen or a DNA sequence?',
    context: 'A long-term baseline of the park’s fungi, combining photographs, habitat notes, vouchers and DNA barcodes, with sequenced records reported separately.',
    home: ['iNaturalist project', 'https://www.inaturalist.org/projects/neo-myco-cuyahoga-valley-national-park-fungal-biodiversity-survey'],
    tools: ['survey-report', 'coverage-check', 'plate-tagger', 'collection-check'],
    tasks: surveyTasks(318737, 'NEO Myco — Cuyahoga Valley National Park Fungal Biodiversity Survey', 'Follow the National Park Service’s rules for the park.'),
  },
  {
    id: 'hinckley-survey',
    title: 'Hinckley Reservation fungal survey',
    kind: 'Park survey',
    status: 'Ongoing. MycoGeeky’s permitted survey, started in 2026.',
    question: 'What fungi live at Hinckley Reservation, and what do repeat records show as its water conditions change?',
    context: 'Lake drainage for dam repairs changed local water conditions at this Cleveland Metroparks reservation. Repeated records can reveal patterns; establishing their causes takes further evidence. The survey could become part of NEO Myco’s work if the park agrees.',
    // By number, so renaming the project on iNaturalist can't break the link.
    home: ['iNaturalist project', 'https://www.inaturalist.org/projects/318728'],
    tools: ['survey-report', 'coverage-check', 'plate-tagger', 'collection-check'],
    // No open call for field team members here for now (Dec 2026).
    tasks: surveyTasks(318728, 'MycoGeeky’s Hinckley Reservation Fungal Biodiversity Survey', 'Follow Cleveland Metroparks’ rules.').filter(t => t.title !== 'Join the field team'),
  },
];

/** Projects that use a tool, for the "Used in" line on its Workbench card. */
export const projectsUsing = (toolId: string) => projects.filter((p) => p.tools.includes(toolId));
