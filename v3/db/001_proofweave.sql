-- Isolated additive synthetic-workshop schema. Never use for actual approvals.
BEGIN;
CREATE SCHEMA portfolio_v3_proof;
REVOKE ALL ON SCHEMA portfolio_v3_proof FROM PUBLIC;
CREATE TABLE portfolio_v3_proof.calendar (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
  elapsed_through integer NOT NULL DEFAULT -1 CHECK(elapsed_through BETWEEN -1 AND 7),
  last_hash text NOT NULL DEFAULT repeat('0',64) CHECK(last_hash~'^[0-9a-f]{64}$')
);
INSERT INTO portfolio_v3_proof.calendar DEFAULT VALUES;
CREATE TABLE portfolio_v3_proof.case_revisions (
  case_id text NOT NULL CHECK(case_id~'^[a-z][a-z0-9_-]{0,31}$'),
  revision integer NOT NULL CHECK(revision>0),
  evidence_hash text NOT NULL CHECK(evidence_hash~'^[0-9a-f]{64}$'),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(case_id,revision), UNIQUE(case_id,revision,evidence_hash)
);
CREATE TABLE portfolio_v3_proof.case_head (
  case_id text PRIMARY KEY,
  revision integer NOT NULL,
  FOREIGN KEY(case_id,revision) REFERENCES portfolio_v3_proof.case_revisions
);
CREATE TABLE portfolio_v3_proof.reservations (
  reservation_id text PRIMARY KEY,
  case_id text NOT NULL,
  revision integer NOT NULL,
  evidence_hash text NOT NULL,
  state text NOT NULL CHECK(state IN ('RESERVED','EXECUTING','DONE','CANCELLED','EXPIRED','SUPERSEDED')),
  approval_expires bigint NOT NULL,
  lease_expires bigint NOT NULL,
  lease_token text NOT NULL CHECK(lease_token~'^[0-9a-f]{64}$'),
  FOREIGN KEY(case_id,revision,evidence_hash) REFERENCES portfolio_v3_proof.case_revisions(case_id,revision,evidence_hash)
);
CREATE UNIQUE INDEX one_active_case ON portfolio_v3_proof.reservations(case_id) WHERE state IN ('RESERVED','EXECUTING');
CREATE TABLE portfolio_v3_proof.active_slots (
  reviewer text NOT NULL CHECK(reviewer~'^[a-z][a-z0-9_-]{0,31}$'),
  slot integer NOT NULL CHECK(slot BETWEEN 0 AND 7),
  reservation_id text NOT NULL REFERENCES portfolio_v3_proof.reservations(reservation_id),
  epoch bigint NOT NULL CHECK(epoch>0),
  PRIMARY KEY(reviewer,slot)
);
CREATE INDEX slots_by_reservation ON portfolio_v3_proof.active_slots(reservation_id);
CREATE TABLE portfolio_v3_proof.slot_epochs (
  reviewer text NOT NULL,
  slot integer NOT NULL CHECK(slot BETWEEN 0 AND 7),
  epoch bigint NOT NULL CHECK(epoch>0),
  PRIMARY KEY(reviewer,slot)
);
CREATE TABLE portfolio_v3_proof.spent_slots (
  reviewer text NOT NULL,
  slot integer NOT NULL CHECK(slot BETWEEN 0 AND 7),
  reservation_id text NOT NULL REFERENCES portfolio_v3_proof.reservations,
  epoch bigint NOT NULL CHECK(epoch>0),
  PRIMARY KEY(reviewer,slot)
);
CREATE TABLE portfolio_v3_proof.events (
  operation_id text PRIMARY KEY,
  request_hash text NOT NULL CHECK(request_hash~'^[0-9a-f]{64}$'),
  reservation_id text NOT NULL REFERENCES portfolio_v3_proof.reservations,
  kind text NOT NULL CHECK(kind IN ('RESERVED','EXECUTING','DONE','CANCELLED','EXPIRED','SUPERSEDED')),
  document jsonb NOT NULL,
  event_hash text NOT NULL UNIQUE CHECK(event_hash~'^[0-9a-f]{64}$'),
  sequence bigint NOT NULL UNIQUE,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Canonical event is committed before receipt issuance. Only idempotent publish may fill this.
CREATE TABLE portfolio_v3_proof.receipt_outbox (
  operation_id text PRIMARY KEY REFERENCES portfolio_v3_proof.events,
  receipt jsonb,
  issued_at bigint,
  key_id text,
  snapshot_version text,
  published_at timestamptz,
  CHECK((issued_at IS NULL)=(key_id IS NULL) AND (issued_at IS NULL)=(snapshot_version IS NULL)),
  CHECK((receipt IS NULL)=(published_at IS NULL))
);
CREATE TABLE portfolio_v3_proof.consumed_approvals (
  approval_key text PRIMARY KEY CHECK(approval_key~'^[0-9a-f]{64}$'),
  reservation_id text NOT NULL REFERENCES portfolio_v3_proof.reservations
);
CREATE TABLE portfolio_v3_proof.curated (
  fixture_id text PRIMARY KEY CHECK(fixture_id~'^[a-z][a-z0-9_-]{0,31}$'),
  evidence jsonb NOT NULL
);
ALTER TABLE portfolio_v3_proof.calendar ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.case_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.case_head ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.active_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.spent_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.slot_epochs ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.receipt_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.curated ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_v3_proof.consumed_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA portfolio_v3_proof FROM PUBLIC;

CREATE FUNCTION portfolio_v3_proof.guard_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'immutable research evidence'; END; $$;
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE ON portfolio_v3_proof.events
FOR EACH ROW EXECUTE FUNCTION portfolio_v3_proof.guard_immutable();
CREATE TRIGGER immutable_revisions BEFORE UPDATE OR DELETE ON portfolio_v3_proof.case_revisions
FOR EACH ROW EXECUTE FUNCTION portfolio_v3_proof.guard_immutable();

-- Only server operator can see mutable workshop state. Public demo sees curated fixtures only.
CREATE FUNCTION portfolio_v3_proof.snapshot(p_case_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('calendarRevision',c.revision,'elapsedThrough',c.elapsed_through,'lastHash',c.last_hash,
   'now',floor(extract(epoch FROM clock_timestamp()))::bigint,'nowMs',floor(extract(epoch FROM clock_timestamp())*1000)::bigint,
   'case', (SELECT r.payload FROM portfolio_v3_proof.case_revisions r
     JOIN portfolio_v3_proof.case_head h USING(case_id,revision) WHERE h.case_id=p_case_id),
   'evidenceHash',(SELECT r.evidence_hash FROM portfolio_v3_proof.case_revisions r
     JOIN portfolio_v3_proof.case_head h USING(case_id,revision) WHERE h.case_id=p_case_id),
   'slots',coalesce((SELECT jsonb_agg(jsonb_build_object('reviewer',s.reviewer,'slot',s.slot,'epoch',s.epoch)
     ORDER BY s.slot,s.reviewer) FROM portfolio_v3_proof.active_slots s),'[]'::jsonb),
   'reservedReceipt',(SELECT o.receipt FROM portfolio_v3_proof.reservations r JOIN portfolio_v3_proof.receipt_outbox o
     ON o.operation_id=r.reservation_id WHERE r.case_id=p_case_id AND r.state IN ('RESERVED','EXECUTING')),
   'claimReceipt',(SELECT o.receipt FROM portfolio_v3_proof.reservations r
     JOIN portfolio_v3_proof.events e ON e.reservation_id=r.reservation_id AND e.kind='EXECUTING'
     JOIN portfolio_v3_proof.receipt_outbox o USING(operation_id) WHERE r.case_id=p_case_id AND r.state='EXECUTING'),
   'epochs',coalesce((SELECT jsonb_agg(jsonb_build_object('reviewer',reviewer,'slot',slot,'epoch',epoch)
     ORDER BY slot,reviewer) FROM portfolio_v3_proof.slot_epochs),'[]'::jsonb),
   'reservation',(SELECT to_jsonb(r) FROM portfolio_v3_proof.reservations r
     WHERE r.case_id=p_case_id AND r.state IN ('RESERVED','EXECUTING')))
 FROM portfolio_v3_proof.calendar c WHERE c.singleton
$$;
CREATE FUNCTION portfolio_v3_proof.operation(p_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('requestHash',e.request_hash,'eventHash',e.event_hash,'payload',e.document,'receipt',o.receipt)
 FROM portfolio_v3_proof.events e JOIN portfolio_v3_proof.receipt_outbox o USING(operation_id)
 WHERE e.operation_id=p_id
$$;
CREATE FUNCTION portfolio_v3_proof.reserve(
 p_op text,p_request text,p_case text,p_revision integer,p_hash text,
 p_calendar bigint,p_expiry bigint,p_lease bigint,p_slots jsonb,p_event jsonb,p_event_hash text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cv bigint; cutoff integer; prev text; old portfolio_v3_proof.events%ROWTYPE; actual text; cell jsonb; approval text; prior_epoch bigint; expected_fence bigint; fence jsonb;
BEGIN
  SELECT revision,elapsed_through,last_hash INTO cv,cutoff,prev FROM portfolio_v3_proof.calendar WHERE singleton FOR UPDATE;
  SELECT * INTO old FROM portfolio_v3_proof.events WHERE operation_id=p_op;
  IF FOUND THEN
    IF old.request_hash<>p_request THEN RETURN jsonb_build_object('status','CONFLICT'); END IF;
    RETURN jsonb_build_object('status','COMMITTED','operationId',p_op,'eventHash',old.event_hash);
  END IF;
  IF cv<>p_calendar THEN RETURN jsonb_build_object('status','STALE_CALENDAR'); END IF;
  IF floor(extract(epoch FROM clock_timestamp())*1000) > (p_event->>'planningDeadlineMs')::bigint
    OR p_event->>'planningDeadlineMs' IS NULL THEN RETURN jsonb_build_object('status','TIME_BUDGET'); END IF;
  SELECT r.evidence_hash INTO actual FROM portfolio_v3_proof.case_revisions r
   JOIN portfolio_v3_proof.case_head h USING(case_id,revision)
   WHERE h.case_id=p_case AND h.revision=p_revision;
  IF actual IS DISTINCT FROM p_hash THEN RETURN jsonb_build_object('status','STALE_EVIDENCE'); END IF;
  IF p_expiry<=floor(extract(epoch FROM clock_timestamp())) THEN
    RETURN jsonb_build_object('status','APPROVAL_EXPIRED');
  END IF;
  IF p_lease<=floor(extract(epoch FROM clock_timestamp())) OR p_lease>floor(extract(epoch FROM clock_timestamp()))+3600 THEN
    RETURN jsonb_build_object('status','INVALID_LEASE');
  END IF;
  IF EXISTS(SELECT 1 FROM portfolio_v3_proof.reservations WHERE case_id=p_case AND state IN ('RESERVED','EXECUTING')) THEN
    RETURN jsonb_build_object('status','ACTIVE_RESERVATION');
  END IF;
  IF EXISTS(SELECT 1 FROM portfolio_v3_proof.reservations WHERE case_id=p_case AND revision=p_revision AND state='DONE') THEN
    RETURN jsonb_build_object('status','ALREADY_COMPLETED');
  END IF;
  IF EXISTS(SELECT 1 FROM portfolio_v3_proof.reservations r JOIN portfolio_v3_proof.events e
     ON r.reservation_id=e.reservation_id AND e.kind='EXECUTING' WHERE r.case_id=p_case
     AND r.revision=p_revision AND r.state IN ('EXPIRED','CANCELLED')) THEN
    RETURN jsonb_build_object('status','UNRESOLVED_EXECUTION');
  END IF;
  IF p_op!~'^[a-zA-Z0-9_-]{8,80}$' OR p_request!~'^[0-9a-f]{64}$'
    OR jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots) NOT BETWEEN 1 AND 24
    OR p_event->>'operationId' IS DISTINCT FROM p_op
    OR p_event->>'evidenceHash' IS DISTINCT FROM p_hash
    OR p_event->>'kind' IS DISTINCT FROM 'RESERVED'
    OR p_event->'holds' IS DISTINCT FROM p_slots
    OR p_event->>'reservationId' IS DISTINCT FROM p_op
    OR p_event->>'calendarBefore' IS DISTINCT FROM cv::text
    OR p_event->>'calendarAfter' IS DISTINCT FROM (cv+1)::text
    OR p_event->>'caseId' IS DISTINCT FROM p_case
    OR p_event->>'revision' IS DISTINCT FROM p_revision::text
    OR p_event->>'requestHash' IS DISTINCT FROM p_request
    OR p_event->>'approvalExpires' IS DISTINCT FROM p_expiry::text
    OR p_event->>'leaseExpires' IS DISTINCT FROM p_lease::text
    OR p_event->>'elapsedThrough' IS DISTINCT FROM cutoff::text
    OR p_event->>'previousEventHash' IS DISTINCT FROM prev OR p_event_hash!~'^[0-9a-f]{64}$'

    OR p_event->>'receiptKeyId' IS NULL OR p_event->>'receiptSnapshotVersion' IS NULL
    OR p_event->>'leaseToken' IS NULL OR p_event->>'leaseToken'!~'^[0-9a-f]{64}$'
    OR jsonb_typeof(p_event->'fences') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_event->'fences') IS DISTINCT FROM jsonb_array_length(p_slots)
    OR jsonb_typeof(p_event->'approvalKeys') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_event->'approvalHashes') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_event->'admitted') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_event->'approvalHashes')
      IS DISTINCT FROM jsonb_array_length(p_event->'admitted')
    OR jsonb_array_length(p_event->'approvalKeys') IS DISTINCT FROM jsonb_array_length(p_event->'approvalHashes')
    OR jsonb_array_length(p_event->'approvalHashes') NOT BETWEEN 1 AND 4
  THEN RAISE EXCEPTION 'invalid reserved event contract'; END IF;
  FOR cell IN SELECT value FROM jsonb_array_elements(p_slots) LOOP
    IF (cell->>'slot')::integer<=cutoff THEN RETURN jsonb_build_object('status','ELAPSED_SLOT'); END IF;
    IF EXISTS(SELECT 1 FROM portfolio_v3_proof.active_slots s
      WHERE s.reviewer=cell->>'reviewer' AND s.slot=(cell->>'slot')::integer) THEN
      RETURN jsonb_build_object('status','CAPACITY_CONFLICT');
    END IF;
    SELECT coalesce(max(epoch),0) INTO prior_epoch FROM portfolio_v3_proof.slot_epochs
     WHERE reviewer=cell->>'reviewer' AND slot=(cell->>'slot')::integer;
    SELECT (f->>'epoch')::bigint INTO expected_fence FROM jsonb_array_elements(p_event->'fences') f
     WHERE f->>'reviewer'=cell->>'reviewer' AND f->>'slot'=cell->>'slot';
    IF expected_fence IS DISTINCT FROM prior_epoch+1 THEN RETURN jsonb_build_object('status','STALE_FENCE'); END IF;
  END LOOP;
  FOR approval IN SELECT value FROM jsonb_array_elements_text(p_event->'approvalKeys') LOOP
    IF EXISTS(SELECT 1 FROM portfolio_v3_proof.consumed_approvals a WHERE a.approval_key=approval) THEN
      RETURN jsonb_build_object('status','APPROVAL_ALREADY_CONSUMED');
    END IF;
  END LOOP;
  INSERT INTO portfolio_v3_proof.reservations VALUES(p_op,p_case,p_revision,p_hash,'RESERVED',p_expiry,p_lease,p_event->>'leaseToken');
  FOR approval IN SELECT value FROM jsonb_array_elements_text(p_event->'approvalKeys') LOOP
    INSERT INTO portfolio_v3_proof.consumed_approvals VALUES(approval,p_op);
  END LOOP;
  FOR cell IN SELECT value FROM jsonb_array_elements(p_slots) LOOP
    SELECT (f->>'epoch')::bigint INTO expected_fence FROM jsonb_array_elements(p_event->'fences') f
     WHERE f->>'reviewer'=cell->>'reviewer' AND f->>'slot'=cell->>'slot';
    INSERT INTO portfolio_v3_proof.slot_epochs VALUES(cell->>'reviewer',(cell->>'slot')::integer,expected_fence)
      ON CONFLICT(reviewer,slot) DO UPDATE SET epoch=excluded.epoch;
    INSERT INTO portfolio_v3_proof.active_slots VALUES(cell->>'reviewer',(cell->>'slot')::integer,p_op,expected_fence);
  END LOOP;
  INSERT INTO portfolio_v3_proof.events(operation_id,request_hash,reservation_id,kind,document,event_hash,sequence)
    VALUES(p_op,p_request,p_op,'RESERVED',p_event,p_event_hash,cv+1);
  INSERT INTO portfolio_v3_proof.receipt_outbox(operation_id) VALUES(p_op);
  UPDATE portfolio_v3_proof.calendar SET revision=cv+1,last_hash=p_event_hash WHERE singleton;
  RETURN jsonb_build_object('status','COMMITTED','operationId',p_op,'eventHash',p_event_hash);
