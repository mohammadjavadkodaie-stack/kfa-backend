-- "Don't show the rules again" is stored per account and per version: the upload
-- dialog comes back on the next visit until the box is ticked, and a newer
-- version (a bump of CONTENT_RULES_VERSION) never matches an older row.
ALTER TABLE "content_rules_acceptances"
  ADD COLUMN "hidden_version" INTEGER;

ALTER TABLE "content_rules_acceptances"
  ADD CONSTRAINT "content_rules_acceptances_hidden_version_positive"
  CHECK ("hidden_version" IS NULL OR "hidden_version" >= 1);