import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { env } from '../config/index.js';
import { User, LexiconTerm, SampleRequest, AppSetting, Brief } from '../models/index.js';

const terms = [
  ['modern', 'style', 'medium'], ['simple', 'style', 'medium'], ['clean', 'style', 'medium'], ['professional', 'style', 'medium'],
  ['user-friendly', 'style', 'medium'], ['easy', 'style', 'low'], ['attractive', 'style', 'medium'], ['nice', 'style', 'low'],
  ['quickly', 'time', 'high'], ['asap', 'time', 'high'], ['soon', 'time', 'high'], ['urgent', 'time', 'high'],
  ['some', 'quantity', 'low'], ['a few', 'quantity', 'low'], ['many', 'quantity', 'low'], ['basic', 'scope', 'medium'],
  ['etc', 'scope', 'medium'], ['scalable', 'scope', 'medium'], ['awesome', 'style', 'low'],
];

const samples = [
  ['Modern website, quickly', 'Web', 'Build a modern website quickly'],
  ['Clothing e-commerce store', 'E-commerce', "I need a modern e-commerce website for my clothing brand. It should have product listings, payment integration and a clean design. I'd like it live by the end of next month."],
  ['Mobile app idea', 'Mobile', "We want an app like Uber but for dog walkers. It should be simple and easy to use. Budget is around 3000 dollars. Needs to work on iPhone and Android."],
  ['Restaurant landing page', 'Web', 'Hi, can you make a website for my restaurant? Customers should see the menu and book a table. Make it look professional, we have our logo already. Need it soon.'],
  ['Internal dashboard', 'Dashboard', 'Our sales team needs a dashboard to track monthly revenue by region. It should pull from our Salesforce data and be scalable. Delivery in 6 weeks, budget 8k.'],
  ['Vague redesign', 'Design', 'Our site looks old. Please redesign it asap and make it awesome.'],
  [
    'One-page vs separate gallery (Contradiction)',
    'Web',
    'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.',
  ],
  [
    'Bakery website email thread',
    'Web',
    `From: Client\nDate: 2 Dec 2026\nI want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.\n\nFrom: Client\nDate: 5 Dec 2026\nActually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.`,
  ],
];

await mongoose.connect(env.mongoUri);
await AppSetting.findOneAndUpdate({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true });
for (const [term, category, risk] of terms) await LexiconTerm.updateOne({ term }, { $setOnInsert: { term, category, risk, isActive: true } }, { upsert: true });
for (const [title, category, text] of samples) await SampleRequest.updateOne({ title }, { $setOnInsert: { title, category, text, isActive: true } }, { upsert: true });

if (env.seedAdminEmail && env.seedAdminPassword) {
  const email = env.seedAdminEmail.toLowerCase();
  if (!(await User.exists({ email }))) {
    await User.create({ name: 'Admin', email, role: 'admin', passwordHash: await bcrypt.hash(env.seedAdminPassword, 12) });
    console.log(`Admin created: ${email}`);
  } else console.log('Admin already exists');
}

