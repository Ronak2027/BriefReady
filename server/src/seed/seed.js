import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { env } from '../config/index.js';
import { User, LexiconTerm, SampleRequest, AppSetting } from '../models/index.js';
import { seedDemoExamples } from './examples.js';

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

  await seedDemoExamples(demoUser);
}
console.log('Seed complete');
await mongoose.disconnect();
