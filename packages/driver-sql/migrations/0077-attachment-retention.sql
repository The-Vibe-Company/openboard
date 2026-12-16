-- NULL keeps the existing linked-file lifetime for every organization.
ALTER TABLE orgs ADD COLUMN attachment_retention_days INTEGER CHECK (attachment_retention_days > 0);
