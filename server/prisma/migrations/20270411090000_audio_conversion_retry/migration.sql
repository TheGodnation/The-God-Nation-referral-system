-- Recordings that could not be converted are looked at once more (the log now says what they are made of). Only the notes of
-- the failed tries are removed; no recording is touched.
DELETE FROM "AudioConversion" WHERE "status" = 'FAILED';
