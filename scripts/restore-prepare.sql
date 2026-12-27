-- First file of a restore into a NEW, EMPTY project whose migrations have run
-- (GO4, docs/15-backup-and-restore.md section 4). Run it only as written there:
-- in the same single transaction as the two data files.
--
-- It stops at once if the database already has people in it, removes the few
-- rows the migrations themselves put in (the backup has its own), and pauses
-- triggers and foreign keys for this connection while the data goes in.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."User") OR EXISTS (SELECT 1 FROM public."Center") THEN
    RAISE EXCEPTION 'STOPPED: this database is not empty. A backup only goes into a new project.';
  END IF;
END $$;

DELETE FROM public."CatalogGrade";
DELETE FROM public."AuditPruneMarker";

SET session_replication_role = replica;
