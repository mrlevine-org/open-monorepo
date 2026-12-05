# 0019. Site forms post to heyyy, which emails every field to the owner

Date: 2026-12-04. Decided by Mr. Levine (the #105 grill).

## Decision

- **heyyy's one Worker takes form posts for every site** (ADR 0005), so no site runs its own code. A form on a site posts to heyyy, not to a Worker of the site's own.
- **Submissions go to the owner's sign-in email.** There's no separate form address to set up.
- **Every field is emailed as sent:** a field's name is its label, the way 3sweetcrumbs' booking form works today. heyyy checks nothing a form doesn't check itself. Anything worked out on the page, like an order total, is sent as a field.
- **Spam:** a hidden trap field that people never see (a submission that fills it is dropped as if it worked), and at most 50 emails a site a day.
- **Nothing is stored.** heyyy emails a submission and counts it toward the daily limit; it keeps no copy, so visitors' phone numbers and messages never sit in heyyy's database.
- **Replies go to the visitor** when the form has an Email field. After sending, the visitor sees the site's own thank-you page if the form names one, or a plain heyyy one.
- **Students' sites have no forms for the MVP** (ADR 0007). Revisit after Q3 starts.

## Why

- 3sweetcrumbs' Worker already works this way and its owner is happy with it; heyyy keeps the behavior and drops the per-site code.
- One rule for every form means heyyy's AI can add a form without learning per-site settings.
- The sign-in email is an address heyyy already knows works for that owner.
- A form lets strangers reach whoever gets the email, so students wait until there's a reason and a safeguard.

The trade-offs: 3sweetcrumbs' owner must sign in with the bakery's address, or orders reach a personal inbox. A bot that skips the trap gets through until the daily limit. With nothing stored, a submission whose email fails is lost; the visitor is told to try again.
