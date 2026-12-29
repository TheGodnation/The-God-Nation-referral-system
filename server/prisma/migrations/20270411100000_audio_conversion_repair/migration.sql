-- The recordings that could not be opened can now be repaired: looked at once more. Only the notes of the failed tries are
-- removed; no recording is touched.
DELETE FROM "AudioConversion" WHERE "status" = 'FAILED';
