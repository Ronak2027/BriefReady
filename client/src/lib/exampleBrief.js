export const FALLBACK_SAMPLES = [
  {
    id: 'sample-simple',
    title: 'Simple request: Restaurant website',
    text: 'Hi, can you make a website for my restaurant? Customers should see the menu and book a table. Make it look professional, we have our logo already. Need it soon.',
  },
  {
    id: 'sample-contradiction',
    title: 'Contradiction: One-page vs separate gallery',
    text: 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.',
  },
  {
    id: 'sample-thread',
    title: 'Email thread: Bakery website updates',
    text: 'From: Client\nDate: 2 Dec 2026\nI want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.\n\nFrom: Client\nDate: 5 Dec 2026\nActually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.',
  },
];

export const SAMPLE_REPLY = 'Please make it a multi-page website, not one page. Use Stripe for payments. Launch on 20 February 2027.';

const EX_MSGS = [
  {
    id: 'm1',
    order: 0,
    sender: 'Client',
    role: 'client',
    sentAt: '2 Dec 2026',
    kind: 'request',
    text: 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.',
  },
  {
    id: 'm2',
    order: 1,
    sender: 'Client',
    role: 'client',
    sentAt: '5 Dec 2026',
    kind: 'reply',
    text: 'Actually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.',
  },
];

const span = (messageId, quote) => {
  const m = EX_MSGS.find((x) => x.id === messageId);
  const start = m ? m.text.indexOf(quote) : -1;
  return start >= 0 ? { messageId, quote, start, end: start + quote.length } : { messageId, quote };
};

const evOnePage = span('m1', 'a simple one-page site for my bakery');
const evStyle = span('m1', 'simple one-page site');
const evLaunch1 = span('m1', 'Launch on 15 January 2027');
const evLaunch2 = span('m2', 'make the launch 30 January 2027');
const evGallery = span('m1', 'a separate gallery page');
const evFeatures1 = span('m1', 'a shop, a blog, customer login, table booking');
const evFeatures2 = span('m2', 'Payments through Razorpay');
const evContent1 = span('m1', 'We will send the photos');
const evContent2 = span('m2', 'you should provide all the photos');
const evVagueSimple = span('m1', 'simple');

export const EXAMPLE_RESULT = {
  id: null,
  isExample: true,
  title: 'Example Result: Bakery website (Sample — not your text)',
  requestText: EX_MSGS.map((m) => `From: ${m.sender}\nDate: ${m.sentAt}\n${m.text}`).join('\n\n'),
  messages: EX_MSGS,
  fields: [
    {
      key: 'deliverable',
      status: 'unclear',
      aiStatus: 'unclear',
      value: 'Bakery website',
      aiValue: 'Bakery website',
      quote: evOnePage.quote,
      start: evOnePage.start,
      end: evOnePage.end,
      evidence: [evOnePage],
      history: [],
      vagueTerms: ['simple'],
    },
    {
      key: 'style',
      status: 'unclear',
      aiStatus: 'unclear',
      value: 'Simple',
      aiValue: 'Simple',
      quote: evStyle.quote,
      start: evStyle.start,
      end: evStyle.end,
      evidence: [evStyle],
      history: [],
      vagueTerms: ['simple'],
    },
    {
      key: 'deadline',
      status: 'confirmed',
      aiStatus: 'confirmed',
      value: '30 January 2027',
      aiValue: '30 January 2027',
      quote: evLaunch2.quote,
      start: evLaunch2.start,
      end: evLaunch2.end,
      evidence: [evLaunch2],
      history: [{ value: '15 January 2027', status: 'confirmed', evidence: [evLaunch1] }],
      vagueTerms: [],
    },
    {
      key: 'pages',
      status: 'unclear',
      aiStatus: 'unclear',
      value: 'One-page site, shop, blog, separate gallery page',
      aiValue: 'One-page site, shop, blog, separate gallery page',
      quote: evOnePage.quote,
      start: evOnePage.start,
      end: evOnePage.end,
      evidence: [evOnePage, evGallery],
      history: [],
      vagueTerms: [],
    },
    {
      key: 'features',
      status: 'confirmed',
      aiStatus: 'confirmed',
      value: 'Shop, blog, customer login, table booking, Razorpay payments',
      aiValue: 'Shop, blog, customer login, table booking, Razorpay payments',
      quote: evFeatures1.quote,
      start: evFeatures1.start,
      end: evFeatures1.end,
      evidence: [evFeatures1, evFeatures2],
      history: [],
      vagueTerms: [],
    },
    {
      key: 'content',
      status: 'confirmed',
      aiStatus: 'confirmed',
      value: 'Freelancer provides all photos',
      aiValue: 'Freelancer provides all photos',
      quote: evContent2.quote,
      start: evContent2.start,
      end: evContent2.end,
      evidence: [evContent2],
      history: [{ value: 'Client sends photos', status: 'confirmed', evidence: [evContent1] }],
      vagueTerms: [],
    },
    { key: 'responsibilities', status: 'missing', aiStatus: 'missing', value: '', aiValue: '', quote: null, evidence: [], history: [], vagueTerms: [] },
    { key: 'done', status: 'missing', aiStatus: 'missing', value: '', aiValue: '', quote: null, evidence: [], history: [], vagueTerms: [] },
  ],
  conflicts: [
    {
      id: 'c1',
      fieldKeys: ['deliverable', 'pages'],
      explanation: 'The request mentions a one-page site while also listing a separate gallery page.',
      a: evOnePage,
      b: evGallery,
      question: 'Should this be a single one-page site with sections, or a multi-page website with separate pages?',
      status: 'open',
      decidedByUser: false,
    },
  ],
  questions: [
    { key: 'done', text: 'What needs to be working and signed off for you to consider this project complete?', reason: 'Definition of Done is not mentioned in the request.', score: 0.9, risk: 'high', resolved: false },
    { key: 'responsibilities', text: 'Who will handle hosting, domain setup, and ongoing maintenance after launch?', reason: 'Responsibilities is not mentioned in the request.', score: 0.6, risk: 'medium', resolved: false },
    { key: 'pages', text: 'Should this be a single one-page site with sections, or a multi-page website with separate pages?', reason: 'The request mentions a one-page site while also listing a separate gallery page.', score: 0.48, risk: 'low', resolved: false },
  ],
  answeredQuestions: [],
  vagueSpans: [],
  vagueSpansByMsg: { m1: [{ start: evVagueSimple.start, end: evVagueSimple.end, term: 'simple', category: 'style', risk: 'medium' }] },
  model: 'example',
  createdAt: new Date().toISOString(),
};
