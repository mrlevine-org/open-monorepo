-- Each site's Up next (#176, ADR 0012): the parts of requests beyond the first three, kept here as a JSON array of
-- the owner's words so the site page can offer them first without reading the repo. The same list is in the brief's
-- Up next section. NULL until a request has left something over.
ALTER TABLE sites ADD COLUMN up_next TEXT;
