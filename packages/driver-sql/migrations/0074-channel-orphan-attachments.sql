-- Keep orphaned uploads used by the log eligible for backup before local GC.
ALTER TABLE attachments ADD COLUMN channel_orphaned INTEGER NOT NULL DEFAULT 0;
