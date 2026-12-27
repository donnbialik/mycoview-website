// People featured on /neo-myco/#people. DRAFT: each person approves their own text and photo before this goes live.
export interface OhioMycologist { name: string; role: string; body: string[]; links: [label: string, href: string][]; photo?: string; photoAlt?: string }
export const people: OhioMycologist[] = [
  {
    name: 'Django Grootmyers',
    role: 'From Columbus. Now at the University of Tennessee, Knoxville.',
    body: [
      'Django founded the Ohio Mycoflora Project in 2017 to document the state’s fungi with DNA barcodes, then wrote the 2021 inventory.',
      'In October 2019 he collected a fungus from a rotting log in Licking County. In 2026 it was published as <i>Pholiobasidion senex</i>: a new species in a new genus, so far known only from that one Ohio site.',
    ],
    links: [['The 2026 paper', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13444229/'], ['Django on iNaturalist', 'https://www.inaturalist.org/people/374372']],
  },
  {
    name: 'Crystal Davidson',
    role: 'Ohio Mushroom Society. Cincinnati area.',
    body: [
      'Crystal copied pages out of a library mushroom guide in high school. About twenty years later a morel hunt brought her back. She has since served on the Ohio Mushroom Society board, led forays and helped run mushroom ID groups with hundreds of thousands of members.',
      'She helped collect for Django’s inventory, and her own iNaturalist record covers more than 700 species.',
    ],
    links: [['A 2023 profile', 'https://beechmontstories.com/secrets-of-the-forest-floor-into-the-woods-with-a-local-mushroom-enthusiast/'], ['Crystal on iNaturalist', 'https://www.inaturalist.org/people/squirrely']],
  },
];
