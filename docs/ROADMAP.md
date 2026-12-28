# BriefReady Roadmap

1. **Measure AI accuracy and speed**
   - **Who it helps:** all users, who need to trust the statuses. One tester also said that loading takes time.
   - **What it needs:** people add the correct answers in `server/eval/dataset.json`, then we run `server/eval/run.js` and record the accuracy and waiting time.

2. **Timed tests with working freelancers**
   - **Who it helps:** freelancers and small agencies.
   - **What it needs:** 5 to 10 freelancers who use their own client messages while we watch and time them. Our first test had 9 people, but the times were self-reported.

3. **Shareable brief link**
   - **Who it helps:** freelancers who want the client to see and approve the brief.
   - **What it needs:** a secret link for each brief, a read-only page, and a way to turn the link off.

4. **Project templates**
   - **Who it helps:** freelancers who do similar work often, such as online shops or restaurant websites.
   - **What it needs:** different field weights and starting questions for each project type.

5. **File upload**
   - **Who it helps:** teams whose clients send PDF or Word documents.
   - **What it needs:** safe text extraction, a size limit, and quotes that point to a page.
