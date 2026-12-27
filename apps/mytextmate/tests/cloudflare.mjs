// Stands in for the Worker runtime's "cloudflare:workers" in tests (see register.mjs).
export const env = { PARTNER_SCHOOL: JSON.stringify({ name: "SCHOOL", keyword: "school", domain: "school.instructure.com" }) };
