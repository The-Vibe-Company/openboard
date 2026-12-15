-- Existing replicas read raw bytea. Enable zstd only once those readers have drained.
ALTER TABLE orgs ADD COLUMN blob_compression TEXT;
ALTER TABLE blobs ADD COLUMN encoding TEXT;
-- Each reference carries the same charge so the last deletion refunds it exactly.
-- NULL means the original size, including uploads from older writers.
ALTER TABLE attachments ADD COLUMN stored_size BIGINT;