END; $$;

CREATE FUNCTION portfolio_v3_proof.transition(
 p_op text,p_request text,p_res text,p_calendar bigint,p_kind text,
 p_new_case jsonb,p_new_hash text,p_through integer,p_lease_token text,p_fences jsonb,p_event jsonb,p_event_hash text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cv bigint; cutoff integer; prev text; actual_spent jsonb; actual_released jsonb; current_fences jsonb;
 old portfolio_v3_proof.events%ROWTYPE; res portfolio_v3_proof.reservations%ROWTYPE;
BEGIN
  SELECT revision,elapsed_through,last_hash INTO cv,cutoff,prev FROM portfolio_v3_proof.calendar WHERE singleton FOR UPDATE;
  SELECT * INTO old FROM portfolio_v3_proof.events WHERE operation_id=p_op;
  IF FOUND THEN
    IF old.request_hash<>p_request THEN RETURN jsonb_build_object('status','CONFLICT'); END IF;
    RETURN jsonb_build_object('status','COMMITTED','operationId',p_op,'eventHash',old.event_hash);
  END IF;
  IF cv<>p_calendar THEN RETURN jsonb_build_object('status','STALE_CALENDAR'); END IF;
  SELECT * INTO res FROM portfolio_v3_proof.reservations WHERE reservation_id=p_res FOR UPDATE;
  IF NOT FOUND OR res.state NOT IN ('RESERVED','EXECUTING') THEN RETURN jsonb_build_object('status','NOT_ACTIVE'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('reviewer',s.reviewer,'slot',s.slot,'epoch',s.epoch)
      ORDER BY s.slot,s.reviewer),'[]') INTO current_fences
    FROM portfolio_v3_proof.active_slots s WHERE s.reservation_id=p_res;
  IF res.lease_token IS DISTINCT FROM p_lease_token OR current_fences IS DISTINCT FROM p_fences
    OR EXISTS(SELECT 1 FROM portfolio_v3_proof.active_slots s JOIN portfolio_v3_proof.slot_epochs ep USING(reviewer,slot)
        WHERE s.reservation_id=p_res AND ep.epoch<>s.epoch) THEN
    RETURN jsonb_build_object('status','STALE_FENCE');
  END IF;
  IF p_kind NOT IN ('EXECUTING','DONE','CANCELLED','EXPIRED','SUPERSEDED') THEN RAISE EXCEPTION 'invalid transition'; END IF;
  IF p_kind='EXPIRED' AND res.lease_expires>floor(extract(epoch FROM clock_timestamp())) THEN
    RETURN jsonb_build_object('status','NOT_EXPIRED');
  END IF;
  IF p_kind IN ('DONE','EXECUTING') AND res.lease_expires<=floor(extract(epoch FROM clock_timestamp())) THEN
    RETURN jsonb_build_object('status','LEASE_EXPIRED');
  END IF;
  IF p_kind='EXECUTING' AND res.state<>'RESERVED' THEN RETURN jsonb_build_object('status','ALREADY_CLAIMED'); END IF;
  IF p_kind='DONE' AND res.state<>'EXECUTING' THEN RETURN jsonb_build_object('status','NOT_EXECUTING'); END IF;
  IF p_kind='EXECUTING' AND p_through<>cutoff THEN RETURN jsonb_build_object('status','INVALID_TIME_ADVANCE'); END IF;
  IF p_through<cutoff OR p_through>7 THEN RETURN jsonb_build_object('status','INVALID_TIME_ADVANCE'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('reviewer',reviewer,'slot',slot) ORDER BY slot,reviewer),'[]')
    INTO actual_spent FROM portfolio_v3_proof.active_slots WHERE reservation_id=p_res AND slot<=p_through;
  SELECT coalesce(jsonb_agg(jsonb_build_object('reviewer',reviewer,'slot',slot) ORDER BY slot,reviewer),'[]')
    INTO actual_released FROM portfolio_v3_proof.active_slots WHERE reservation_id=p_res AND slot>p_through;
  IF p_kind='EXECUTING' THEN actual_spent:='[]';actual_released:='[]'; END IF;
  IF p_op!~'^[a-zA-Z0-9_-]{8,80}$' OR p_request!~'^[0-9a-f]{64}$'
    OR p_event->>'operationId' IS DISTINCT FROM p_op
    OR p_event->>'evidenceHash' IS DISTINCT FROM res.evidence_hash
    OR p_event->>'kind' IS DISTINCT FROM p_kind
    OR p_event->>'reservationId' IS DISTINCT FROM p_res
    OR p_event->>'calendarBefore' IS DISTINCT FROM cv::text
    OR p_event->>'calendarAfter' IS DISTINCT FROM (cv+1)::text
    OR p_event->>'caseId' IS DISTINCT FROM res.case_id
    OR p_event->>'revision' IS DISTINCT FROM res.revision::text
    OR p_event->>'requestHash' IS DISTINCT FROM p_request
    OR p_event->>'previousEventHash' IS DISTINCT FROM prev OR p_event_hash!~'^[0-9a-f]{64}$'
    OR p_event->>'elapsedThrough' IS DISTINCT FROM p_through::text
    OR p_event->>'receiptKeyId' IS NULL OR p_event->>'receiptSnapshotVersion' IS NULL
    OR p_event->>'leaseToken' IS DISTINCT FROM p_lease_token OR p_event->'fences' IS DISTINCT FROM p_fences
    OR p_event->'spent' IS DISTINCT FROM actual_spent
    OR p_event->'released' IS DISTINCT FROM actual_released
  THEN RAISE EXCEPTION 'invalid terminal receipt contract'; END IF;
  IF p_kind='SUPERSEDED' THEN
    IF p_new_case->>'caseId' IS DISTINCT FROM res.case_id OR
      p_new_case->>'revision' IS DISTINCT FROM (res.revision+1)::text OR
      p_new_hash IS NULL OR p_new_hash!~'^[0-9a-f]{64}$' OR
      p_event->>'newEvidenceHash' IS DISTINCT FROM p_new_hash THEN
      RAISE EXCEPTION 'invalid supersession';
    END IF;
    INSERT INTO portfolio_v3_proof.case_revisions(case_id,revision,evidence_hash,payload)
      VALUES(res.case_id,res.revision+1,p_new_hash,p_new_case);
    UPDATE portfolio_v3_proof.case_head SET revision=res.revision+1
      WHERE case_id=res.case_id AND revision=res.revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'stale evidence head'; END IF;
  ELSIF p_new_case IS NOT NULL OR p_new_hash IS NOT NULL THEN RAISE EXCEPTION 'unexpected evidence'; END IF;
  INSERT INTO portfolio_v3_proof.events(operation_id,request_hash,reservation_id,kind,document,event_hash,sequence)
    VALUES(p_op,p_request,p_res,p_kind,p_event,p_event_hash,cv+1);
  INSERT INTO portfolio_v3_proof.receipt_outbox(operation_id) VALUES(p_op);
  UPDATE portfolio_v3_proof.reservations SET state=p_kind WHERE reservation_id=p_res;
  IF p_kind<>'EXECUTING' THEN
  INSERT INTO portfolio_v3_proof.spent_slots
    SELECT reviewer,slot,reservation_id,epoch FROM portfolio_v3_proof.active_slots
    WHERE reservation_id=p_res AND slot<=p_through;
  DELETE FROM portfolio_v3_proof.active_slots WHERE reservation_id=p_res;
  END IF;
  UPDATE portfolio_v3_proof.calendar SET revision=cv+1,elapsed_through=p_through,last_hash=p_event_hash WHERE singleton;
  RETURN jsonb_build_object('status','COMMITTED','operationId',p_op,'eventHash',p_event_hash);
