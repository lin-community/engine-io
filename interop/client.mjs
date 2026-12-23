import process from "node:process";
import { Socket } from "engine.io-client";

const port = Number.parseInt(process.argv[2] || "0", 10);
if (!port) {
  console.error("missing port argument");
  process.exit(1);
}

let finished = false;
let failed = false;
let socket = null;

function fail(msg) {
  if (!finished) {
    failed = true;
    finished = true;
    clearTimeout(totalTimer);
    clearTimeout(stepOpenTimer);
    if (msgTimer) clearTimeout(msgTimer);
    console.error("INTEROP FAIL:", msg);
    try {
      socket?.close();
    } catch {}
    setTimeout(() => process.exit(1), 50);
  }
}

const totalTimer = setTimeout(() => fail("overall timeout (30s)"), 30000);

const stepTimeout = (name, ms = 5000) =>
  setTimeout(() => {
    if (!finished) fail(`step timeout: ${name}`);
  }, ms);

const stepOpenTimer = stepTimeout("open", 15000);

let sid = "";
let gotHello = false;
let gotBinary = false;
let gotEchoPolling = false;
let gotEchoBinary = false;
let upgraded = false;
let gotEchoWs = false;
let closed = false;
let sentEchoPolling = false;
let sentEchoBinary = false;
let sentEchoWs = false;
let sentQuit = false;
let step = "open";

let msgTimer = null;
function stepTimeoutReset(name) {
  if (msgTimer) clearTimeout(msgTimer);
  msgTimer = setTimeout(() => {
    if (!finished) {
      fail(
        `step timeout: ${name} (step=${step}, gotHello=${gotHello}, gotBinary=${gotBinary}, gotEchoPolling=${gotEchoPolling}, gotEchoBinary=${gotEchoBinary}, upgraded=${upgraded}, gotEchoWs=${gotEchoWs}, closed=${closed})`,
      );
    }
  }, 10000);
}

function advance(name) {
  step = name;
}

function countOfBinary(u8, expected) {
  if (!(u8 instanceof Uint8Array)) return false;
  if (u8.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (u8[i] !== expected[i]) return false;
  }
  return true;
}

function checkClose() {
  if (closed && sentQuit && gotHello && gotBinary && gotEchoPolling && gotEchoBinary && upgraded && gotEchoWs) {
    clearTimeout(totalTimer);
    clearTimeout(stepOpenTimer);
    if (msgTimer) clearTimeout(msgTimer);
    if (!finished && !failed) {
      finished = true;
      console.log("INTEROP OK");
      try {
        socket.close();
      } catch {}
      process.exit(0);
    }
  }
}

// Engine.IO may upgrade the transport before or after polling echoes complete, and
// pending outbox packets can be flushed over the upgraded WebSocket. Drive the next
// request from whichever assertions have been satisfied so message order is irrelevant.
function maybeAdvance() {
  if (gotBinary && !sentEchoPolling) {
    sentEchoPolling = true;
    advance("echoPolling");
    socket.send("echo:abc");
  }
  if (gotEchoPolling && !sentEchoBinary) {
    sentEchoBinary = true;
    advance("echoBinary");
    socket.send(new Uint8Array([5, 6, 7]));
  }
  if (upgraded && gotEchoBinary && !sentEchoWs) {
    sentEchoWs = true;
    advance("echoWs");
    socket.send("echo:ws");
  }
  if (gotEchoWs && !sentQuit) {
    sentQuit = true;
    advance("quit");
    socket.send("quit");
  }
  checkClose();
}

socket = new Socket(`http://127.0.0.1:${port}`, {
  path: "/socket.io/",
  transports: ["polling", "websocket"],
  upgrade: true,
  reconnection: false,
});

socket.on("open", () => {
  clearTimeout(stepOpenTimer);
  sid = socket.id || "";
  if (sid.length !== 20) {
    fail(`socket.id must be 20 chars, got ${sid}`);
    return;
  }
  advance("hello");
  stepTimeoutReset("messages");
});

socket.on("message", (data) => {
  stepTimeoutReset("messages");
  if (typeof data === "string") {
    if (data.startsWith("hello ")) {
      if (data !== `hello ${sid}`) {
        fail(`expected hello ${sid}, got ${data}`);
        return;
      }
      gotHello = true;
    } else if (data === "abc") {
      gotEchoPolling = true;
    } else if (data === "ws") {
      gotEchoWs = true;
    } else {
      fail(`unexpected text message: ${data}`);
      return;
    }
  } else {
    const u8 = new Uint8Array(data);
    if (countOfBinary(u8, [1, 2, 3, 4])) {
      gotBinary = true;
    } else if (countOfBinary(u8, [5, 6, 7])) {
      gotEchoBinary = true;
    } else {
      fail(`unexpected binary message: ${Array.from(u8)}`);
      return;
    }
  }
  maybeAdvance();
});

socket.on("upgrade", () => {
  if (socket.transport?.name !== "websocket") {
    fail(`transport after upgrade should be websocket, got ${socket.transport?.name}`);
    return;
  }
  upgraded = true;
  stepTimeoutReset("messages");
  maybeAdvance();
});

socket.on("close", (reason) => {
  closed = true;
  if (!sentQuit) {
    fail(`unexpected close before quit: ${reason}`);
    return;
  }
  maybeAdvance();
});

socket.on("error", (err) => {
  fail(`socket error: ${err?.message || String(err)}`);
});

setTimeout(() => {
  if (!finished && !failed) {
    if (!closed) fail("did not close after quit");
  }
}, 25000);
