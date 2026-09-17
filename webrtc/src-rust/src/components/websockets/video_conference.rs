use actix::{
    Actor, ActorContext, Addr, AsyncContext, Context, Handler, Message, Recipient, StreamHandler,
};
use actix_web::{web, HttpRequest, HttpResponse};
use actix_web_actors::ws;
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tracing::{error, info, warn};

use crate::components::authentication::global_auth::decode_access_token;
use crate::components::authentication::room_auth::{account_is_active, record_admission};
use crate::components::errors::ApiError;

// Top-level imports and actor declarations stay the same

/// A room member's display name plus their stable Nostr identity (npub), when known.
///
/// `npub` is an opaque, client-supplied pass-through — same trust model as
/// `display_name` — used by the frontend to key pairwise room-chat MLS lines.
/// It is never validated or persisted server-side.
#[derive(Clone, Debug)]
pub struct RoomParticipant {
    pub display_name: String,
    pub npub: Option<String>,
}

/// Actor that manages WebSocket sessions and room memberships.
///
/// It maintains a map of peer IDs to their message recipients and tracks
/// which peers are in which rooms to facilitate WebRTC signaling.
/// A peer waiting in the lobby for the host to admit or deny them.
///
/// Was a bare `(Recipient, String, String)` tuple; promoted to a struct when `user_id`
/// joined it, because the admit path needs a durable identity to write a `room_admissions`
/// row against and a four-field tuple of two same-typed strings is a bug waiting to happen.
struct PendingPeer {
    addr: Recipient<WebRTCMessage>,
    display_name: String,
    room_id: String,
    /// Authenticated account behind this peer, from the socket's access token. Unlike the
    /// peer id (ephemeral, client-supplied) this survives a reconnect, so an admission
    /// recorded against it still applies when the client comes back.
    user_id: i32,
}

pub struct WebSocketManager {
    /// Active WebSocket sessions mapped by peer ID.
    sessions: Arc<Mutex<HashMap<String, Recipient<WebRTCMessage>>>>,
    /// Room memberships mapped by room ID, keyed by peer ID.
    rooms: Arc<Mutex<HashMap<String, HashMap<String, RoomParticipant>>>>,
    /// Peers waiting in the lobby, keyed by peer id.
    pending: Arc<Mutex<HashMap<String, PendingPeer>>>,
    /// Host (admin/lawyer) peer ID per room. Used to detect host absence and authorize end-session.
    host_peers: Arc<Mutex<HashMap<String, String>>>,
    /// Active screen shares per room: room_id → raw screen-share-start JSON. Cleared on stop.
    screen_shares: Arc<Mutex<HashMap<String, String>>>,
    /// Rooms with a recording in progress: room_id → (recorder peer id, raw start JSON).
    /// Retained so a late joiner is told they are being recorded, and keyed by peer so a
    /// recorder who drops without sending `recording-stop` does not leave a phantom
    /// indicator on everyone else's screen.
    recordings: Arc<Mutex<HashMap<String, (String, String)>>>,
    /// When the host went absent, per room. Set on host departure (explicit Leave, tab
    /// close, crash — all land in UnregisterSession), cleared when the host rejoins.
    /// A room lingering here past HOST_ABSENCE_GRACE has its session ended by the sweep.
    host_absent_since: Arc<Mutex<HashMap<String, Instant>>>,
    /// Document currently presented per room: room_id → raw present-doc JSON.
    /// Retained so a late joiner is shown what is already on the room's stage,
    /// mirroring `screen_shares`. Cleared on stop-present-doc and session end.
    presented_docs: Arc<Mutex<HashMap<String, String>>>,
    /// Rooms whose shared document editor is open: room_id → raw editor-open JSON.
    /// Broadcast rather than local, because opening the editor has to open it for
    /// everyone — `selectedQuill` is the lawyer's own Zustand state and reaches nobody
    /// else, which is why gating the editor column on it alone hid it from every client.
    shared_editor: Arc<Mutex<HashMap<String, String>>>,
    /// Peers with a raised hand, per room. Same reason: without this a joiner
    /// sees every hand as lowered. Entries are dropped when the peer leaves.
    raised_hands: Arc<Mutex<HashMap<String, HashSet<String>>>>,
    /// Shared database pool used to persist denormalized live occupancy.
    db_pool: PgPool,
}

impl WebSocketManager {
    /// Creates a new manager with empty sessions and rooms.
    pub fn new(db_pool: PgPool) -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            rooms: Arc::new(Mutex::new(HashMap::new())),
            pending: Arc::new(Mutex::new(HashMap::new())),
            host_peers: Arc::new(Mutex::new(HashMap::new())),
            screen_shares: Arc::new(Mutex::new(HashMap::new())),
            recordings: Arc::new(Mutex::new(HashMap::new())),
            host_absent_since: Arc::new(Mutex::new(HashMap::new())),
            presented_docs: Arc::new(Mutex::new(HashMap::new())),
            shared_editor: Arc::new(Mutex::new(HashMap::new())),
            raised_hands: Arc::new(Mutex::new(HashMap::new())),
            db_pool,
        }
    }
}

const MAX_ROOM_USERS: usize = 5;

