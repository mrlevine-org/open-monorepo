# MyTextMate Security and Privacy Program

Lazy Texts, LLC (d/b/a MyTextMate). Owner: Charlie Levine, Founder. Adopted: November 4, 2026. Reviewed every year,
and whenever the service changes in a way that affects students' data.

This is our own account of our practices. No outside reviewer has checked it yet.

This program describes how MyTextMate protects students' data: what we collect, who can reach it, how changes are
made, and what happens when something goes wrong. It follows the NIST Cybersecurity Framework 2.0, the NIST Privacy
Framework, and the NIST AI Risk Management Framework (the mapping is at the end).

## 1. Roles

The founder holds every role below and is the contact for each. Any future team member is assigned roles in writing.

| Role | Responsible for |
|---|---|
| Security officer | This program, access reviews, vendor reviews, incident response |
| Privacy officer (and data protection officer) | Privacy practices, student and school requests, privacy complaints |
| Change approver | Every change to the service, its settings, firewall rules and DNS |
| Incident lead | Leading the response to any security or privacy incident, around the clock |

## 2. What we collect and why

MyTextMate collects only what it needs to send each student their reminders.

| Data | Why | Kept |
|---|---|---|
| Phone number | To text the student | While the account is in use; see Retention |
| First name (optional) | To greet the student | Same |
| Settings (list time, days ahead, hidden classes) | To send the list the student asked for | Same |
| Reminders the student texts or adds in the app | To remind them | Deleted as each one passes, or when done (checked off in the app: that night) |
| Canvas assignments, if the student connects Canvas | To list upcoming deadlines | Refreshed from Canvas daily; removed when they pass |
| Canvas login tokens | To read the student's own Canvas planner | Encrypted; deleted with the account |
| Calendar links and their events, if the person adds one | To list upcoming events | The link is encrypted, and deleted with the calendar or the account; events are refreshed daily and removed when they pass |
| Messages in and out | To deliver the service, support students, and find and fix the service's mistakes | Wording deleted after 30 days |
| Sign-in codes for the app | To check that a phone number is the person's own | Only scrambled (SHA-256); deleted after a day |
| Which phones are signed in to the app | To keep the person signed in | Until they sign out, or 90 days unused |
| What someone puts in while setting up, before giving their number | To show them their own list first | A day, unless they give their number |
| Whether someone subscribes, and Stripe's ID for them (once subscriptions start) | To know who has paid; the card and receipts stay with Stripe | While the account is in use |
| What a college's staff enter to join: the college, its headcount and steps, and the signer's name and work email | To give its price, and sign and keep the agreement | While the college is a customer, then as long as its records are required; an unsigned quote, 2 years |
| A scrambled code for the internet address that started a college's quote, never the address | To stop one person from starting many | A day |
| Web request logs (Canvas connection pages) | Security and troubleshooting | Cloudflare's log retention |

A student can delete their whole account in the app, at once. After STOP, only the number is kept, so it's never texted
again. Nothing is sold, shared for advertising, or combined with data from other sources. The full list of stored fields is
the database schema (`migrations/`).

## 3. Information security policy

- **Least privilege.** Students reach only their own data, identified by their phone number. Each tool and service has
  its own limited-access credentials, granted for a specific need.
- **Strong sign-in.** Every administrative account (hosting, SMS carrier, code hosting, payments, domains) uses
  multifactor authentication.
- **Encryption.** TLS for all data in transit. Data at rest is encrypted by the hosting provider (AES-256-GCM), and
  Canvas tokens are encrypted again by the application (AES-GCM). One-time links, sign-in codes and
  sign-ins are stored only as SHA-256 hashes.
- **Secrets.** Credentials live in the hosting provider's encrypted secret store and in a private folder on the
  founder's computer, never in code or chat.
- **Secure development.** Parameterized database queries, validated inputs, authenticated inbound requests, and
  students' own texts kept out of the code repository.
- **Work computers.** Full-disk encryption, automatic screen lock, automatic updates, kept in a locked home office.
- **Physical security.** All servers and data are in the hosting provider's data centers, under its SOC 2 Type II and
  ISO 27001 controls.

## 4. People

- Every hire is background-checked before their first day, signs a confidentiality agreement, reviews this program,
  and completes the training below before getting access.
- **Onboarding:** access is granted per role, each account with multifactor authentication.
- **Offboarding:** all access is removed on the last day, and any shared secret they knew is changed.
- **Training:** everyone with access completes security, student privacy, responsible-AI and accessibility training
  when they join and once a year.

