--
-- test_userQL database dump
--

-- Dumped from database version 15.12 (Debian 15.12-0+deb12u2)
-- Dumped by pg_dump version 15.12 (Debian 15.12-0+deb12u2)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: lawyer_time_slots; Type: TABLE; Schema: public; Owner: test_user
--

CREATE TABLE public.lawyer_time_slots (
    id bigint NOT NULL,
    lawyer_id bigint NOT NULL,
    client_id bigint,
    start_time timestamp without time zone NOT NULL,
    end_time timestamp without time zone NOT NULL,
    status character varying(20) NOT NULL,
    reason text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT lawyer_time_slots_status_check CHECK (((status)::text = ANY ((ARRAY['booked'::character varying, 'unavailable'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT valid_time_range CHECK ((end_time > start_time))
);


ALTER TABLE public.lawyer_time_slots OWNER TO test_user;

--
-- Name: lawyer_time_slots_id_seq; Type: SEQUENCE; Schema: public; Owner: test_user
--

CREATE SEQUENCE public.lawyer_time_slots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER TABLE public.lawyer_time_slots_id_seq OWNER TO test_user;

--
-- Name: lawyer_time_slots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: test_user
--

ALTER SEQUENCE public.lawyer_time_slots_id_seq OWNED BY public.lawyer_time_slots.id;


--
-- Name: rooms; Type: TABLE; Schema: public; Owner: test_user
--

CREATE TABLE public.rooms (
    room_id integer NOT NULL,
    room_name character varying(255) NOT NULL,
    user_count integer NOT NULL,
    active boolean DEFAULT false NOT NULL
);


ALTER TABLE public.rooms OWNER TO test_user;

--
-- Name: tickets; Type: TABLE; Schema: public; Owner: test_user
--

CREATE TABLE public.tickets (
    id integer NOT NULL,
    ticket_number integer,
    name text,
    description text,
    docs text,
    image text,
    lawyer_id integer,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.tickets OWNER TO test_user;

--
-- Name: tickets_id_seq; Type: SEQUENCE; Schema: public; Owner: test_user
--

CREATE SEQUENCE public.tickets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER TABLE public.tickets_id_seq OWNER TO test_user;

--
-- Name: tickets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: test_user
--

ALTER SEQUENCE public.tickets_id_seq OWNED BY public.tickets.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: test_user
--

CREATE TABLE public.users (
    id integer NOT NULL,
    npub text NOT NULL,
    is_lawyer boolean DEFAULT false NOT NULL,
    consultation_fee_sats integer DEFAULT 1000
);


ALTER TABLE public.users OWNER TO test_user;

--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: test_user
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER TABLE public.users_id_seq OWNER TO test_user;

--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: test_user
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: lawyer_time_slots id; Type: DEFAULT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.lawyer_time_slots ALTER COLUMN id SET DEFAULT nextval('public.lawyer_time_slots_id_seq'::regclass);


--
-- Name: tickets id; Type: DEFAULT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.tickets ALTER COLUMN id SET DEFAULT nextval('public.tickets_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: lawyer_time_slots lawyer_time_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.lawyer_time_slots
    ADD CONSTRAINT lawyer_time_slots_pkey PRIMARY KEY (id);


--
-- Name: rooms rooms_pk; Type: CONSTRAINT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_pk PRIMARY KEY (room_id);


--
-- Name: tickets tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT tickets_pkey PRIMARY KEY (id);


--
-- Name: users users_npubkey_key; Type: CONSTRAINT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_npubkey_key UNIQUE (npub);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: rooms rooms_users_fk; Type: FK CONSTRAINT; Schema: public; Owner: test_user
--

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_users_fk FOREIGN KEY (room_id) REFERENCES public.users(id);


--
-- Name: TABLE lawyer_time_slots; Type: ACL; Schema: public; Owner: test_user
--

GRANT ALL ON TABLE public.lawyer_time_slots TO test_user;


--
-- Name: TABLE rooms; Type: ACL; Schema: public; Owner: test_user
--

GRANT ALL ON TABLE public.rooms TO test_user;


--
-- Name: TABLE tickets; Type: ACL; Schema: public; Owner: test_user
--

GRANT ALL ON TABLE public.tickets TO test_user;


--
-- Name: TABLE users; Type: ACL; Schema: public; Owner: test_user
--

GRANT ALL ON TABLE public.users TO test_user;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: test_user
--

ALTER DEFAULT PRIVILEGES FOR ROLE test_user IN SCHEMA public GRANT ALL ON TABLES  TO test_user;


--
-- test_userQL database dump complete
--

