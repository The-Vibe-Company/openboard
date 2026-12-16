-- Leave inline storage unchanged until all readers understand immutable object generations.
ALTER TABLE orgs ADD COLUMN blob_storage TEXT CHECK (blob_storage = 's3');
ALTER TABLE blobs ADD COLUMN object_id TEXT;
-- During offline replay, reference the verified backup until all expiry events have been applied.
ALTER TABLE blobs ADD COLUMN from_backup SMALLINT;
