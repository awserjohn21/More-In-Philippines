"""A live subscription to the relays through `nak req --stream`, and one-shot
lookups through `nak req`.

nak does the websocket and signature work; this keeps it running. It is
restarted when it exits and when it goes quiet: the coordinator renews its
heartbeat every few minutes, so a silent stream means a dead connection, not
an idle CI.
"""

import json
import logging
import os
import selectors
import subprocess
import threading
import time

log = logging.getLogger("deploy-monitor")


def nak_events(command, timeout=45):
    try:
        out = subprocess.run(command, capture_output=True, timeout=timeout).stdout
    except subprocess.TimeoutExpired as e:
        out = e.stdout or b""
    events = []
    for line in out.decode(errors="replace").splitlines():
        try:
            events.append(json.loads(line))
        except ValueError:
            continue
    return events


class RelayStream(threading.Thread):
    def __init__(self, command, on_event, quiet_secs=20 * 60, backoff_secs=10):
        super().__init__(daemon=True)
        self.command = command
        self.on_event = on_event
        self.quiet_secs = quiet_secs
        self.backoff_secs = backoff_secs
        self.stopping = threading.Event()
        self.proc = None
        self.connected = False
        self.last_event = None
        self.restarts = -1
        self.error = None

    def status(self):
        return {"connected": self.connected, "restarts": max(self.restarts, 0), "error": self.error,
                "last_event_at": self.last_event}

    def stop(self):
        self.stopping.set()
        if self.proc and self.proc.poll() is None:
            self.proc.kill()

    def run(self):
        while not self.stopping.is_set():
            self.restarts += 1
            try:
                self.follow()
            except Exception as e:  # shown on the page, retried after the backoff
                self.error = str(e) or type(e).__name__
                log.warning("relay stream: %s", self.error)
            self.connected = False
            self.stopping.wait(self.backoff_secs)

    def follow(self):
        self.proc = subprocess.Popen(self.command(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        fd = self.proc.stdout.fileno()
        sel = selectors.DefaultSelector()
        sel.register(fd, selectors.EVENT_READ)
        buf, quiet_since = b"", time.monotonic()
        try:
            while not self.stopping.is_set():
                if not sel.select(timeout=min(self.quiet_secs, 1)):
                    if time.monotonic() - quiet_since > self.quiet_secs:
                        self.error = f"no events for {self.quiet_secs:g}s; reconnecting"
                        return
                    continue
                chunk = os.read(fd, 65536)
                if not chunk:
                    self.error = f"nak exited ({self.proc.wait()}); reconnecting"
                    return
                self.connected = True
                buf += chunk
                *lines, buf = buf.split(b"\n")
                for line in lines:
                    try:
                        event = json.loads(line)
                    except ValueError:
                        continue
                    quiet_since = time.monotonic()
                    self.last_event = time.time()
                    self.error = None
                    self.on_event(event)
        finally:
            sel.close()
            if self.proc.poll() is None:
                self.proc.kill()
                self.proc.wait()
            self.proc.stdout.close()
