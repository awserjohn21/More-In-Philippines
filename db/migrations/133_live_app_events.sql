-- 133_live_app_events.sql
--
-- Announces every change to a booking, or to anything a notification bell shows, on the
-- `app_events` NOTIFY channel. The backend LISTENs and forwards each event over SSE
-- (`GET /api/events`) to the open pages of the users it names, so booking screens and bells
-- update without a reload.
--
-- Triggers, not calls in the handlers: bookings alone are written from backend handlers, the
-- auto-cancel sweep, account deletion and two paywall paths, and a handler that forgot to signal
-- would leave a screen silently stale. NOTIFY inside a transaction is delivered only on commit
-- and is discarded on rollback, so a failed write never signals. Postgres also collapses identical
-- payloads within one transaction, which is why user ids are sorted before sending.
--
-- Each table gets two triggers because a trigger's WHEN cannot reference OLD on INSERT: one for
-- INSERT/DELETE, and one for UPDATE that skips rows rewritten with identical values (the
-- lawyer_time_slots <-> slot_payments sync triggers do this).
--
-- Payload: {"type": "booking.updated" | "activity.updated", "user_ids": [...], ...detail}.
-- Additive only, re-runnable. A rollback image with no listener ignores the notifications.

CREATE OR REPLACE FUNCTION public.notify_app_event(p_type text, p_user_ids bigint[], p_data jsonb)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_ids bigint[];
BEGIN
    SELECT array_agg(DISTINCT id ORDER BY id) INTO v_ids
      FROM unnest(p_user_ids) AS id
     WHERE id IS NOT NULL;
    IF v_ids IS NULL THEN
        RETURN;
    END IF;
    PERFORM pg_notify(
        'app_events',
        (jsonb_build_object('type', p_type, 'user_ids', to_jsonb(v_ids)) || COALESCE(p_data, '{}'::jsonb))::text
    );
END;
$$;

-- Both the old and new parties are told on UPDATE, so a booking moved between accounts leaves
-- the old owner's screen too.
CREATE OR REPLACE FUNCTION public.trg_fn_lawyer_time_slots_app_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM public.notify_app_event('booking.updated',
            ARRAY[NEW.lawyer_id, NEW.client_id]::bigint[], jsonb_build_object('booking_id', NEW.id));
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM public.notify_app_event('booking.updated',
            ARRAY[OLD.lawyer_id, OLD.client_id]::bigint[], jsonb_build_object('booking_id', OLD.id));
    ELSE
        PERFORM public.notify_app_event('booking.updated',
            ARRAY[NEW.lawyer_id, NEW.client_id, OLD.lawyer_id, OLD.client_id]::bigint[],
            jsonb_build_object('booking_id', NEW.id));
    END IF;
    RETURN NULL;
END;
$$;

-- For rows that belong to a booking (reschedule and refund requests): tell the booking's parties.
-- TG_ARGV names extra user-id columns on the row itself. If the booking is already gone (a cascade
-- from its delete), the booking's own trigger has signalled and this one stays quiet.
CREATE OR REPLACE FUNCTION public.trg_fn_booking_child_app_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_row jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
    v_slot_id bigint := (v_row ->> 'slot_id')::bigint;
    v_ids bigint[] := '{}';
    v_col text;
BEGIN
    SELECT ARRAY[s.lawyer_id, s.client_id]::bigint[] INTO v_ids
      FROM public.lawyer_time_slots s
     WHERE s.id = v_slot_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF TG_NARGS > 0 THEN
        FOREACH v_col IN ARRAY TG_ARGV LOOP
            v_ids := v_ids || (v_row ->> v_col)::bigint;
        END LOOP;
    END IF;
    PERFORM public.notify_app_event('booking.updated', v_ids, jsonb_build_object('booking_id', v_slot_id));
    RETURN NULL;
END;
$$;

-- For tables a bell reads: TG_ARGV names the user-id columns to tell. The page refetches its
-- bell, so no detail travels with the event.
CREATE OR REPLACE FUNCTION public.trg_fn_activity_app_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_ids bigint[] := '{}';
    v_col text;