/// How long a session survives after the host leaves before the server ends it.
///
/// "Leave Call" is deliberately temporary: the lawyer can step out and rejoin, and
/// clients stay in the room meanwhile to finish session business — notably downloading
/// documents created during the call. Only an explicit "End Session", or this window
/// elapsing, actually ends the session. Override with `SESSION_HOST_GRACE_SECS`.
fn host_absence_grace() -> Duration {
    Duration::from_secs(
        std::env::var("SESSION_HOST_GRACE_SECS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(3600),
    )
}

/// Server-to-client ping cadence. Browser WebSocket responds to Ping frames automatically.
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(20);
/// Close the connection if no Pong received within this window.
const CLIENT_TIMEOUT: Duration = Duration::from_secs(45);

fn parse_room_id(room_id: &str) -> Option<i32> {
    room_id.parse::<i32>().ok()
}

/// Splits a room snapshot into the two parallel maps the frontend expects on
/// "room-participants": display names (existing contract, unchanged shape) and
/// npubs (new, additive field consumed by pairwise room-chat MLS session setup).
fn split_snapshot(
    snapshot: &HashMap<String, RoomParticipant>,
) -> (HashMap<String, String>, HashMap<String, Option<String>>) {
    let mut names = HashMap::with_capacity(snapshot.len());
    let mut npubs = HashMap::with_capacity(snapshot.len());
    for (peer_id, participant) in snapshot {
        names.insert(peer_id.clone(), participant.display_name.clone());
        npubs.insert(peer_id.clone(), participant.npub.clone());
    }
    (names, npubs)
}

async fn adjust_room_presence(pool: PgPool, room_id: &str, delta: i32, source: &str) {
    let Some(room_id_i32) = parse_room_id(room_id) else {
        warn!(
            room_id,
            source, "[presence] failed to adjust room count: invalid room id"
        );
        return;
    };

    // Atomic increment/decrement avoids races when multiple join/leave events are in-flight.
    let result = sqlx::query!(
        "UPDATE rooms SET user_count = GREATEST(user_count + $1, 0) WHERE room_id = $2",
        delta,
        room_id_i32
    )
    .execute(&pool)
    .await;

    match result {
        Ok(_) => info!(
            room_id = room_id_i32,
            delta, source, "[presence] room occupancy adjusted"
        ),
        Err(err) => {
            error!(room_id = room_id_i32, delta, source, error = %err, "[presence] failed adjusting room occupancy")
        }
    }
}

/// Reconciles persisted room presence at server startup.
///
/// Since active websocket sessions start empty on fresh boot, persisted room
/// occupancy is reset so stale counts (for example false 5/5) are healed.
pub async fn reconcile_room_presence_on_startup(pool: &PgPool) -> Result<u64, sqlx::Error> {
    // Reset stale user counts only — preserve `active` which reflects lawyer login state.
    let result = sqlx::query!("UPDATE rooms SET user_count = 0 WHERE user_count <> 0")
        .execute(pool)
        .await?;

    let rows_affected = result.rows_affected();
    info!(rows_affected, "[presence] startup reconciliation complete");
    Ok(rows_affected)
}

impl WebSocketManager {
    /// Tears a session down: broadcasts `session-ended` to everyone still in the room,
    /// drops the room and its host/absence bookkeeping, and reconciles the DB count.
    ///
    /// Shared by the host's explicit "End Session" and by the host-absence sweep, so the
    /// two cannot drift into ending sessions differently. Authorization is the caller's
    /// job — the `EndSession` handler checks the sender is the host; the sweep has no
    /// sender to check, since it fires precisely because the host is gone.
    fn end_session_for_room(&self, room_id: &str, source: &str) {
        let peer_ids_in_room: Vec<String> = {
            let mut rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
            let ids = rooms
                .get(room_id)
                .map(|r| r.keys().cloned().collect())
                .unwrap_or_default();
            rooms.remove(room_id);
            ids
        };

        {
            let mut host_peers = self.host_peers.lock().unwrap_or_else(|p| p.into_inner());
            host_peers.remove(room_id);
        }

        {
            let mut absent = self
                .host_absent_since
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            absent.remove(room_id);
        }

        {
            let mut presented = self
                .presented_docs
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            presented.remove(room_id);
            let mut editor = self.shared_editor.lock().unwrap_or_else(|p| p.into_inner());
            editor.remove(room_id);
            let mut recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            recordings.remove(room_id);
            let mut hands = self.raised_hands.lock().unwrap_or_else(|p| p.into_inner());
            hands.remove(room_id);
            // Every other piece of replayed room state was cleared here and this one was not,
            // so ending a session while sharing left the entry behind. It is replayed to
            // whoever joins next, who then enters spotlight mode for a peer that no longer
            // exists: a blank tile where the shared screen should be, with their own camera
            // pushed down into the thumbnail strip beneath it.
            let mut shares = self.screen_shares.lock().unwrap_or_else(|p| p.into_inner());
            shares.remove(room_id);
        }

        let recipients: Vec<(String, _)> = {
            let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
            peer_ids_in_room
                .iter()
                .filter_map(|id| sessions.get(id).map(|addr| (id.clone(), addr.clone())))
                .collect()
        };

        // Hand the next session a clean Yjs namespace. Done here rather than in the
        // EndSession handler because the absent-host sweep ends sessions through this same
        // function — bumping in the handler alone would give an expired session's
        // successor the previous client's documents and chat.
        //
        // The bump must land BEFORE anyone is told the session ended: `session-ended` is
        // what sends a client back to rejoin, and rejoining reads the epoch. So the
        // broadcast rides inside this future rather than racing it, and a failed bump
        // still ends the session — leaving everyone stuck in a dead room would be worse
        // than a shared namespace.
        let room_id_i32 = parse_room_id(room_id);
        let pool = self.db_pool.clone();
        let room_id_owned = room_id.to_string();
        actix::spawn(async move {
            if let Some(id) = room_id_i32 {
                if let Err(e) = sqlx::query!(
                    "UPDATE rooms SET session_epoch = session_epoch + 1 WHERE room_id = $1",
                    id
                )
                .execute(&pool)
                .await
                {
                    error!(error = ?e, room_id = id, "[session] failed to bump session epoch");
                }
            }

            let session_ended_content = json!({ "type": "session-ended" }).to_string();
            for (peer_id, addr) in recipients {
                let _ = addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(peer_id),
                    room_id: room_id_owned.clone(),
                    content: session_ended_content.clone(),
                });
            }
        });

        // Decrement DB count for each peer that was removed from the room.
        let peer_count = peer_ids_in_room.len() as i32;
        if peer_count > 0 {
            let pool = self.db_pool.clone();
            let room_id_for_sync = room_id.to_string();
            let source = source.to_string();
            actix_web::rt::spawn(async move {
                adjust_room_presence(pool, &room_id_for_sync, -peer_count, &source).await;
            });
        }

        info!(
            room_id,
            peer_count, source, "[session] room torn down; session-ended queued"
        );
    }

    /// Ends any session whose host has been absent longer than the grace window.
    ///
    /// "Leave Call" is temporary by design — the lawyer may step out and rejoin, and
    /// clients stay meanwhile to finish session business such as downloading documents.
    /// This is the backstop for the host who never returns, so clients get an end card
    /// instead of waiting in the room indefinitely.
    fn expire_absent_host_sessions(&self) {
        let grace = host_absence_grace();
        let expired: Vec<String> = {
            let absent = self
                .host_absent_since
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            absent
                .iter()
                .filter(|(_, since)| since.elapsed() >= grace)
                .map(|(room_id, _)| room_id.clone())
                .collect()
        };

        for room_id in expired {
            info!(
                room_id,
                grace_secs = grace.as_secs(),
                "[session] host absent past grace window — ending session"
            );
            self.end_session_for_room(&room_id, "host-absence-timeout");
        }
    }

    /// Zeroes out DB `user_count` for any room that has no active in-memory sessions.
    ///
    /// Called on startup and every 60 s to heal counts left behind by crashes,
    /// stale TCP connections, or any other source of drift. Active rooms are
    /// intentionally left alone — their counts are maintained by `adjust_room_presence`.
    fn reconcile_stale_counts(&self) {
        let active_rooms: Vec<i32> = {
            let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
            rooms
                .keys()
                .filter_map(|id| id.parse::<i32>().ok())
                .collect()
        };
        let pool = self.db_pool.clone();
        actix_web::rt::spawn(async move {
            let result = if active_rooms.is_empty() {
                sqlx::query!("UPDATE rooms SET user_count = 0 WHERE user_count <> 0")
                    .execute(&pool)
                    .await
            } else {
                sqlx::query!(
                    "UPDATE rooms SET user_count = 0 WHERE user_count <> 0 AND NOT (room_id = ANY($1))",
                    &active_rooms
                )
                .execute(&pool)
                .await
            };
            match result {
                Ok(r) if r.rows_affected() > 0 => info!(
                    rows = r.rows_affected(),
                    "[presence] stale room counts zeroed"
                ),
                Ok(_) => {}
                Err(e) => error!(error = %e, "[presence] reconcile failed"),
            }
        });
    }
}

impl Actor for WebSocketManager {
    type Context = Context<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        // Heal any stale DB counts immediately on startup, then every 60 s.
        self.reconcile_stale_counts();
        ctx.run_interval(Duration::from_secs(60), |act, _| {
            act.reconcile_stale_counts();
            act.expire_absent_host_sessions();
        });
    }
}

/// Individual WebSocket session actor for a specific connection.
///
/// Manages the lifecycle of a single WebSocket connection and communicates
/// with the `WebSocketManager` for signaling.
pub struct WebSocketSession {
    /// Peer ID assigned to this session.
    id: Option<String>,
    /// Address of the central `WebSocketManager`.
    manager: Addr<WebSocketManager>,
    /// ID of the room this session belongs to.
    room_id: String,
    /// Last heartbeat received — used to detect dead connections.
    hb: Instant,
    /// Authenticated account behind this socket, bound from the access token at upgrade
    /// time in [`ws_index`]. Never client-supplied over the wire.
    user_id: i32,
}

/// Whether an authenticated account owns the room it is connected to.
///
/// Free function so the rule can be tested without standing up an actor. `rooms.room_id` IS
/// the owning lawyer's `users.id` — the same identity `room_auth::room_access` uses for its
/// host path — so this needs nothing but the token's `user_id` and the room name off the URL.
///
/// A room id that will not parse is not this user's room: the upgrade handler already rejected
/// anything non-numeric, so reaching here with one means something is wrong, and the safe
/// answer to "are you the host" is no.
fn owns_room(user_id: i32, room_id: &str) -> bool {
    room_id.parse::<i32>().is_ok_and(|id| id == user_id)
}

impl WebSocketSession {
    /// This socket's account is the lawyer whose room this is.
    fn is_owning_lawyer(&self) -> bool {
        owns_room(self.user_id, &self.room_id)
    }
}

impl Actor for WebSocketSession {
    type Context = ws::WebsocketContext<Self>;

    fn started(&mut self, ctx: &mut Self::Context) {
        ctx.run_interval(HEARTBEAT_INTERVAL, |act, ctx| {
            if Instant::now().duration_since(act.hb) > CLIENT_TIMEOUT {
                warn!(peer_id = ?act.id, room_id = act.room_id, "[ws] heartbeat timeout, closing connection");
                ctx.stop();
                return;
            }
            ctx.ping(b"");
        });
    }

    fn stopping(&mut self, _: &mut Self::Context) -> actix::Running {
        if let Some(ref id) = self.id {
            println!("Session {} stopping from room {}", id, self.room_id);
            self.manager.do_send(UnregisterSession {
                id: id.clone(),
                room_id: self.room_id.clone(),
            });
        }
        actix::Running::Stop
    }
}

/// Actix message to register a new session with the manager.
#[derive(Message)]
#[rtype(result = "()")]
pub struct RegisterSession {
    /// The unique peer ID.
    pub id: String,
    /// The recipient address to send messages back to the session.
    pub addr: Recipient<WebRTCMessage>,
    /// The room ID the session is joining.
    pub room_id: String,
    /// The human-readable display name sent by the client.
    pub display_name: String,
    /// Role of the joining peer ("admin" for lawyer, None for client).
    pub role: Option<String>,
    /// Stable Nostr identity (npub) of the joining peer, if known — opaque
    /// pass-through, not validated. Used by the frontend for pairwise room-chat.
    pub npub: Option<String>,
}

