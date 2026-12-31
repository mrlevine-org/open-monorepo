// What the App Store page says (#1339). Mr. Levine approves a change before it ships.
export const words = {
  subtitle: "One text a day, nothing slips", // 30 characters at most
  promotionalText: "One text a day with what's coming up, so nothing slips your mind.", // 170
  keywords: "reminder,planner,homework,assignments,school,college,student,deadline,todo,schedule,calendar,adhd", // 100
  supportUrl: "https://www.mytextmate.com",
  marketingUrl: "https://www.mytextmate.com",
  copyright: "2026 Lazy Texts, LLC",
  description: `Get one text a day with what's coming up, so nothing slips your mind.

CONNECT
Pick your school to bring in your Canvas deadlines. Add a calendar link for practices, work or anything else.

ADD
Type in appointments, birthdays, bills and to-dos, once or repeating. Or text them in, like "dentist tues 3pm".

CHOOSE
Pick when your text comes, which days, how far ahead it looks, and how it greets you.

PREVIEW
See your next text before it comes, and check things off as you finish them.

RELAX
You don't have to remember to open an app. The text comes to you.

For US phone numbers. Message and data rates may apply. Text STOP any time to stop.

Terms: https://www.mytextmate.com/legal/terms
Privacy: https://www.mytextmate.com/legal/privacy`,
  whatsNew: `A whole new MyTextMate, with the look you know:
- Add events that repeat
- Connect calendar links for practices, work and more
- Check things off as you finish them
- Delete your account any time, right in the app`,
};

// For Apple's reviewer, who signs in with the demo account (src/signIn.ts): its number and code are a secret.
export const notes = (phone, code) => `MyTextMate texts people one list a day of what's coming up. People sign in with a code by text, so here is a demo account that needs no text:

1. On the Log In screen, enter ${phone} and tap Verify. No text is sent.
2. Enter the code ${code}.

The demo account never gets texts. To see what a text looks like, tap Home, then Preview. Add an event under Home, then Events.
To delete an account: Account, then Profile, then Delete Account.
Connecting a school opens that school's own Canvas login, which needs a student account there. Everything else works without it.
The app is free today, and nothing is sold in it. The Subscription tab says so. A few people still have a subscription from the old version, which they can cancel in their iPhone's Settings. We plan to add a paid plan later. When we do, we will first send an update that uses In-App Purchase for your review.`;

// Apple's age questions, answered for what's in the app. Change one here when the app changes.
export const ageRating = {
  advertising: false,
  ageAssurance: false,
  datingAndRelationships: false,
  gunsOrOtherWeapons: "NONE",
  healthOrWellnessTopics: false,
  messagingAndChat: false, // between people; texts with MyTextMate aren't in the app
  parentalControls: false,
  sharedLocation: false,
  socialMedia: false,
  userGeneratedContent: false, // shown to others; what someone adds is only on their own list
};