## 5. Access review

Every quarter, the security officer reviews every administrative account and credential (hosting, SMS carrier, code
hosting, payments, domains, read-only reporting keys), removes anything no longer needed, and records the review in
version control.

## 6. Change management

Every change is:

1. **Planned**, with its impact on students and their data considered: privacy, fairness and whether it could
   mislead or harm a student (a privacy and ethics review).
2. **Tested** by the automated test suites for the area it touches.
3. **Approved** by the change approver.
4. **Released** by the written deploy procedure (database changes first and verified, then the application), away
   from the hours when daily lists go out.
5. **Checked** in production after release.

Firewall, DNS and hosting settings follow the same steps, and the hosting provider's audit log records each one.
Emergency changes follow the same steps as fast as the situation allows, and are recorded with their reason
afterwards. Every change is recorded in version control with its reason.

## 7. Patches and vulnerabilities

- The hosting provider patches the runtime. The application has no third-party runtime libraries; build tools are
  updated monthly.
- Critical security updates are applied within 7 days. Until then, the risk is reduced with a firewall rule, a
  setting, or by turning off the affected feature.
- Every month: an automated external vulnerability scan of the service, and a review of the hosting provider's security
  insights. Findings are fixed by severity, and results are shared with schools on request.
- Schools may run their own security testing at a mutually agreed time.

## 8. Vendors (subprocessors)

| Vendor | Purpose | Assurance |
|---|---|---|
| Cloudflare | Hosting, database, AI model, security | SOC 2 Type II, ISO 27001; Data Processing Addendum |
| Bandwidth | Text messaging | Its customer agreement |
| Stripe | Payments on the web, once subscriptions start | PCI DSS Level 1; its Data Processing Agreement |
| Instructure (Canvas) | The school's Canvas, through the school's developer key | The school's Canvas agreement and developer key terms |
| Anthropic (Claude) | The AI assistant the founder uses to review recent conversations and find and fix the service's mistakes | Its commercial terms |
| Google (Firebase) | The older MyTextMate system, holding some accounts' data until it's deleted | Google Cloud's terms and Data Processing Addendum |

Before adding a vendor that touches students' data, its security and privacy terms are reviewed. Every year, each
vendor's security reports are reviewed again and filed.

## 9. Incident response

1. **Detect:** errors, delivery failures and unusual activity are reviewed daily, and every report from a student,
   school or vendor is taken seriously.
2. **Contain:** stop the harm first (turn off a feature, rotate a credential, block traffic).
3. **Assess:** what happened, whose data, and how much.
4. **Notify:** affected schools within 72 hours of confirming an incident that affects their students' data, and
   students and authorities as the law requires (in Florida, within 30 days).
5. **Recover:** restore service and data (see Business continuity).
6. **Review:** write down the cause and what changes so it can't happen again, and update this program.

The incident lead responds around the clock. The privacy officer is part of every incident involving personal data.

## 10. Business continuity and disaster recovery

| If | Then | Back within |
|---|---|---|
| The hosting provider has an outage | It recovers on its own across its data centers; texts that couldn't send are retried for 3 hours | The provider's recovery |
| The SMS carrier refuses texts for a while | Texts are queued and retried every minute for 3 hours | Automatic |
| Data is damaged or deleted by mistake | Restore the database to any minute in the last 30 days | Under 1 hour |
| A credential is exposed | Rotate it (see Key management), review logs | Same day |
| The founder is unavailable | The service runs on its own: lists, reminders and replies need no one | Ongoing |

The recovery point is under 1 minute (point-in-time recovery). Every year, a restore is practiced on a copy of the
database and the result recorded.

## 11. Key management

- The application's encryption key is generated randomly (256 bits) and stored only in the hosting provider's
  encrypted secret store and in the founder's private secrets folder.
- It is replaced at once if it may have been exposed: a new key is generated, every stored token is re-encrypted with
  it, the secret is updated, and the old key is destroyed.
- Service credentials (SMS carrier, Canvas, hosting) are created per purpose, kept in the same places, and replaced
  when someone with access leaves or on any suspicion of exposure.

## 12. Privacy practices

- **Notice.** A public privacy notice explains what is collected, why, how long it's kept, and who processes it.
- **Choice.** Students sign up themselves, choose whether to connect Canvas, and can stop all texts any time by
  replying STOP.