/// Actix message: admin requests to end the session for all participants.
#[derive(Message)]
#[rtype(result = "()")]
pub struct EndSession {
    pub from_peer_id: Option<String>,
    pub room_id: String,
}

/// Actix message to unregister a session when it disconnects.
#[derive(Message)]
#[rtype(result = "()")]
pub struct UnregisterSession {
    /// The unique peer ID.
    pub id: String,
    /// The room ID the session is leaving.
    pub room_id: String,
}

/// Actix message: client is knocking (waiting in lobby).
#[derive(Message)]
#[rtype(result = "()")]
pub struct KnockSession {
    pub id: String,
    pub addr: Recipient<WebRTCMessage>,
    pub room_id: String,
    pub display_name: String,
    /// Authenticated account behind the knocking peer, carried so the admit path can write
    /// a durable `room_admissions` row against a real identity rather than an ephemeral
    /// peer id.
    pub user_id: i32,
}

/// Actix message: lawyer admits or denies a knocking peer.
#[derive(Message)]
#[rtype(result = "()")]
pub struct AdmitOrDeny {
    pub target_id: String,
    pub room_id: String,
    pub admit: bool,
}

/// Generic WebRTC signaling message.
#[derive(Clone, Message, Debug)]
#[rtype(result = "()")]
pub struct WebRTCMessage {
    /// Sender peer ID.
    pub from: String,
    /// Recipient peer ID (if None, typically treated as broadcast).
    pub to: Option<String>,
    /// Room context for the message.
    pub room_id: String,
    /// JSON content of the signal (offer, answer, candidate).
    pub content: String,
}

/// Broadcasts a raw JSON payload to every peer in a room except the sender.
/// Used for screen-share-start / screen-share-stop room-wide notifications.
#[derive(Message, Clone)]
#[rtype(result = "()")]
pub struct ScreenShareBroadcast {
    pub room_id: String,
    pub from_peer_id: String,
    pub content: String,
}

/// Actix message: a participant started or stopped recording the room.
///
/// Separate from `ScreenShareBroadcast` rather than folded into it because the two retain
/// different shapes — recording tracks the recorder's peer id so a mid-recording
/// disconnect can clear it — and because conflating them would put screen share one
/// refactor away from breaking.
#[derive(Message)]
#[rtype(result = "()")]
pub struct RecordingBroadcast {
    pub room_id: String,
    pub from_peer_id: String,
    pub content: String,
}

/// Broadcasts a raw JSON payload to every peer in a room except the sender, with
/// no side-effect state — unlike ScreenShareBroadcast, which also tracks
/// late-joiner replay state keyed on the payload's content. Used for raise-hand
/// / lower-hand, where there is nothing to replay to a peer who joins afterward.
#[derive(Message, Clone)]
#[rtype(result = "()")]
pub struct RoomBroadcast {
    pub room_id: String,
    pub from_peer_id: String,
    pub content: String,
}

// Handlers for Manager
impl Handler<RegisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: RegisterSession, _: &mut Self::Context) {
        info!(
            peer_id = msg.id,
            room_id = msg.room_id,
            display_name = msg.display_name,
            "[presence] register session request"
        );
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut rooms = self
            .rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        // Reap peers whose WebSocket actor is gone before counting occupancy.
        //
        // `already_in_room` below is a peerId lookup, but PeerJS issues a NEW peerId on
        // every reconnect — so a rejoining person is never recognised as themselves.
        // Their previous entry lingers, keeps consuming a slot, and after MAX_ROOM_USERS
        // rejoins the room is permanently "full" for everyone, the host included (the
        // host then gets `room-full` and loses their own room). Reaping on liveness
        // reclaims those slots precisely — unlike matching on display_name, it never
        // evicts a live participant who happens to share a name with someone else.
        //
        // The peer currently registering is excluded: its old addr is dead by
        // definition on a reconnect that reuses the same peerId, and reaping it would
        // only broadcast a bogus user-left (survivors tear down the MediaConnection and
        // re-dial) plus a -1/+1 pair against the DB counter. It is re-inserted below.
        let stale_peers: Vec<(String, String)> = rooms
            .get(&msg.room_id)
            .map(|room| {
                room.iter()
                    .filter(|(peer_id, _)| **peer_id != msg.id)
                    .filter(|(peer_id, _)| {
                        sessions
                            .get(*peer_id)
                            .map(|addr| !addr.connected())
                            .unwrap_or(true)
                    })
                    // main's npub work changed the room map's value from a bare
                    // display name to RoomParticipant; the reap only needs the name.
                    .map(|(peer_id, participant)| {
                        (peer_id.clone(), participant.display_name.clone())
                    })
                    .collect()
            })
            .unwrap_or_default();

        if !stale_peers.is_empty() {
            if let Some(room) = rooms.get_mut(&msg.room_id) {
                for (peer_id, _) in &stale_peers {
                    room.remove(peer_id);
                }
            }
            for (peer_id, _) in &stale_peers {
                sessions.remove(peer_id);
                warn!(
                    peer_id = peer_id,
                    room_id = msg.room_id,
                    "[presence] reaped stale peer with a closed socket"
                );
            }

            // A reaped peer left the room just as surely as one that unregistered, so
            // mirror UnregisterSession's decrement — otherwise the re-insert below
            // counts as a brand-new peer and the DB counter ratchets up on every blip.
            for _ in &stale_peers {
                let pool = self.db_pool.clone();
                let room_id_for_sync = msg.room_id.clone();
                actix_web::rt::spawn(async move {
                    adjust_room_presence(pool, &room_id_for_sync, -1, "ws-reap").await;
                });
            }

            // If the reaped peer was the host, mirror the disconnect path's host
            // bookkeeping: without it host_peers still names a dead peerId, so the
            // host-absence sweep never starts and EndSession authz matches nobody.
            let reaped_host = {
                let mut host_peers = self.host_peers.lock().unwrap_or_else(|p| p.into_inner());
                let was_host = host_peers
                    .get(&msg.room_id)
                    .map(|h| stale_peers.iter().any(|(peer_id, _)| peer_id == h))
                    .unwrap_or(false);
                if was_host {
                    host_peers.remove(&msg.room_id);
                }
                was_host
            };
            if reaped_host {
                self.host_absent_since
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .insert(msg.room_id.clone(), Instant::now());
            }

            // Tell whoever is still here, so the ghost's tile and roster row disappear.
            let survivors: Vec<String> = rooms
                .get(&msg.room_id)
                .map(|r| r.keys().cloned().collect())
                .unwrap_or_default();
            for (peer_id, name) in &stale_peers {
                for survivor in &survivors {
                    if let Some(addr) = sessions.get(survivor) {
                        let _ = addr.try_send(WebRTCMessage {
                            from: peer_id.clone(),
                            to: Some(survivor.clone()),
                            room_id: msg.room_id.clone(),
                            content: json!({
                                "type": "user-left",
                                "from": peer_id,
                                "displayName": name
                            })
                            .to_string(),
                        });
                    }
                }
            }
            // Suppressed when the host is the one registering: PeerJS hands out a fresh
            // peerId per reconnect, so the host's own rejoin reaps its old entry and the
            // banner would flash host-left → host-joined for no reason. The is_admin
            // block below re-registers host_peers and clears the absence clock.
            if reaped_host && msg.role.as_deref() != Some("admin") {
                for survivor in &survivors {
                    if let Some(addr) = sessions.get(survivor) {
                        let _ = addr.try_send(WebRTCMessage {
                            from: "server".to_string(),
                            to: Some(survivor.clone()),
                            room_id: msg.room_id.clone(),
                            content: json!({ "type": "host-left" }).to_string(),
                        });
                    }
                }
            }
        }

        // Get existing peers BEFORE adding the new user
        let existing_peers: Vec<(String, RoomParticipant)> = rooms
            .get(&msg.room_id)
            .map(|room| {
                room.iter()
                    .map(|(peer_id, participant)| (peer_id.clone(), participant.clone()))
                    .collect()
            })
            .unwrap_or_default();

        // A re-registering peer (same peerId) doesn't consume an additional slot.
        let already_in_room = rooms
            .get(&msg.room_id)
            .map(|r| r.contains_key(&msg.id))
            .unwrap_or(false);

        if !already_in_room && existing_peers.len() >= MAX_ROOM_USERS {
            warn!(
                peer_id = msg.id,
                room_id = msg.room_id,
                "[presence] registration rejected: room full"
            );
            let _ = msg.addr.try_send(WebRTCMessage {
                from: "server".to_string(),
                to: Some(msg.id.clone()),
                room_id: msg.room_id.clone(),
                content: json!({ "type": "room-full", "message": "Room is full" }).to_string(),
            });
            return;
        }

