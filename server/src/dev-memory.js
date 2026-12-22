// Dev helper: runs the API against an in-memory MongoDB (use when Atlas is unreachable).
import { MongoMemoryServer } from 'mongodb-memory-server';
const mem = await MongoMemoryServer.create();
process.env.MONGODB_URI = mem.getUri('briefready');
console.log('In-memory MongoDB at', process.env.MONGODB_URI);
await import('./seed/seed.js');
await import('./server.js');