- **Access and correction.** Students see and change their data by text (their list, hidden items, settings).
- **Deletion.** A student or school may ask for deletion by email to the privacy officer; it's done within 30 days.
- **Retention.** Message wording: 30 days, including copies in the AI assistant's session history (cleared on this
  computer after 30 days, and at Anthropic monthly). Past reminders and Canvas items: removed as they pass. Accounts with no
  texts in or lists out for 2 years: deleted, except an opted-out phone number, which is kept only so it is never
  texted again, as carriers require. At a contract's end, a school's data is returned on request and deleted within
  30 days.
- **Privacy by design.** Reports and analysis use counts. Recent conversations are read, with the help of the AI
  assistant listed under Vendors, only to find and fix the service's mistakes, and never copied into the code
  repository; their wording is deleted after 30 days.
- **Law enforcement.** Data is disclosed only under a valid warrant or subpoena, and the school is told unless the law
  forbids it.
- **Complaints.** Privacy questions and complaints go to the privacy officer, are answered within 10 business days,
  and are recorded.
- **Privacy impact.** Every new feature that touches personal data gets a privacy review before release (section 6),
  and this program's data inventory (section 2) is the service's privacy impact assessment, reviewed every year.
- **Automated processing.** The AI's work is validated by a test suite before every change and measured on real texts
  at every product review; students see every action in the reply and can correct it.

## 13. AI risk management

MyTextMate uses AI models on Cloudflare Workers AI (DeepSeek V4.1 Flash first, with gpt-oss-120b as backup) to turn
each text a student sends into actions on their own reminder list.

| Risk | How it's managed |
|---|---|
| The AI misreads a text | Every reply shows what was done, so the student can correct it; accuracy is measured on real texts at every product review; every real miss becomes a permanent test case |
| The AI acts beyond its job | It has no tools, plugins or internet access, sees only the texting student's own data, and can only return actions from a small fixed set, which code checks before saving |
| Students' data is kept or trained on | Cloudflare commits to zero data retention and no training for Workers AI |
| The model or its provider changes | Any change to the model or its instructions must pass the AI test suite first |
| The AI misbehaves during an incident | It can be turned off within minutes by a release; lists, reminders and keywords keep working without it |

These practices follow the NIST AI Risk Management Framework: Govern (this program and its owner), Map (the table
above), Measure (accuracy and the test suite), Manage (fixes, test cases and the off switch). A public summary is
posted on MyTextMate's website.

## 14. Internal review

Every quarter, the security officer re-runs the HECVAT self-assessment (`npm run hecvat`), completes the access review,
and checks this program against how the service actually works. Each review is recorded in version control.

## 15. Roadmap (next 2 years)

- More schools on MyTextMate, starting with Florida universities.
- More ways in: calendar feeds, more learning systems, and photos of a syllabus.
- More control for schools and students: settings by text and simple web pages.
- Security: yearly third-party review once the service grows, and publishing the code as open source after a full
  security review.

## 16. Accessibility

Adopted November 6, 2026. MyTextMate's standard is WCAG 2.1 Level AA, which schools can make a term of their contract.
Its accessibility report (VPAT) describes how each criterion is met.

- **Reporting:** anyone can report an accessibility problem by email (charlie@mytextmate.com) or by texting
  MyTextMate. Every report is answered, and tracked in the roadmap until it's fixed.
- **Fixing:** reported problems are fixed within 30 days.
- **Verifying:** before a change to any web page goes live, it passes the checks the report lists: automated WCAG 2.1
  Level A and AA rules, keyboard use with a visible focus on every control, reflow at 320 pixels, 200% zoom and text
  spacing. Text messages stay plain text, which every phone's own accessibility features can read.
- **Lifecycle:** accessibility is part of every change to a page, from design to release, and the report is updated
  when a change affects it, and at least once a year.
- **Roadmap:** the report lists what's left to improve, each with a date.

## Framework mapping

| NIST CSF 2.0 | Sections |
|---|---|
| Govern | 1, 4, 8, 14 |
| Identify | 2, 8, 15 |
| Protect | 3, 5, 6, 11 |
| Detect | 7, 9 |
| Respond | 9 |
| Recover | 10 |

| NIST Privacy Framework | Sections |
|---|---|
| Identify-P | 2, 12 |
| Govern-P | 1, 12, 14 |
| Control-P | 12 |
| Communicate-P | 12 |
| Protect-P | 3, 11 |