        // Now add the new session
        sessions.insert(msg.id.clone(), msg.addr.clone());
        let room = rooms.entry(msg.room_id.clone()).or_default();
        // HashMap::insert returns None if the key is new, Some(old) if it already existed.
        // Only increment the DB counter for genuinely new peers — re-registrations from
        // the client retry timer must not inflate user_count.
        let is_new_peer = room
            .insert(
                msg.id.clone(),
                RoomParticipant {
                    display_name: msg.display_name.clone(),
                    npub: msg.npub.clone(),
                },
            )
            .is_none();
        let room_snapshot = room.clone();

        let new_count = room.len() as i32;

        // When the room just reached capacity, drain any clients waiting in the lobby.
        // sessions and rooms are already held; pending is locked here — safe because
        // Actix actors are single-threaded (no concurrent handler execution).
        if new_count as usize == MAX_ROOM_USERS {
            let pending_to_reject: Vec<(String, Recipient<WebRTCMessage>)> = {
                let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
                let to_reject: Vec<(String, Recipient<WebRTCMessage>)> = pending
                    .iter()
                    .filter(|(_, p)| p.room_id == msg.room_id)
                    .map(|(id, p)| (id.clone(), p.addr.clone()))
                    .collect();
                for (id, _) in &to_reject {
                    pending.remove(id);
                }
                to_reject
            };

            for (pending_peer_id, pending_addr) in &pending_to_reject {
                let _ = pending_addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(pending_peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content: serde_json::json!({ "type": "room-full", "message": "This session is full." }).to_string(),
                });
                for peer_id in room_snapshot.keys() {
                    if let Some(addr) = sessions.get(peer_id) {
                        let _ = addr.try_send(WebRTCMessage {
                            from: pending_peer_id.clone(),
                            to: Some(peer_id.clone()),
                            room_id: msg.room_id.clone(),
                            content: serde_json::json!({
                                "type": "knock-cancelled",
                                "from": pending_peer_id,
                            })
                            .to_string(),
                        });
                    }
                }
            }
            if !pending_to_reject.is_empty() {
                info!(
                    room_id = msg.room_id,
                    count = pending_to_reject.len(),
                    "[lobby] room full, drained pending knock requests"
                );
            }
        }

        // Track the host (admin) peer for this room.
        let is_admin = msg.role.as_deref() == Some("admin");
        if is_admin {
            let mut host_peers = self.host_peers.lock().unwrap_or_else(|p| p.into_inner());
            host_peers.insert(msg.room_id.clone(), msg.id.clone());
            drop(host_peers);
            // Host is back inside the grace window — stop the expiry clock so the
            // sweep leaves this session alone.
            self.host_absent_since
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(&msg.room_id);
        }

        if is_new_peer {
            let pool = self.db_pool.clone();
            let room_id_for_sync = msg.room_id.clone();
            actix_web::rt::spawn(async move {
                adjust_room_presence(pool, &room_id_for_sync, 1, "ws-register").await;
            });
        }
        info!(
            peer_id = msg.id,
            room_id = msg.room_id,
            user_count = new_count,
            is_new_peer,
            is_admin,
            "[presence] session registered"
        );

        // 1. Notify existing peers about the NEW user (and host-joined if admin)
        for (peer_id, _) in existing_peers.iter() {
            if let Some(addr) = sessions.get(peer_id) {
                let content = json!({
                    "type": "new-user",
                    "from": msg.id,
                    "displayName": msg.display_name,
                    "npub": msg.npub,
                })
                .to_string();
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content,
                });
                // If this is the admin/lawyer rejoining, dismiss the host-absent banner on all clients.
                if is_admin {
                    let host_joined_content = json!({
                        "type": "host-joined",
                        "from": msg.id,
                        "displayName": msg.display_name,
                    })
                    .to_string();
                    let _ = addr.try_send(WebRTCMessage {
                        from: msg.id.clone(),
                        to: Some(peer_id.clone()),
                        room_id: msg.room_id.clone(),
                        content: host_joined_content,
                    });
                }
            }
        }

        // 2. Notify the NEW user about all EXISTING peers
        for (peer_id, participant) in existing_peers.iter() {
            let content = json!({
                "type": "new-user",
                "from": peer_id,
                "displayName": participant.display_name,
                "npub": participant.npub,
            })
            .to_string();
            let _ = msg.addr.try_send(WebRTCMessage {
                from: peer_id.clone(),
                to: Some(msg.id.clone()),
                room_id: msg.room_id.clone(),
                content,
            });
        }

        // 2c. Replay the shared editor's open state — a joiner who missed the
        // editor-open would otherwise sit looking at video while everyone else edits.
        {
            let editor = self.shared_editor.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(content) = editor.get(&msg.room_id) {
                let _ = msg.addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(msg.id.clone()),
                    room_id: msg.room_id.clone(),
                    content: content.clone(),
                });
            }
        }

        // 2d. Replay the presented document and any raised hands, for the same
        // reason as the screen share below: these are room state, and a joiner
        // that only ever receives *changes* would render them as absent.
        {
            let presented = self
                .presented_docs
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            if let Some(content) = presented.get(&msg.room_id) {
                let _ = msg.addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(msg.id.clone()),
                    room_id: msg.room_id.clone(),
                    content: content.clone(),
                });
            }
        }
        {
            let hands = self.raised_hands.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(set) = hands.get(&msg.room_id) {
                for peer_id in set.iter() {
                    let _ = msg.addr.try_send(WebRTCMessage {
                        from: peer_id.clone(),
                        to: Some(msg.id.clone()),
                        room_id: msg.room_id.clone(),
                        content: json!({ "type": "raise-hand", "from": peer_id }).to_string(),
                    });
                }
            }
        }

        // 2b. Replay active screen share to the new joiner if one is in progress.
        {
            let screen_shares = self.screen_shares.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(content) = screen_shares.get(&msg.room_id) {
                let _ = msg.addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(msg.id.clone()),
                    room_id: msg.room_id.clone(),
                    content: content.clone(),
                });
            }
        }

        // 2c. Tell a new joiner if the room is already being recorded. Without this someone
        //     who joins mid-recording is recorded with no indication at all.
        {
            let recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            if let Some((_, content)) = recordings.get(&msg.room_id) {
                let _ = msg.addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(msg.id.clone()),
                    room_id: msg.room_id.clone(),
                    content: content.clone(),
                });
            }
        }

        // 3. Send authoritative room snapshot to every member to self-heal missed incremental events.
        let (snapshot_names, snapshot_npubs) = split_snapshot(&room_snapshot);
        for peer_id in room_snapshot.keys() {
            if let Some(addr) = sessions.get(peer_id) {
                let content = json!({
                    "type": "room-participants",
                    "participants": snapshot_names.clone(),
                    "participantNpubs": snapshot_npubs.clone(),
                })
                .to_string();
                let _ = addr.try_send(WebRTCMessage {
                    from: "server".to_string(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content,
                });
            }
        }

        // 4. Replay any pending knock requests to the newly joined peer so they can
        //    admit clients who knocked before anyone was in the room.
        //    Skipped for re-registrations (is_new_peer = false) to prevent duplicate
        //    knock cards appearing in the UI on the lawyer's side.
        if is_new_peer {
            let pending_in_room: Vec<(String, String)> = {
                let pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
                pending
                    .iter()
                    .filter(|(_, p)| p.room_id == msg.room_id)
                    .map(|(id, p)| (id.clone(), p.display_name.clone()))
                    .collect()
            };
            for (pending_peer_id, pending_display_name) in &pending_in_room {
                let _ = msg.addr.try_send(WebRTCMessage {
                    from: pending_peer_id.clone(),
                    to: Some(msg.id.clone()),
                    room_id: msg.room_id.clone(),
                    content: serde_json::json!({
                        "type": "knock",
                        "from": pending_peer_id,
                        "displayName": pending_display_name,
                    })
                    .to_string(),
                });
            }
            if !pending_in_room.is_empty() {
                info!(
                    peer_id = msg.id,
                    room_id = msg.room_id,
                    count = pending_in_room.len(),
                    "[lobby] replayed pending knocks to newly joined peer"
                );
            }
        }
    }
}

impl Handler<UnregisterSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: UnregisterSession, _: &mut Self::Context) {
        info!(
            peer_id = msg.id,
            room_id = msg.room_id,
            "[presence] unregister session request"
        );
        // A hand stays raised until its owner lowers it, so a peer that leaves mid-raise
        // would otherwise be replayed to every future joiner as still raising.
        {
            let mut hands = self.raised_hands.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(set) = hands.get_mut(&msg.room_id) {
                set.remove(&msg.id);
            }
        }

