//! Records who each person in a video call is connected to, and whether sound and picture get
//! through each way. This runs when the user is in a video call, without them doing anything.
//! People report that they cannot see or hear someone, that a person joined but never
//! appeared, or that one tile stays frozen while everyone else is fine.
//!
//! The browser reports its own view of each link; this module adds the server's view of who
//! is in the room. A member the browser never mentions is a pair that was never introduced,
//! which no browser can report on its own.

use serde::Deserialize;

use super::audio_health::{fmt_call_time, short_id, token, Line, LineCtx};

/// 8 links of about 200 bytes each plus the header; anything larger is not from our client.
pub const MAX_REPORT_BYTES: usize = 4 * 1024;
pub const MAX_LINKS: usize = 8;

#[derive(Debug, Deserialize)]
pub struct ConnReport {
    pub trigger: String,
    pub signaling: String,
    pub browser: BrowserReport,
    #[serde(default)]
    pub links: Vec<LinkReport>,
}

#[derive(Debug, Deserialize)]
pub struct BrowserReport {
    pub name: String,
    pub major: Option<u16>,
}

#[derive(Debug, Deserialize)]
pub struct LinkReport {
    pub p: String,
    pub state: String,
    pub ice: String,
    pub path: String,
    pub audio: String,
    pub video: String,
    /// Absent from a browser still on the build before these fields existed.
    #[serde(default = "dash")]
    pub vcodec: String,
    #[serde(default = "dash")]
    pub vdec: String,
    #[serde(default)]
    pub dials: u32,
    pub offer: String,
}

fn dash() -> String {
    "-".to_string()
}

pub fn parse_conn_report(text: &str) -> Option<ConnReport> {
    if text.len() > MAX_REPORT_BYTES {
        return None;
    }
    let mut report: ConnReport = serde_json::from_str(text).ok()?;
    report.links.truncate(MAX_LINKS);
    Some(report)
}

/// `+` is outside the token pattern, so the flow words are matched against their fixed set.
fn flow(s: &str) -> &'static str {
    match s {
        "send+recv" => "send+recv",
        "send" => "send",
        "recv" => "recv",
        "none" => "none",
        "unknown" => "unknown",
        _ => "?",
    }
}

fn vcodec(s: &str) -> &'static str {
    match s {
        "vp8" => "vp8",
        "vp9" => "vp9",
        "h264" => "h264",
        "av1" => "av1",
        "-" => "-",
        _ => "?",
    }
}

fn vdec(s: &str) -> &'static str {
    match s {
        "ok" => "ok",
        "stuck" => "stuck",
        "-" => "-",
        _ => "?",
    }
}