BEGIN
    FOREACH v_col IN ARRAY TG_ARGV LOOP
        IF TG_OP <> 'DELETE' THEN
            v_ids := v_ids || (to_jsonb(NEW) ->> v_col)::bigint;
        END IF;
        IF TG_OP <> 'INSERT' THEN
            v_ids := v_ids || (to_jsonb(OLD) ->> v_col)::bigint;
        END IF;
    END LOOP;
    PERFORM public.notify_app_event('activity.updated', v_ids, '{}'::jsonb);
    RETURN NULL;
END;
$$;

-- Bookings

DROP TRIGGER IF EXISTS trg_lawyer_time_slots_app_event ON public.lawyer_time_slots;
CREATE TRIGGER trg_lawyer_time_slots_app_event
    AFTER INSERT OR DELETE ON public.lawyer_time_slots
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_lawyer_time_slots_app_event();
DROP TRIGGER IF EXISTS trg_lawyer_time_slots_app_event_update ON public.lawyer_time_slots;
CREATE TRIGGER trg_lawyer_time_slots_app_event_update
    AFTER UPDATE ON public.lawyer_time_slots
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_lawyer_time_slots_app_event();

DROP TRIGGER IF EXISTS trg_booking_reschedule_requests_app_event ON public.booking_reschedule_requests;
CREATE TRIGGER trg_booking_reschedule_requests_app_event
    AFTER INSERT OR DELETE ON public.booking_reschedule_requests
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_booking_child_app_event();
DROP TRIGGER IF EXISTS trg_booking_reschedule_requests_app_event_update ON public.booking_reschedule_requests;
CREATE TRIGGER trg_booking_reschedule_requests_app_event_update
    AFTER UPDATE ON public.booking_reschedule_requests
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_booking_child_app_event();

DROP TRIGGER IF EXISTS trg_refund_requests_app_event ON public.refund_requests;
CREATE TRIGGER trg_refund_requests_app_event
    AFTER INSERT OR DELETE ON public.refund_requests
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_booking_child_app_event('lawyer_id', 'client_id');
DROP TRIGGER IF EXISTS trg_refund_requests_app_event_update ON public.refund_requests;
CREATE TRIGGER trg_refund_requests_app_event_update
    AFTER UPDATE ON public.refund_requests
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_booking_child_app_event('lawyer_id', 'client_id');

-- Bells

DROP TRIGGER IF EXISTS trg_notifications_app_event ON public.notifications;
CREATE TRIGGER trg_notifications_app_event
    AFTER INSERT OR DELETE ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_activity_app_event('recipient_user_id');
DROP TRIGGER IF EXISTS trg_notifications_app_event_update ON public.notifications;
CREATE TRIGGER trg_notifications_app_event_update
    AFTER UPDATE ON public.notifications
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_activity_app_event('recipient_user_id');

DROP TRIGGER IF EXISTS trg_probono_requests_app_event ON public.probono_requests;
CREATE TRIGGER trg_probono_requests_app_event
    AFTER INSERT OR DELETE ON public.probono_requests
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_activity_app_event('lawyer_id', 'client_id');
DROP TRIGGER IF EXISTS trg_probono_requests_app_event_update ON public.probono_requests;
CREATE TRIGGER trg_probono_requests_app_event_update
    AFTER UPDATE ON public.probono_requests
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_activity_app_event('lawyer_id', 'client_id');

DROP TRIGGER IF EXISTS trg_screening_submissions_app_event ON public.screening_submissions;
CREATE TRIGGER trg_screening_submissions_app_event
    AFTER INSERT OR DELETE ON public.screening_submissions
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_activity_app_event('lawyer_id', 'client_id');
DROP TRIGGER IF EXISTS trg_screening_submissions_app_event_update ON public.screening_submissions;
CREATE TRIGGER trg_screening_submissions_app_event_update
    AFTER UPDATE ON public.screening_submissions
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_activity_app_event('lawyer_id', 'client_id');

DROP TRIGGER IF EXISTS trg_referrals_app_event ON public.referrals;
CREATE TRIGGER trg_referrals_app_event
    AFTER INSERT OR DELETE ON public.referrals
    FOR EACH ROW EXECUTE FUNCTION public.trg_fn_activity_app_event('referring_lawyer_id', 'referred_to_lawyer_id');
DROP TRIGGER IF EXISTS trg_referrals_app_event_update ON public.referrals;
CREATE TRIGGER trg_referrals_app_event_update
    AFTER UPDATE ON public.referrals
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION public.trg_fn_activity_app_event('referring_lawyer_id', 'referred_to_lawyer_id');