        // A recorder that drops without sending `recording-stop` (tab crash, network loss)
        // would otherwise leave every future joiner told they are being recorded.
        let recorder_left = {
            let mut recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            if recordings
                .get(&msg.room_id)
                .is_some_and(|(peer, _)| peer == &msg.id)
            {
                recordings.remove(&msg.room_id);
                true
            } else {
                false
            }
        };

        // Same hazard as the recorder above, with a worse symptom: a sharer who drops without
        // sending `screen-share-stop` leaves the entry behind, and it is replayed to whoever
        // joins next — who then spotlights a peer that no longer exists and sees a blank tile
        // with their own camera pushed into the strip beneath it.
        let sharer_left = {
            let mut shares = self.screen_shares.lock().unwrap_or_else(|p| p.into_inner());
            let is_sharer = shares.get(&msg.room_id).is_some_and(|content| {
                serde_json::from_str::<serde_json::Value>(content)
                    .ok()
                    .and_then(|v| v.get("from").and_then(|f| f.as_str().map(str::to_owned)))
                    .is_some_and(|from| from == msg.id)
            });
            if is_sharer {
                shares.remove(&msg.room_id);
            }
            is_sharer
        };

        if sharer_left {
            let stop = json!({ "type": "screen-share-stop", "from": msg.id }).to_string();
            let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
            let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(room_peers) = rooms.get(&msg.room_id) {
                for peer_id in room_peers.keys() {
                    if *peer_id == msg.id {
                        continue;
                    }
                    if let Some(addr) = sessions.get(peer_id) {
                        let _ = addr.try_send(WebRTCMessage {
                            from: msg.id.clone(),
                            to: Some(peer_id.clone()),
                            room_id: msg.room_id.clone(),
                            content: stop.clone(),
                        });
                    }
                }
            }
        }

        // Clearing the server's copy is not enough: everyone already in the room is
        // holding the banner in their own state and would keep it for the rest of the
        // session. Tell them the recording ended.
        if recorder_left {
            let stop = json!({ "type": "recording-stop", "from": msg.id }).to_string();
            let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
            let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(room_peers) = rooms.get(&msg.room_id) {
                for peer_id in room_peers.keys() {
                    if *peer_id == msg.id {
                        continue;
                    }
                    if let Some(addr) = sessions.get(peer_id) {
                        let _ = addr.try_send(WebRTCMessage {
                            from: msg.id.clone(),
                            to: Some(peer_id.clone()),
                            room_id: msg.room_id.clone(),
                            content: stop.clone(),
                        });
                    }
                }
            }
        }

        // Remove from pending in case the peer disconnects while waiting in the lobby.
        // Notify room members so they can remove the stale knock request from their UI.
        let was_pending = {
            let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
            pending.remove(&msg.id).is_some()
        };

        if was_pending {
            let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
            let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(room) = rooms.get(&msg.room_id) {
                for peer_id in room.keys() {
                    if let Some(addr) = sessions.get(peer_id) {
                        let _ = addr.try_send(WebRTCMessage {
                            from: msg.id.clone(),
                            to: Some(peer_id.clone()),
                            room_id: msg.room_id.clone(),
                            content: serde_json::json!({
                                "type": "knock-cancelled",
                                "from": msg.id,
                            })
                            .to_string(),
                        });
                    }
                }
            }
            info!(
                peer_id = msg.id,
                room_id = msg.room_id,
                "[lobby] pending peer disconnected, knock-cancelled sent to room"
            );
        }
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&msg.id);
        let sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let mut rooms = self
            .rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let mut removed_participant: Option<RoomParticipant> = None;
        let mut new_count = 0_i32;
        let mut was_host = false;

        let mut room_snapshot_after_leave: Option<HashMap<String, RoomParticipant>> = None;

        if let Some(room) = rooms.get_mut(&msg.room_id) {
            removed_participant = room.remove(&msg.id);
            new_count = room.len() as i32;

            let broadcast_name = removed_participant
                .as_ref()
                .map(|p| p.display_name.clone())
                .unwrap_or_else(|| "Participant".to_string());

            // Check if the leaving peer was the host before broadcasting.
            {
                let mut host_peers = self.host_peers.lock().unwrap_or_else(|p| p.into_inner());
                if host_peers
                    .get(&msg.room_id)
                    .map(|h| h == &msg.id)
                    .unwrap_or(false)
                {
                    host_peers.remove(&msg.room_id);
                    was_host = true;
                    // Start the grace clock. The session stays alive so clients can finish
                    // session business (downloading documents) and the host can rejoin;
                    // the sweep ends it if they never do.
                    self.host_absent_since
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .insert(msg.room_id.clone(), Instant::now());
                }
            }

            for peer_id in room.keys() {
                if let Some(addr) = sessions.get(peer_id) {
                    let _ = addr.try_send(WebRTCMessage {
                        from: msg.id.clone(),
                        to: Some(peer_id.clone()),
                        room_id: msg.room_id.clone(),
                        content: json!({ "type": "user-left", "from": msg.id, "displayName": broadcast_name }).to_string(),
                    });
                    // Notify clients that the lawyer has temporarily left so they show the banner.
                    if was_host {
                        let _ = addr.try_send(WebRTCMessage {
                            from: "server".to_string(),
                            to: Some(peer_id.clone()),
                            room_id: msg.room_id.clone(),
                            content: json!({ "type": "host-left" }).to_string(),
                        });
                    }
                }
            }

            if room.is_empty() {
                rooms.remove(&msg.room_id);
            } else {
                room_snapshot_after_leave = Some(room.clone());
            }
        }

        if let Some(snapshot) = room_snapshot_after_leave {
            let (snapshot_names, snapshot_npubs) = split_snapshot(&snapshot);
            for peer_id in snapshot.keys() {
                if let Some(addr) = sessions.get(peer_id) {
                    let content = json!({
                        "type": "room-participants",
                        "participants": snapshot_names.clone(),
                        "participantNpubs": snapshot_npubs.clone(),
                    })
                    .to_string();
                    let _ = addr.try_send(WebRTCMessage {
                        from: "server".to_string(),
                        to: Some(peer_id.clone()),
                        room_id: msg.room_id.clone(),
                        content,
                    });
                }
            }
        }

        drop(rooms);
        drop(sessions);

        // Only decrement the DB counter if this peer was actually registered in the room.
        // Pending clients (waiting in lobby) and peers who never completed join must not
        // affect the count — they were never incremented.
        if removed_participant.is_some() {
            let pool = self.db_pool.clone();
            let room_id_for_sync = msg.room_id.clone();
            actix_web::rt::spawn(async move {
                adjust_room_presence(pool, &room_id_for_sync, -1, "ws-unregister").await;
            });
        }

        info!(
            peer_id = msg.id,
            room_id = msg.room_id,
            display_name = removed_participant
                .map(|p| p.display_name)
                .unwrap_or_else(|| "unknown".to_string()),
            user_count = new_count,
            was_host,
            "[presence] session unregistered"
        );
    }
}

impl Handler<KnockSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: KnockSession, _: &mut Self::Context) {
        info!(
            peer_id = msg.id,
            room_id = msg.room_id,
            display_name = msg.display_name,
            "[lobby] knock received"
        );

        let existing_peers: Vec<(String, RoomParticipant)> = {
            let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
            rooms
                .get(&msg.room_id)
                .map(|r| r.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
                .unwrap_or_default()
        };

        // Room at capacity — reject immediately. Don't queue in pending or notify the lawyer.
        if existing_peers.len() >= MAX_ROOM_USERS {
            warn!(
                peer_id = msg.id,
                room_id = msg.room_id,
                "[lobby] knock rejected: room full"
            );
            let _ = msg.addr.try_send(WebRTCMessage {
                from: "server".to_string(),
                to: Some(msg.id.clone()),
                room_id: msg.room_id.clone(),
                content:
                    serde_json::json!({ "type": "room-full", "message": "This session is full." })
                        .to_string(),
            });
            return;
        }

        // Queue the knocking client in pending and notify any existing room members.
        // When the room is empty the notification loop is a no-op — the client waits
        // until the lawyer joins, at which point RegisterSession replays pending knocks.
        {
            let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
            pending.insert(
                msg.id.clone(),
                PendingPeer {
                    addr: msg.addr.clone(),
                    display_name: msg.display_name.clone(),
                    room_id: msg.room_id.clone(),
                    user_id: msg.user_id,
                },
            );
        }

        let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        for (peer_id, _) in &existing_peers {
            if let Some(addr) = sessions.get(peer_id) {
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content: serde_json::json!({
                        "type": "knock",
                        "from": msg.id,
                        "displayName": msg.display_name,
                    })
                    .to_string(),
                });
            }
        }

        // Confirm to the knocking client that they are queued. The client only
        // transitions to "waiting" state after receiving this — preventing a flash
        // of "Waiting for admission" when the server is about to send "room-full".
        let _ = msg.addr.try_send(WebRTCMessage {
            from: "server".to_string(),
            to: Some(msg.id.clone()),
            room_id: msg.room_id.clone(),
            content: serde_json::json!({ "type": "knock-accepted" }).to_string(),
        });
    }
}