END; $$;


CREATE FUNCTION portfolio_v3_proof.pending(p_limit integer DEFAULT 32) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('operationId',q.operation_id,'requestHash',q.request_hash) ORDER BY q.sequence),'[]')
 FROM (SELECT e.operation_id,e.request_hash,e.sequence FROM portfolio_v3_proof.events e
       JOIN portfolio_v3_proof.receipt_outbox o USING(operation_id) WHERE o.receipt IS NULL
       ORDER BY e.sequence LIMIT least(greatest(p_limit,1),64)) q
$$;
CREATE FUNCTION portfolio_v3_proof.claim_receipt(p_op text,p_key text,p_snapshot text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE event jsonb; claimed portfolio_v3_proof.receipt_outbox%ROWTYPE; n bigint;
BEGIN
  SELECT document INTO event FROM portfolio_v3_proof.events WHERE operation_id=p_op;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','NOT_COMMITTED'); END IF;
  IF event->>'receiptKeyId' IS DISTINCT FROM p_key OR
     event->>'receiptSnapshotVersion' IS DISTINCT FROM p_snapshot THEN
    RETURN jsonb_build_object('status','WRONG_SIGNER');
  END IF;
  SELECT * INTO claimed FROM portfolio_v3_proof.receipt_outbox WHERE operation_id=p_op FOR UPDATE;
  n:=floor(extract(epoch FROM clock_timestamp()))::bigint;
  IF claimed.issued_at IS NULL THEN
    UPDATE portfolio_v3_proof.receipt_outbox SET issued_at=n,key_id=p_key,snapshot_version=p_snapshot
      WHERE operation_id=p_op;
    claimed.issued_at:=n;claimed.key_id:=p_key;claimed.snapshot_version:=p_snapshot;
  END IF;
  RETURN jsonb_build_object('now',n,'issuedAt',claimed.issued_at,'keyId',claimed.key_id,'snapshotVersion',claimed.snapshot_version);
END; $$;
CREATE FUNCTION portfolio_v3_proof.publish_receipt(p_op text,p_hash text,p_receipt jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE saved jsonb; actual jsonb; h text; claimed portfolio_v3_proof.receipt_outbox%ROWTYPE;
BEGIN
  SELECT document,event_hash INTO actual,h FROM portfolio_v3_proof.events WHERE operation_id=p_op;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','NOT_COMMITTED'); END IF;
  SELECT * INTO claimed FROM portfolio_v3_proof.receipt_outbox WHERE operation_id=p_op FOR UPDATE;
  saved:=claimed.receipt;
  IF h IS DISTINCT FROM p_hash OR p_receipt->'payload' IS DISTINCT FROM actual
    OR p_receipt->>'algorithm' IS DISTINCT FROM 'Ed25519'
    OR claimed.issued_at IS NULL OR p_receipt->>'issuedAt' IS DISTINCT FROM claimed.issued_at::text
    OR p_receipt->>'keyId' IS DISTINCT FROM claimed.key_id
    OR p_receipt->>'snapshotVersion' IS DISTINCT FROM claimed.snapshot_version
    OR p_receipt->>'payloadBytes' IS NULL OR p_receipt->>'signature' IS NULL THEN
    RAISE EXCEPTION 'receipt does not bind committed event';
  END IF;
  IF saved IS NOT NULL THEN
    IF saved IS DISTINCT FROM p_receipt THEN RAISE EXCEPTION 'receipt publication conflict'; END IF;
    RETURN saved;
  END IF;
  UPDATE portfolio_v3_proof.receipt_outbox SET receipt=p_receipt,published_at=clock_timestamp()
    WHERE operation_id=p_op;
  RETURN p_receipt;
END; $$;

CREATE FUNCTION public.proofweave_v3_public_case(p_fixture text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_fixture IS NULL THEN
   jsonb_build_object('fixtures',coalesce((SELECT jsonb_agg(fixture_id ORDER BY fixture_id)
     FROM portfolio_v3_proof.curated),'[]'::jsonb),'scope','Synthetic fixed read-only research')
 ELSE (SELECT evidence FROM portfolio_v3_proof.curated WHERE fixture_id=p_fixture) END
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA portfolio_v3_proof FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.proofweave_v3_public_case(text) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','proofweave_operator','service_role'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA portfolio_v3_proof FROM %I',r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA portfolio_v3_proof FROM %I',r);
      IF r IN ('anon','authenticated') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.proofweave_v3_public_case(text) TO %I',r);
      END IF;
      -- Explicit dedicated local/runtime role; never expose via Data API.
      IF r='proofweave_operator' THEN
        EXECUTE format('GRANT USAGE ON SCHEMA portfolio_v3_proof TO %I',r);
        EXECUTE format('GRANT EXECUTE ON FUNCTION portfolio_v3_proof.snapshot(text), portfolio_v3_proof.operation(text) TO %I',r);
        EXECUTE format('GRANT EXECUTE ON FUNCTION portfolio_v3_proof.reserve(text,text,text,integer,text,bigint,bigint,bigint,jsonb,jsonb,text) TO %I',r);
        EXECUTE format('GRANT EXECUTE ON FUNCTION portfolio_v3_proof.publish_receipt(text,text,jsonb), portfolio_v3_proof.pending(integer), portfolio_v3_proof.claim_receipt(text,text,text) TO %I',r);
        EXECUTE format('GRANT EXECUTE ON FUNCTION portfolio_v3_proof.transition(text,text,text,bigint,text,jsonb,text,integer,text,jsonb,jsonb,text) TO %I',r);
      END IF;
    END IF;
  END LOOP;
END; $$;
COMMIT;
