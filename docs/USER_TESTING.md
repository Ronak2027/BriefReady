# User Testing Results

- **When:** 28 December 2026, on the live site
- **Who:** 9 people outside our team: 3 freelancers, 3 students and 3 people with jobs. They are people we know, not a random group.
- **How:** each person followed the steps below alone and answered a Google Form. All 9 allowed us to use their answers without their names.

## The test

1. Read an unclear client message: "Hi, I need a modern website for my cafe, quickly. It should have a menu, online booking and payments. Just one page, but with a separate gallery page. Launch soon."
2. Without any tool, write the questions you would ask this client.
3. Paste the same message into BriefReady as a guest and read the result.
4. Paste a client reply and update the brief.

## Results

| Tester | Work | Minutes by hand | Minutes with BriefReady | Finished without help | Useful questions |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Freelancer | 30 | 5 | Yes | 6 of 6 |
| 2 | Student | 50 | 8 | Yes | 7 of 7 |
| 3 | Freelancer | 45 | 10 | Yes | 7 of 7 |
| 4 | Job | 120 | 15 | Yes | 6 of 8 |
| 5 | Job | 150 | 40 | Yes | 7 of 7 |
| 6 | Student | Not answered | 20 | Yes | 5 of 5 |
| 7 | Job | 90 | 10 | Yes | 6 of 6 |
| 8 | Student | 150 | 25 | Yes | 5 of 5 |
| 9 | Freelancer | 90 | 15 | Yes | 4 of 7 |

**The times are the testers' own answers. We did not measure them,** and some may be estimates. We do not claim an exact time saving.

## What they liked

- The ranked questions: "Most useful thing as the question and the priority of the question was" (Tester 1)
- The contradiction check, named by Testers 2, 5, 6 and 7
- The clean screen and no need to sign up (Tester 5)
- It helps avoid misunderstandings between clients and developers (Tester 4. Tester 8 sent the same comment, so we count it once)

## What was confusing or bad

- "It take time to get load" (Tester 7)
- "it may take time to achieve at a bigger level" (Tester 5)
- The other 7 reported no problem.

## What we changed because of user testing

Before these 9 replies, one person tried an earlier version. He did not know what to do after the analysis, and he typed his own comment in the client reply box. In commit `1917e06` we:

- added a "What to do next" guide above the result
- rewrote the reply box text
- added a clear message, with an example, when a reply answers no question
- removed an empty last page when printing

The 9 replies came after this change. All 9 said they finished without help.

## Limits of this test

- 9 people is a small group, and we know them.
- Nobody watched the testers or timed them.
- All 9 used the same client message.

Next, we want to watch and time freelancers who use their own client messages.