impl Handler<AdmitOrDeny> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: AdmitOrDeny, _: &mut Self::Context) {
        info!(
            target_id = msg.target_id,
            room_id = msg.room_id,
            admit = msg.admit,
            "[lobby] admit/deny"
        );

        let entry = {
            let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
            pending.remove(&msg.target_id)
        };

        let Some(peer) = entry else {
            warn!(
                target_id = msg.target_id,
                "[lobby] admit/deny for unknown pending peer, ignoring"
            );
            return;
        };
        let addr = peer.addr;

        // Persist the host's decision. This is what lets an admitted walk-in — someone with
        // no booking at all — reach the room's Yjs documents, which are authorized out of
        // process by yjs-server.cjs and so cannot see this actor's in-memory lobby state.
        // It also survives a reconnect, so a client whose call outlives the booking grace
        // window is not dropped on the next network flip.
        //
        // Best-effort: a failure here degrades to "they must knock again", which is
        // recoverable, whereas failing the admit signal would strand them in the lobby.
        if msg.admit {
            if let Some(room_id_i32) = parse_room_id(&msg.room_id) {
                let pool = self.db_pool.clone();
                let user_id = peer.user_id;
                actix::spawn(async move {
                    if let Err(e) = record_admission(&pool, room_id_i32, user_id).await {
                        error!(error = ?e, room_id = room_id_i32, user_id, "[lobby] failed to record admission");
                    }
                });
            }
        }

        // Only signal the client. Registration happens when they send `join` afterward.
        let response_type = if msg.admit { "admitted" } else { "denied" };
        let _ = addr.try_send(WebRTCMessage {
            from: "server".to_string(),
            to: Some(msg.target_id.clone()),
            room_id: msg.room_id.clone(),
            content: serde_json::json!({ "type": response_type }).to_string(),
        });

        info!(
            target_id = msg.target_id,
            room_id = msg.room_id,
            admit = msg.admit,
            "[lobby] signal sent to pending peer"
        );
    }
}

impl Handler<EndSession> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: EndSession, _: &mut Self::Context) {
        let from_id = match &msg.from_peer_id {
            Some(id) => id.clone(),
            None => {
                warn!(
                    room_id = msg.room_id,
                    "[session] end-session ignored: no peer id"
                );
                return;
            }
        };

        // Only the host is allowed to end the session.
        let is_host = {
            let host_peers = self.host_peers.lock().unwrap_or_else(|p| p.into_inner());
            host_peers
                .get(&msg.room_id)
                .map(|h| h == &from_id)
                .unwrap_or(false)
        };

        if !is_host {
            warn!(
                peer_id = from_id,
                room_id = msg.room_id,
                "[session] end-session rejected: sender is not host"
            );
            return;
        }

        info!(
            peer_id = from_id,
            room_id = msg.room_id,
            "[session] ending session for all participants"
        );

        self.end_session_for_room(&msg.room_id, "ws-end-session");
    }
}

impl Handler<WebRTCMessage> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, _: &mut Self::Context) {
        let msg_clone = msg.clone();
        info!(from = msg.from, to = ?msg.to, room_id = msg.room_id, "[ws] route message");
        if let Some(to_id) = msg.to {
            if let Some(addr) = self
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .get(&to_id)
            {
                let _ = addr.try_send(msg_clone);
            }
        }
    }
}

impl Handler<RecordingBroadcast> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: RecordingBroadcast, _: &mut Self::Context) {
        {
            let mut recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            if msg.content.contains("\"recording-start\"") {
                recordings.insert(
                    msg.room_id.clone(),
                    (msg.from_peer_id.clone(), msg.content.clone()),
                );
            } else {
                // Only the peer that started it may stop it. Removing unconditionally let
                // any participant suppress the "you are being recorded" indicator for the
                // whole room, including everyone who joined later.
                let owned_by_sender = recordings
                    .get(&msg.room_id)
                    .is_some_and(|(peer, _)| peer == &msg.from_peer_id);
                if !owned_by_sender {
                    warn!(
                        room_id = msg.room_id,
                        from = msg.from_peer_id,
                        "[ws] ignoring recording-stop from a peer that is not the recorder"
                    );
                    return;
                }
                recordings.remove(&msg.room_id);
            }
        }

        let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        let Some(room_peers) = rooms.get(&msg.room_id) else {
            return;
        };
        info!(
            room_id = msg.room_id,
            from = msg.from_peer_id,
            "[ws] broadcasting recording signal to room"
        );
        for peer_id in room_peers.keys() {
            if *peer_id == msg.from_peer_id {
                continue;
            }
            if let Some(addr) = sessions.get(peer_id) {
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.from_peer_id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content: msg.content.clone(),
                });
            }
        }
    }
}

impl Handler<ScreenShareBroadcast> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: ScreenShareBroadcast, _: &mut Self::Context) {
        {
            let mut screen_shares = self.screen_shares.lock().unwrap_or_else(|p| p.into_inner());
            if msg.content.contains("\"screen-share-start\"") {
                screen_shares.insert(msg.room_id.clone(), msg.content.clone());
            } else {
                screen_shares.remove(&msg.room_id);
            }
        }
        let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        let Some(room_peers) = rooms.get(&msg.room_id) else {
            return;
        };
        info!(
            room_id = msg.room_id,
            from = msg.from_peer_id,
            "[ws] broadcasting screen-share signal to room"
        );
        for peer_id in room_peers.keys() {
            if *peer_id == msg.from_peer_id {
                continue;
            }
            if let Some(addr) = sessions.get(peer_id) {
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.from_peer_id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content: msg.content.clone(),
                });
            }
        }
    }
}

impl Handler<RoomBroadcast> for WebSocketManager {
    type Result = ();

    fn handle(&mut self, msg: RoomBroadcast, _: &mut Self::Context) {
        // Retain what a late joiner would otherwise never learn. Matched on the
        // raw payload, the same way ScreenShareBroadcast tracks its own state.
        if msg.content.contains("\"present-doc\"") {
            let mut presented = self
                .presented_docs
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            presented.insert(msg.room_id.clone(), msg.content.clone());
        } else if msg.content.contains("\"stop-present-doc\"") {
            let mut presented = self
                .presented_docs
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            presented.remove(&msg.room_id);
        } else if msg.content.contains("\"editor-open\"") {
            let mut editor = self.shared_editor.lock().unwrap_or_else(|p| p.into_inner());
            editor.insert(msg.room_id.clone(), msg.content.clone());
        } else if msg.content.contains("\"editor-close\"") {
            let mut editor = self.shared_editor.lock().unwrap_or_else(|p| p.into_inner());
            editor.remove(&msg.room_id);
        } else if msg.content.contains("\"raise-hand\"") {
            let mut hands = self.raised_hands.lock().unwrap_or_else(|p| p.into_inner());
            hands
                .entry(msg.room_id.clone())
                .or_default()
                .insert(msg.from_peer_id.clone());
        } else if msg.content.contains("\"lower-hand\"") {
            let mut hands = self.raised_hands.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(set) = hands.get_mut(&msg.room_id) {
                set.remove(&msg.from_peer_id);
            }
        }

        let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        let Some(room_peers) = rooms.get(&msg.room_id) else {
            return;
        };
        info!(
            room_id = msg.room_id,
            from = msg.from_peer_id,
            "[ws] broadcasting room-wide signal"
        );
        for peer_id in room_peers.keys() {
            if *peer_id == msg.from_peer_id {
                continue;
            }
            if let Some(addr) = sessions.get(peer_id) {
                let _ = addr.try_send(WebRTCMessage {
                    from: msg.from_peer_id.clone(),
                    to: Some(peer_id.clone()),
                    room_id: msg.room_id.clone(),
                    content: msg.content.clone(),
                });
            }
        }
    }
}

// Client message types
#[derive(Deserialize)]
struct ClientSignal {
    r#type: String,
    from: String,
    to: Option<String>,
    room_id: String,
    content: String,
}

#[derive(Deserialize)]
struct JoinMessage {
    r#type: String,
    room: String,
    #[serde(rename = "peerId")]
    peerId: String,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    role: Option<String>,
    /// Stable Nostr identity of the joining peer, if known. Opaque pass-through,
    /// same trust model as display_name — not validated server-side.
    npub: Option<String>,
}

#[derive(Deserialize)]
struct EndSessionMessage {
    r#type: String,
    room: String,
    #[serde(rename = "peerId")]
    peer_id: String,
}

