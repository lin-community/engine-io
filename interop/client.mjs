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

function assert(cond, msg) {
  if (!cond) fail(msg);
}

const expectedOpen = new Set(["hello", "binary", "echoPolling", "echoBinary", "upgrade", "echoWs", "quit"]);

socket = new Socket(`http://127.0.0.1:${port}`, {
  path: "/socket.io/",
  transports: ["polling", "websocket"],
  upgrade: true,
  reconnection: false,
});

let sid = "";
let gotHello = false;
let gotBinary = false;
let gotEchoPolling = false;
let gotEchoBinary = false;
let upgraded = false;
let gotEchoWs = false;
let closed = false;
let sentQuit = false;
let step = "open";

const stepOpenTimer = stepTimeout("open");
const stepMessageTimer = stepTimeout("identify");

function advance(name) {
  step = name;
}

function checkClose() {
  if (closed && sentQuit && gotHello && gotBinary && gotEchoPolling && gotEchoBinary && upgraded && gotEchoWs) {
    clearTimeout(totalTimer);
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

let msgTimer = null;
function stepTimeoutReset(name) {
  if (msgTimer) clearTimeout(msgTimer);
  msgTimer = setTimeout(() => {
    if (!finished) fail(`step timeout: ${name} (step=${step}, gotHello=${gotHello}, gotBinary=${gotBinary}, gotEchoPolling=${gotEchoPolling}, gotEchoBinary=${gotEchoBinary}, upgraded=${upgraded}, gotEchoWs=${gotEchoWs}, closed=${closed})`);
  }, 5000);
}

function countOfBinary(u8, expected) {
  if (!(u8 instanceof Uint8Array)) return false;
  if (u8.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (u8[i] !== expected[i]) return false;
  }
  return true;
}

socket.on("message", (data) => {
  if (typeof data === "string") {
    if (!gotHello) {
      if (data !== `hello ${sid}`) {
        fail(`expected hello ${sid}, got ${data}`);
        return;
      }
      gotHello = true;
      advance("binary");
      return;
    }
    if (!gotEchoPolling) {
      if (data !== "abc") {
        fail(`expected echo abc, got ${data}`);
        return;
      }
      gotEchoPolling = true;
      advance("echoBinary");
      socket.send(new Uint8Array([5, 6, 7]));
      return;
    }
    if (upgraded && !gotEchoWs) {
      if (data !== "ws") {
        fail(`expected echo ws, got ${data}`);
        return;
      }
      gotEchoWs = true;
      advance("quit");
      sentQuit = true;
      socket.send("quit");
      return;
    }
  } else {
    const u8 = new Uint8Array(data);
    if (!gotBinary && countOfBinary(u8, [1, 2, 3, 4])) {
      gotBinary = true;
      advance("echoPolling");
      socket.send("echo:abc");
      return;
    }
    if (!gotEchoBinary && countOfBinary(u8, [5, 6, 7])) {
      gotEchoBinary = true;
      advance("upgrade");
      return;
    }
    fail(`unexpected binary message: ${Array.from(u8)}`);
  }
});

socket.on("upgrade", () => {
  if (!gotHello || !gotBinary || !gotEchoPolling || !gotEchoBinary) {
    fail("upgrade arrived before polling message assertions completed");
    return;
  }
  if (socket.transport?.name !== "websocket") {
    fail(`transport after upgrade should be websocket, got ${socket.transport?.name}`);
    return;
  }
  upgraded = true;
  advance("echoWs");
  socket.send("echo:ws");
});

socket.on("close", (reason) => {
  closed = true;
  if (!sentQuit) {
    fail(`unexpected close before quit: ${reason}`);
    return;
  }
  checkClose();
});

socket.on("error", (err) => {
  fail(`socket error: ${err?.message || String(err)}`);
});

setTimeout(() => {
  if (!finished && !failed) {
    if (!closed) fail("did not close after quit");
  }
}, 25000);