if (env.seedDemoEmail && env.seedDemoPassword) {
  const demoEmail = env.seedDemoEmail.toLowerCase().trim();
  let demoUser = await User.findOne({ email: demoEmail });
  if (demoUser) {
    if (!demoUser.isDemo) {
      console.error(`Refusing to overwrite non-demo user with demo email: ${demoEmail}`);
      await mongoose.disconnect();
      process.exit(1);
    }
    demoUser.passwordHash = await bcrypt.hash(env.seedDemoPassword, 12);
    demoUser.role = 'admin';
    demoUser.isActive = true;
    await demoUser.save();
    console.log(`Demo admin password updated: ${demoEmail}`);
  } else {
    demoUser = await User.create({
      name: 'Demo Judge',
      email: demoEmail,
      role: 'admin',
      isDemo: true,
      passwordHash: await bcrypt.hash(env.seedDemoPassword, 12),
    });
    console.log(`Demo admin created: ${demoEmail}`);
  }

  const demoExamples = [
    {
      title: '[Example] Bakery website (Email thread & Contradiction)',
      requestText:
        'From: Client\nDate: 2 Dec 2026\nI want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.\n\nFrom: Client\nDate: 5 Dec 2026\nActually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.',
      messages: [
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
      ],
      fields: [
        { key: 'deliverable', status: 'unclear', value: 'Bakery website', evidence: [{ messageId: 'm1', quote: 'a simple one-page site for my bakery', start: 7, end: 43 }], history: [], vagueTerms: ['simple'] },
        { key: 'style', status: 'unclear', value: 'Simple', evidence: [{ messageId: 'm1', quote: 'simple one-page site', start: 9, end: 29 }], history: [], vagueTerms: ['simple'] },
        { key: 'deadline', status: 'confirmed', value: '30 January 2027', evidence: [{ messageId: 'm2', quote: 'make the launch 30 January 2027', start: 9, end: 39 }], history: [{ value: '15 January 2027', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027', start: 130, end: 155 }] }], vagueTerms: [] },
        { key: 'pages', status: 'unclear', value: 'One-page site, shop, blog, separate gallery page', evidence: [{ messageId: 'm1', quote: 'a simple one-page site for my bakery', start: 7, end: 43 }, { messageId: 'm1', quote: 'a separate gallery page', start: 105, end: 128 }], history: [], vagueTerms: [] },
        { key: 'features', status: 'confirmed', value: 'Shop, blog, customer login, table booking, Razorpay payments', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking', start: 54, end: 99 }, { messageId: 'm2', quote: 'Payments through Razorpay', start: 41, end: 66 }], history: [], vagueTerms: [] },
        { key: 'content', status: 'confirmed', value: 'Freelancer provides all photos', evidence: [{ messageId: 'm2', quote: 'you should provide all the photos', start: 73, end: 106 }], history: [{ value: 'Client sends photos', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'We will send the photos', start: 157, end: 180 }] }], vagueTerms: [] },
        { key: 'responsibilities', status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
        { key: 'done', status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
      ],
      conflicts: [
        {
          id: 'c1',
          fieldKeys: ['deliverable', 'pages'],
          explanation: 'The request mentions a one-page site while also listing a separate gallery page.',
          a: { messageId: 'm1', quote: 'a simple one-page site for my bakery', start: 7, end: 43 },
          b: { messageId: 'm1', quote: 'a separate gallery page', start: 105, end: 128 },
          question: 'Should this be a single one-page site with sections, or a multi-page website with separate pages?',
          status: 'open',
          decidedByUser: false,
        },
      ],
      questions: [
        { key: 'done', text: 'What needs to be working and signed off for you to consider this project complete?', reason: 'Definition of Done is not mentioned in the request.', score: 0.9, risk: 'high', resolved: false },
        { key: 'pages', text: 'Should this be a single one-page site with sections, or a multi-page website with separate pages?', reason: 'The request mentions a one-page site while also listing a separate gallery page.', score: 0.48, risk: 'low', resolved: false },
        { key: 'responsibilities', text: 'Who will handle hosting, domain setup, and ongoing maintenance after launch?', reason: 'Responsibilities is not mentioned in the request.', score: 0.6, risk: 'medium', resolved: false },
      ],
      counts: { confirmed: 3, unclear: 3, missing: 2 },
      model: 'seeded-example',
    },
    {
      title: '[Example] Restaurant landing page (Simple request)',
      requestText: 'Hi, can you make a website for my restaurant? Customers should see the menu and book a table. Make it look professional, we have our logo already. Need it soon.',
      messages: [
        { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text: 'Hi, can you make a website for my restaurant? Customers should see the menu and book a table. Make it look professional, we have our logo already. Need it soon.' },
      ],
      fields: [
        { key: 'deliverable', status: 'confirmed', value: 'Restaurant website', evidence: [{ messageId: 'm1', quote: 'make a website for my restaurant', start: 12, end: 44 }], history: [], vagueTerms: [] },
        { key: 'style', status: 'unclear', value: 'Professional', evidence: [{ messageId: 'm1', quote: 'Make it look professional', start: 95, end: 120 }], history: [], vagueTerms: ['professional'] },
        { key: 'deadline', status: 'unclear', value: 'Soon', evidence: [{ messageId: 'm1', quote: 'Need it soon', start: 149, end: 161 }], history: [], vagueTerms: ['soon'] },
        { key: 'pages', status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
        { key: 'features', status: 'confirmed', value: 'Menu display and table booking', evidence: [{ messageId: 'm1', quote: 'see the menu and book a table', start: 64, end: 93 }], history: [], vagueTerms: [] },
        { key: 'content', status: 'unclear', value: 'Client has logo; other copy/photos not specified', evidence: [{ messageId: 'm1', quote: 'we have our logo already', start: 122, end: 146 }], history: [], vagueTerms: [] },
        { key: 'responsibilities', status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
        { key: 'done', status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
      ],
      conflicts: [],
      questions: [
        { key: 'done', text: 'How will we verify the menu and table booking are ready for launch?', reason: 'Definition of Done is not mentioned.', score: 0.9, risk: 'high', resolved: false },
        { key: 'deadline', text: 'What exact calendar date do you need this delivered by?', reason: '"Soon" is not a calendar date.', score: 0.72, risk: 'medium', resolved: false },
        { key: 'pages', text: 'Which pages or sections do you need (e.g. Home, Menu, Reservations, Contact)?', reason: 'Pages is not mentioned.', score: 0.6, risk: 'medium', resolved: false },
      ],
      counts: { confirmed: 2, unclear: 3, missing: 3 },
      model: 'seeded-example',
    },
  ];
  for (const ex of demoExamples) {
    await Brief.updateOne({ userId: demoUser._id, title: ex.title }, { $setOnInsert: { userId: demoUser._id, ...ex } }, { upsert: true });
  }
}
console.log('Seed complete');
await mongoose.disconnect();