/// One line per link the browser reported, then one `state=unseen` line per room member it
/// did not mention. `members` are the other peers in the room by the server's own roster.
pub fn format_conn_lines(
    r: &ConnReport,
    ctx: &LineCtx,
    t_ms: u64,
    members: &[String],
) -> Vec<Line> {
    let signaling = token(&r.signaling);
    let head = format!(
        "[conn] t={} room={} side={} peer={} browser={}/{} signaling={} trigger={}",
        fmt_call_time(t_ms),
        ctx.room,
        ctx.side,
        ctx.peer,
        token(&r.browser.name),
        r.browser.major.map_or("-".to_string(), |m| m.to_string()),
        signaling,
        token(&r.trigger),
    );
    let signaling_bad = signaling != "open";

    let mut lines: Vec<Line> = r
        .links
        .iter()
        .map(|l| {
            let state = token(&l.state);
            let absent = !members.iter().any(|m| *m == l.p);
            // The browser only sends `stuck` once it has held for two of its ticks.
            let decode = vdec(&l.vdec);
            Line {
                warn: signaling_bad || state != "connected" || absent || decode == "stuck",
                text: format!(
                    "{head} | other={} state={state} ice={} path={} audio={} video={} vcodec={} vdec={decode} dials={} offer={}{}",
                    short_id(&l.p),
                    token(&l.ice),
                    token(&l.path),
                    flow(&l.audio),
                    flow(&l.video),
                    vcodec(&l.vcodec),
                    l.dials,
                    token(&l.offer),
                    if absent { " room=absent" } else { "" },
                ),
            }
        })
        .collect();

    lines.extend(
        members
            .iter()
            .filter(|m| !r.links.iter().any(|l| l.p == **m))
            .map(|m| Line {
                warn: true,
                text: format!("{head} | other={} state=unseen", short_id(m)),
            }),
    );

    if lines.is_empty() {
        lines.push(Line {
            warn: signaling_bad,
            text: format!("{head} | other=-"),
        });
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    const CTX: LineCtx = LineCtx {
        room: "22",
        side: "client",
        peer: "22-15-ba",
    };

    const LINK_57: &str = r#"{"p":"22-15-57aa-1111","state":"connected","ice":"connected","path":"direct","audio":"send+recv","video":"send+recv","vcodec":"vp8","vdec":"ok","dials":1,"offer":"ours"}"#;
    const LINK_C9: &str = r#"{"p":"22-15-c9bb-2222","state":"connected","ice":"connected","path":"relay","audio":"recv","video":"none","dials":0,"offer":"theirs"}"#;

    fn report_with(links: &[&str], signaling: &str) -> ConnReport {
        let json = format!(
            r#"{{"type":"conn-report","v":1,"trigger":"change","signaling":"{signaling}","browser":{{"name":"chrome","major":131}},"links":[{}]}}"#,
            links.join(",")
        );
        parse_conn_report(&json).expect("valid report")
    }

    fn members(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn parse_rejects_oversize_and_wrong_types() {
        let big = format!(r#"{{"pad":"{}"}}"#, "x".repeat(MAX_REPORT_BYTES));
        assert!(parse_conn_report(&big).is_none());
        let wrong = r#"{"trigger":"change","signaling":"open","browser":{"name":"chrome","major":"131"},"links":[]}"#;
        assert!(parse_conn_report(wrong).is_none());
    }

    #[test]
    fn caps_links_at_8() {
        let r = report_with(&[LINK_57; 12], "open");
        assert_eq!(r.links.len(), MAX_LINKS);
    }

    #[test]
    fn one_line_per_link_three_person_call() {
        let r = report_with(&[LINK_57, LINK_C9], "open");
        let lines = format_conn_lines(
            &r,
            &CTX,
            12_000,
            &members(&["22-15-57aa-1111", "22-15-c9bb-2222"]),
        );
        assert_eq!(lines.len(), 2);
        assert_eq!(
            lines[0],
            Line {
                warn: false,
                text: "[conn] t=0m12s room=22 side=client peer=22-15-ba browser=chrome/131 signaling=open trigger=change | other=22-15-57 state=connected ice=connected path=direct audio=send+recv video=send+recv vcodec=vp8 vdec=ok dials=1 offer=ours".to_string(),
            }
        );
        assert!(lines[1]
            .text
            .ends_with("| other=22-15-c9 state=connected ice=connected path=relay audio=recv video=none vcodec=- vdec=- dials=0 offer=theirs"));
    }

    #[test]
    fn member_missing_from_report_logs_unseen_warn() {
        let r = report_with(&[], "connecting");
        let lines = format_conn_lines(&r, &CTX, 360_000, &members(&["22-15-57aa-1111"]));
        assert_eq!(lines.len(), 1);
        assert!(lines[0].warn);
        assert_eq!(
            lines[0].text,
            "[conn] t=6m00s room=22 side=client peer=22-15-ba browser=chrome/131 signaling=connecting trigger=change | other=22-15-57 state=unseen"
        );
    }

    #[test]
    fn reported_peer_not_in_room_marks_room_absent() {
        let r = report_with(&[LINK_57], "open");
        let lines = format_conn_lines(&r, &CTX, 0, &[]);
        assert_eq!(lines.len(), 1);
        assert!(lines[0].warn);
        assert!(lines[0].text.ends_with("offer=ours room=absent"));
    }

    #[test]
    fn alone_logs_other_dash() {
        let r = report_with(&[], "open");
        let lines = format_conn_lines(&r, &CTX, 0, &[]);
        assert_eq!(lines.len(), 1);
        assert!(!lines[0].warn);
        assert!(lines[0].text.ends_with("trigger=change | other=-"));
    }

    #[test]
    fn warn_follows_link_state_and_signaling_not_media() {
        let relay_recv_only = report_with(&[LINK_C9], "open");
        let m = members(&["22-15-c9bb-2222"]);
        assert!(!format_conn_lines(&relay_recv_only, &CTX, 0, &m)[0].warn);

        let failed = LINK_C9.replace(r#""state":"connected""#, r#""state":"failed""#);
        let failed = report_with(&[failed.as_str()], "open");
        assert!(format_conn_lines(&failed, &CTX, 0, &m)[0].warn);

        let down = report_with(&[LINK_C9], "down");
        assert!(format_conn_lines(&down, &CTX, 0, &m)[0].warn);
    }

    #[test]
    fn vdec_stuck_line_matches_example_and_warns() {
        let link = r#"{"p":"22-15-ba11-3333","state":"connected","ice":"connected","path":"relay","audio":"send+recv","video":"send+recv","vcodec":"vp8","vdec":"stuck","dials":1,"offer":"ours"}"#;
        let r = report_with(&[link], "open");
        let lines = format_conn_lines(&r, &CTX, 0, &members(&["22-15-ba11-3333"]));
        assert!(lines[0].warn);
        assert!(lines[0].text.ends_with("| other=22-15-ba state=connected ice=connected path=relay audio=send+recv video=send+recv vcodec=vp8 vdec=stuck dials=1 offer=ours"));
    }

    #[test]
    fn vcodec_vdec_default_to_dash_and_never_warn() {
        let r = report_with(&[LINK_C9], "open");
        let line = &format_conn_lines(&r, &CTX, 0, &members(&["22-15-c9bb-2222"]))[0];
        assert!(!line.warn);
        assert!(line.text.contains("vcodec=- vdec=-"));
    }

    #[test]
    fn vcodec_vdec_outside_fixed_set_print_question_mark() {
        let link = LINK_57
            .replace(r#""vcodec":"vp8""#, r#""vcodec":"video/VP8; Juan""#)
            .replace(r#""vdec":"ok""#, r#""vdec":"maybe""#);
        let r = report_with(&[link.as_str()], "open");
        let line = &format_conn_lines(&r, &CTX, 0, &members(&["22-15-57aa-1111"]))[0];
        assert!(line.text.contains("vcodec=? vdec=?"), "{}", line.text);
    }

    #[test]
    fn browser_name_and_major_sanitised() {
        let json = r#"{"trigger":"change","signaling":"open","browser":{"name":"Juan 1.2.3","major":null},"links":[]}"#;
        let r = parse_conn_report(json).unwrap();
        let line = &format_conn_lines(&r, &CTX, 0, &[])[0];
        assert!(line.text.contains("browser=?/-"));
        let huge = r#"{"trigger":"change","signaling":"open","browser":{"name":"chrome","major":99999},"links":[]}"#;
        assert!(parse_conn_report(huge).is_none());
    }

    #[test]
    fn no_npub_ip_or_name_in_lines() {
        let link = LINK_57
            .replace("22-15-57aa-1111", "npub1qyzzhe7gnjfnwyfthzazfw")
            .replace(r#""path":"direct""#, r#""path":"192.168.1.5""#)
            .replace(r#""state":"connected""#, r#""state":"Juan Dela Cruz""#)
            .replace(r#""audio":"send+recv""#, r#""audio":"Juan's AirPods""#);
        let r = report_with(&[link.as_str()], "open");
        for line in format_conn_lines(&r, &CTX, 0, &[]) {
            assert!(!line.text.contains("npub1qyzzhe7"), "{}", line.text);
            assert!(!line.text.contains("192.168"), "{}", line.text);
            assert!(!line.text.contains("Juan"), "{}", line.text);
        }
    }
}