/// A rebuilt PeerJS peer announcing the id it just abandoned.
#[derive(Deserialize)]
struct PeerReplacedMessage {
    #[serde(rename = "oldPeerId")]
    old_peer_id: String,
}

#[derive(Deserialize)]
struct KnockMessage {
    r#type: String,
    room: String,
    #[serde(rename = "peerId")]
    peer_id: String,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
}

#[derive(Deserialize)]
struct AdmitDenyMessage {
    r#type: String,
    room: String,
    to: String,
}

// WebSocket message handling
impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for WebSocketSession {
    fn handle(&mut self, msg: Result<ws::Message, ws::ProtocolError>, ctx: &mut Self::Context) {
        match msg {
            Ok(ws::Message::Ping(bytes)) => {
                self.hb = Instant::now();
                ctx.pong(&bytes);
            }
            Ok(ws::Message::Pong(_)) => {
                self.hb = Instant::now();
            }
            Ok(ws::Message::Close(reason)) => {
                ctx.close(reason);
                ctx.stop();
            }
            Ok(ws::Message::Text(text)) => {
                info!(payload = %text, "[ws] received text message");

                // Peek at the type field first to avoid struct-level ambiguity (knock/join share the same fields).
                let msg_type = serde_json::from_str::<serde_json::Value>(&text)
                    .ok()
                    .and_then(|v| v["type"].as_str().map(|s| s.to_string()))
                    .unwrap_or_default();

                match msg_type.as_str() {
                    "join" => {
                        if let Ok(join) = serde_json::from_str::<JoinMessage>(&text) {
                            if join.room != self.room_id {
                                warn!(
                                    peer_id = join.peerId,
                                    claimed_room_id = join.room,
                                    socket_room_id = self.room_id,
                                    "[ws] join room mismatch, using socket room id"
                                );
                            }
                            let display_name = join
                                .display_name
                                .unwrap_or_else(|| "Participant".to_string());
                            info!(peer_id = join.peerId, room_id = self.room_id, display_name, role = ?join.role, "[presence] join websocket message received");
                            self.id = Some(join.peerId.clone());
                            self.manager.do_send(RegisterSession {
                                id: join.peerId,
                                addr: ctx.address().recipient(),
                                room_id: self.room_id.clone(),
                                display_name,
                                role: join.role,
                                npub: join.npub,
                            });
                        }
                    }
                    "end-session" => {
                        if let Ok(es) = serde_json::from_str::<EndSessionMessage>(&text) {
                            info!(
                                peer_id = es.peer_id,
                                room_id = self.room_id,
                                "[session] end-session websocket message received"
                            );
                            self.manager.do_send(EndSession {
                                from_peer_id: Some(es.peer_id),
                                room_id: self.room_id.clone(),
                            });
                        }
                    }
                    // The client rebuilt its PeerJS peer over this same socket, so it now has
                    // a new peer id and the old one is dead. Nothing else can clear it: the
                    // stale-peer reap skips ids whose socket is still connected, and this one
                    // is — so without this the abandoned id sat in the roster consuming a room
                    // slot and being re-dialled forever.
                    //
                    // Only the caller's own current id may be dropped, or a participant could
                    // evict anyone from the roster by naming their peer id.
                    "peer-replaced" => {
                        if let Ok(pr) = serde_json::from_str::<PeerReplacedMessage>(&text) {
                            if self.id.as_deref() == Some(pr.old_peer_id.as_str()) {
                                info!(
                                    peer_id = pr.old_peer_id,
                                    room_id = self.room_id,
                                    "[presence] dropping peer id replaced by a rebuild"
                                );
                                self.manager.do_send(UnregisterSession {
                                    id: pr.old_peer_id,
                                    room_id: self.room_id.clone(),
                                });
                                self.id = None;
                            } else {
                                warn!(
                                    claimed = pr.old_peer_id,
                                    actual = ?self.id,
                                    room_id = self.room_id,
                                    "[presence] ignoring peer-replaced for an id the sender does not hold"
                                );
                            }
                        }
                    }
                    "knock" => {
                        if let Ok(knock) = serde_json::from_str::<KnockMessage>(&text) {
                            let display_name = knock
                                .display_name
                                .unwrap_or_else(|| "Participant".to_string());
                            info!(
                                peer_id = knock.peer_id,
                                room_id = self.room_id,
                                display_name,
                                "[lobby] knock websocket message received"
                            );
                            self.id = Some(knock.peer_id.clone());
                            self.manager.do_send(KnockSession {
                                id: knock.peer_id,
                                addr: ctx.address().recipient(),
                                room_id: self.room_id.clone(),
                                display_name,
                                user_id: self.user_id,
                            });
                        }
                    }
                    "admit" | "deny" => {
                        if let Ok(ad) = serde_json::from_str::<AdmitDenyMessage>(&text) {
                            info!(
                                target_id = ad.to,
                                room_id = self.room_id,
                                admit = (ad.r#type == "admit"),
                                "[lobby] admit/deny websocket message received"
                            );
                            self.manager.do_send(AdmitOrDeny {
                                target_id: ad.to,
                                room_id: self.room_id.clone(),
                                admit: ad.r#type == "admit",
                            });
                        }
                    }
                    "recording-start" | "recording-stop" => {
                        let from_peer_id = self.id.clone().unwrap_or_default();
                        // Only the room's own lawyer may announce a recording.
                        //
                        // `recording-stop` was already guarded downstream, but through the
                        // unguarded start any participant could plant themselves as the
                        // recorder and then legitimately stop it — clearing the "you are
                        // being recorded" banner for the whole room while the lawyer was
                        // still recording. Since recording itself happens on the recorder's
                        // own machine and no server can prevent it, that banner is the
                        // entire disclosure, and one any participant can switch off is not
                        // a disclosure at all.
                        //
                        // Checked against the JWT's `user_id`, not the `role` the client
                        // sent with its join: `rooms.room_id` IS the owning lawyer's
                        // `users.id`, so host-ness is provable from the token alone. That is
                        // the same test `room_auth::room_access` makes, and it does not
                        // depend on `host_peers`, which is seeded from a client-supplied
                        // field.
                        if !self.is_owning_lawyer() {
                            warn!(
                                peer_id = from_peer_id,
                                room_id = self.room_id,
                                user_id = self.user_id,
                                msg_type = msg_type.as_str(),
                                "[ws] ignoring recording signal from a peer that is not the room's lawyer"
                            );
                            return;
                        }
                        info!(
                            peer_id = from_peer_id,
                            room_id = self.room_id,
                            msg_type = msg_type.as_str(),
                            "[ws] recording signal received, broadcasting to room"
                        );
                        self.manager.do_send(RecordingBroadcast {
                            room_id: self.room_id.clone(),
                            from_peer_id,
                            content: text.to_string(),
                        });
                    }
                    "screen-share-start" | "screen-share-stop" => {
                        let from_peer_id = self.id.clone().unwrap_or_default();
                        info!(
                            peer_id = from_peer_id,
                            room_id = self.room_id,
                            msg_type = msg_type.as_str(),
                            "[ws] screen-share signal received, broadcasting to room"
                        );
                        self.manager.do_send(ScreenShareBroadcast {
                            room_id: self.room_id.clone(),
                            from_peer_id,
                            content: text.to_string(),
                        });
                    }
                    "raise-hand" | "lower-hand" | "present-doc" | "stop-present-doc"
                    | "editor-open" | "editor-close" => {
                        let from_peer_id = self.id.clone().unwrap_or_default();
                        info!(
                            peer_id = from_peer_id,
                            room_id = self.room_id,
                            msg_type = msg_type.as_str(),
                            "[ws] room signal received, broadcasting to room"
                        );
                        self.manager.do_send(RoomBroadcast {
                            room_id: self.room_id.clone(),
                            from_peer_id,
                            content: text.to_string(),
                        });
                    }
                    _ => {
                        if let Ok(parsed) = serde_json::from_str::<ClientSignal>(&text) {
                            self.manager.do_send(WebRTCMessage {
                                from: parsed.from,
                                to: parsed.to,
                                room_id: parsed.room_id,
                                content: parsed.content,
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

impl Handler<WebRTCMessage> for WebSocketSession {
    type Result = ();

    fn handle(&mut self, msg: WebRTCMessage, ctx: &mut ws::WebsocketContext<Self>) {
        info!(session_id = ?self.id, payload = msg.content, "[ws] sending message to session");
        ctx.text(msg.content);
    }
}

/// Actix message: is this document the one currently on the room's stage?
///
/// Exists so the download handler can answer "may this participant fetch these bytes?" without
/// widening access generally. Presenting a document already shows it to everyone in the room,
/// so fetching *that* document is not a new disclosure — fetching any other still is.
///
/// Read from the same `presented_docs` map the socket maintains, which is authoritative: it is
/// what a late joiner is replayed, so it is exactly what the room can currently see.
#[derive(Message)]
#[rtype(result = "bool")]
pub struct IsDocumentPresented {
    pub room_id: String,
    pub document_id: i64,
}

impl Handler<IsDocumentPresented> for WebSocketManager {
    type Result = bool;

    fn handle(&mut self, msg: IsDocumentPresented, _: &mut Self::Context) -> bool {
        let presented = self
            .presented_docs
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let Some(raw) = presented.get(&msg.room_id) else {
            return false;
        };
        // The map holds the raw broadcast payload, so the id is read back out of it rather
        // than tracked separately — one source, nothing to fall out of step.
        serde_json::from_str::<serde_json::Value>(raw)
            .ok()
            .and_then(|v| {
                v.get("doc")
                    .and_then(|d| d.get("id"))
                    .and_then(|i| i.as_i64())
            })
            .is_some_and(|id| id == msg.document_id)
    }
}

/// Actix message: HTTP handler queries in-memory room occupancy (bypasses stale DB count).
#[derive(Message)]
#[rtype(result = "usize")]
pub struct GetRoomOccupancy {
    pub room_id: String,
}

impl Handler<GetRoomOccupancy> for WebSocketManager {
    type Result = usize;

    fn handle(&mut self, msg: GetRoomOccupancy, _: &mut Self::Context) -> usize {
        let rooms = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        rooms.get(&msg.room_id).map(|r| r.len()).unwrap_or(0)
    }
}

/// HTTP handler: returns the live in-memory occupancy for a room.
///
/// Used by the client pre-join capacity check so it reads the authoritative
/// WebSocket state rather than the potentially-stale DB `user_count` column.
pub async fn get_room_occupancy(
    path: web::Path<(String,)>,
    manager: web::Data<actix::Addr<WebSocketManager>>,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let (room_id,) = path.into_inner();
    let room_id_for_epoch = room_id.clone();
    let count = manager
        .send(GetRoomOccupancy { room_id })
        .await
        .map_err(|e| {
            error!(error = %e, "[presence] get_room_occupancy actor send failed");
            ApiError::Internal("Could not read room occupancy".into())
        })?;

    // Session epoch rides along on the occupancy fetch the room already performs before
    // rendering, so isolating sessions costs no extra round trip. Read here rather than
    // from the actor because the actor holds no DB pool and occupancy is answered from
    // memory — see adjust_room_presence for the same split.
    let session_epoch = match parse_room_id(&room_id_for_epoch) {
        Some(id) => sqlx::query_scalar!("SELECT session_epoch FROM rooms WHERE room_id = $1", id)
            .fetch_optional(pool.get_ref())
            .await
            .map_err(|e| {
                error!(error = %e, room_id = id, "[presence] session epoch lookup failed");
                ApiError::Db(e)
            })?,
        None => None,
    };

    // No epoch means no room. Answering with a usable default would let the caller fall
    // back to a bare room-id doc name, silently reinstating the cross-session leak the
    // epoch exists to close — so this fails closed instead.
    let Some(session_epoch) = session_epoch else {
        return Err(ApiError::NotFound("Room not found".into()));
    };

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "count": count,
        "session_epoch": session_epoch,
    })))
}

/// Actix-web handler for upgrading HTTP requests to WebSockets.
///
/// Mounts at `/ws/{room_id}` and initializes a `WebSocketSession`.
/// Access token as a query param — browsers cannot set headers on `new WebSocket(...)`.
///
/// Deliberately not imported from `websockets::chat`: that module's `TokenQuery` has a
/// private field and is unreadable from here. `Option` so a token-less connect returns the
/// `{error, code, details}` contract rather than actix's default query-extractor 400.
#[derive(Deserialize)]
pub struct TokenQuery {
    token: Option<String>,
}

pub async fn ws_index(
    req: HttpRequest,
    stream: web::Payload,
    path: web::Path<(String,)>,
    query: web::Query<TokenQuery>,
    manager: web::Data<Addr<WebSocketManager>>,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let (room_id,) = path.into_inner();
    let Some(room_id_i32) = parse_room_id(&room_id) else {
        warn!(
            room_id,
            "[ws] websocket rejected due to invalid room id format"
        );
        return Err(ApiError::BadRequest("Invalid room ID".into()));
    };

    // This socket was entirely unauthenticated until now: room ids are sequential integers
    // (rooms.room_id is a FK to users.id), so anyone who could reach the port could join
    // any room's presence, signalling and lobby by guessing a number.
    let Some(token) = query.token.as_deref() else {
        warn!(room_id = room_id_i32, "[ws] websocket rejected: no token");
        return Err(ApiError::Unauthorized("Access token required.".into()));
    };
    let claims = decode_access_token(token).map_err(|e| {
        warn!(error = ?e, room_id = room_id_i32, "[ws] websocket rejected: invalid token");
        ApiError::Unauthorized("Invalid or expired token.".into())
    })?;
    if claims.token_type != "access" {
        return Err(ApiError::Unauthorized("Access token required.".into()));
    }

    // Authentication only, NOT `room_access`. This socket carries the knock/admit lobby, so
    // an unbooked client must be able to connect in order to knock at all — gating here on a
    // booking would mean the host's Admit button could only confirm what the calendar
    // already allowed, silently killing walk-in consultations. Confidentiality is enforced
    // one layer in, on the Yjs document socket, which does consult `room_access`.
    if !account_is_active(pool.get_ref(), claims.user_id).await? {
        warn!(
            user_id = claims.user_id,
            room_id = room_id_i32,
            "[ws] websocket rejected: inactive or unknown account"
        );
        return Err(ApiError::Forbidden("Account is not active.".into()));
    }

    let room_exists = sqlx::query!("SELECT room_id FROM rooms WHERE room_id = $1", room_id_i32)
        .fetch_optional(pool.get_ref())
        .await;

    match room_exists {
        Ok(Some(_)) => {}
        Ok(None) => {
            warn!(
                room_id = room_id_i32,
                "[ws] websocket rejected for missing room"
            );
            return Err(ApiError::NotFound("Room not found".into()));
        }
        Err(err) => {
            error!(room_id = room_id_i32, error = %err, "[ws] websocket rejected due to room lookup failure");
            return Err(ApiError::Db(err));
        }
    }

    info!(room_id, "[ws] establishing websocket connection");

    match ws::start(
        WebSocketSession {
            id: None,
            manager: manager.get_ref().clone(),
            room_id,
            hb: Instant::now(),
            user_id: claims.user_id,
        },
        &req,
        stream,
    ) {
        Ok(resp) => Ok(resp),
        Err(err) => {
            error!(error = ?err, "[ws] websocket start failed");
            Err(ApiError::Internal(
                "Could not establish WebSocket connection".into(),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The rule behind the recording guard.
    ///
    /// These are about the *bypass*, not about parsing: before the guard existed, any
    /// participant could send `recording-start`, plant themselves in `recordings` as the
    /// recorder, then send `recording-stop` — which passed the ownership check, because they
    /// now owned the entry they had just planted — and the "you are being recorded" banner
    /// cleared for everyone while the lawyer was still recording.
    mod owns_room {
        use super::*;

        #[test]
        fn the_room_id_is_the_owning_lawyers_user_id() {
            assert!(owns_room(42, "42"));
        }

        #[test]
        fn a_participant_in_someone_elses_room_does_not_own_it() {
            // The client in room 42 — exactly the account that could clear the banner.
            assert!(!owns_room(7, "42"));
        }

        #[test]
        fn another_lawyer_does_not_own_this_room() {
            // Being a lawyer is not the test; being *this* room's lawyer is.
            assert!(!owns_room(43, "42"));
        }

        #[test]
        fn a_room_id_that_is_not_a_number_is_never_owned() {
            // Fails closed. The upgrade handler rejects non-numeric rooms, so reaching here
            // with one means something is wrong and "yes, you are the host" is the one answer
            // that must not come back.
            for room in ["", "abc", "42abc", " 42", "42 ", "9999999999999999999999"] {
                assert!(!owns_room(42, room), "{room:?} must not read as owned");
            }
        }

        #[test]
        fn an_explicitly_signed_room_id_is_still_that_room() {
            // Rust's integer parser accepts a leading `+`, and so does the room lookup in
            // `ws_index` — so "+42" and "42" are the same room, and answering differently
            // here would make the guard disagree with the room the socket is actually in.
            assert!(owns_room(42, "+42"));
        }

        #[test]
        fn negative_and_zero_ids_still_have_to_match() {
            assert!(owns_room(-1, "-1"));
            assert!(!owns_room(0, "42"));
        }
    }
}
