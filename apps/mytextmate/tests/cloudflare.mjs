// Stands in for the Worker runtime's "cloudflare:workers" in tests (see register.mjs), with a made-up partner school.
export const env = { PARTNER_SCHOOL: JSON.stringify({ name: "RVSU", keyword: "rvsu", domain: "rvsu.instructure.com", minimum: 100 }) };
