-- Apply to the restored database as the migration administrator.
-- Pass the name of a dedicated, non-owner login with psql -v n8n_role=...
\set ON_ERROR_STOP on
BEGIN;
SELECT current_database() AS target_db \gset
GRANT CONNECT ON DATABASE :"target_db" TO :"n8n_role";
GRANT USAGE ON SCHEMA public TO :"n8n_role";

-- Restore the public revocations omitted by pg_restore --no-acl.
REVOKE ALL ON public.event_parents, public.event_identity_decisions FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.skynet_record_duplicate_decision(jsonb,jsonb,jsonb),
    public.skynet_review_duplicate(bigint,boolean,text,text),
    public.skynet_unmerge_event(bigint,bigint,text,text) FROM PUBLIC;

GRANT SELECT ON public.assessments, public.stories, public.events, public.record_history,
    public.event_parents, public.event_identity_decisions, public.n8n_chat_histories TO :"n8n_role";
GRANT INSERT, UPDATE ON public.assessments, public.stories, public.events TO :"n8n_role";
GRANT INSERT ON public.record_history, public.n8n_chat_histories TO :"n8n_role";
GRANT USAGE ON SEQUENCE public.assessments_id_seq, public.stories_id_seq, public.events_id_seq,
    public.record_history_id_seq, public.skynet_history_version_seq, public.n8n_chat_histories_id_seq TO :"n8n_role";
GRANT EXECUTE ON FUNCTION public.skynet_dedup_candidates(integer,integer),
    public.skynet_record_duplicate_decision(jsonb,jsonb,jsonb) TO :"n8n_role";

-- The chat-memory node issues CREATE TABLE IF NOT EXISTS when it initializes.
-- Give it a namespace for that check. Reads and inserts through this
-- view reach the original messages, IDs and sequence in public.
CREATE SCHEMA IF NOT EXISTS skynet_memory;
CREATE OR REPLACE VIEW skynet_memory.n8n_chat_histories WITH (security_invoker = true) AS
    SELECT id, session_id, message FROM public.n8n_chat_histories;
GRANT USAGE, CREATE ON SCHEMA skynet_memory TO :"n8n_role";
GRANT SELECT, INSERT ON skynet_memory.n8n_chat_histories TO :"n8n_role";
ALTER ROLE :"n8n_role" IN DATABASE :"target_db" SET search_path TO skynet_memory, public;
COMMIT;
