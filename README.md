# engine-io

English | [简体中文](README.zh-CN.md)

Pure-Lin Engine.IO protocol v4 server transport for Lin: HTTP long-polling, WebSocket, handshake, server-side ping/pong heartbeat, binary messages, and polling-to-WebSocket upgrade. It is the transport layer used by `socket-io` and can also be used directly by other realtime protocols.

- Package: `lin-community/engine-io` `0.1.5`
- Dependency: `lin-community/ws >=0.5.0`, `lin-community/smart-http ^0.1.0` (opt-in `SmartEngineIoAdapter`), standard library (`std.net`, `std.tls`, `std.http`, `std.encoding`, `std.time`, `std.rand`)
- Pure Lin: no FFI, no `unsafe`, no third-party native libraries
- Protocol: Engine.IO protocol **v4** (`engine.io-client@6.x`, verified against `engine.io-client@6.6.3`)

## Install

```toml
[dependencies]
"lin-community/engine-io" = ">=0.1.5"
```

```bash
lin add lin-community/engine-io --version ">=0.1.5"
```

## Quick Start

### Server

```lin
import engine_io

pub fun Main() -> I64 {
	var server = match EngineIoServer.New(EngineIoOptions.Default()) {
		.Ok(s) => s
		.Err(e) => { Println(e.ToString()); return 1 }
	}
	match server.Listen("127.0.0.1", 3000) {
		.Ok(_) => {}
		.Err(e) => { Println(e.ToString()); return 1 }
	}
	match server.Start() {
		.Ok(_) => {}
		.Err(e) => { Println(e.ToString()); return 1 }
	}
	let events = server.Events()
	for true {
		match events.RecvTimeoutMs(100) {
			.Ok(ev) => {
				match ev {
					.Connected{ session: session; sid: sid; transport: _ } => {
						_ = server.Commands().TrySend(EngineIoCommand.SendText{ session: session; text: "hello " + sid })
					}
					.MessageText{ session: session; text: text } => {
						_ = server.Commands().TrySend(EngineIoCommand.SendText{ session: session; text: text })
					}
					.MessageBinary{ session: session; data: data } => {
						_ = server.Commands().TrySend(EngineIoCommand.SendBinary{ session: session; data: data })
					}
					.Disconnected{ session: _; reason: _ } => {}
				}
			}
			.Empty => {}
			.Closed => { break }
		}
	}
	server.Close()
	0
}
```

### Client (WebSocket direct with `ws.Connect`)

```lin
import ws

pub fun Main() -> I64 {
	var conn = match ws.Connect("ws://127.0.0.1:3000/socket.io/?EIO=4&transport=websocket") {
		.Ok(c) => c
		.Err(e) => { Println(e); return 1 }
	}
	conn.SetReadTimeoutMs(3000)
	match conn.ReadEvent() {
		.Ok(.Text(open)) => Println(open)
		_ => {}
	}
	_ = conn.SendText("4hello")
	_ = conn.Close(1000, "bye")
	0
}
```

## API Surface

| Type / Function | Purpose |
| :--- | :--- |
| `EngineIoServer.New(opts)` | Validate options and create bounded channels |
| `EngineIoServer.Listen(host, port)` / `Port()` | Bind TCP listener (`127.0.0.1`, `0.0.0.0`, hostnames) |
| `EngineIoServer.ListenTls(host, port, cfg)` | Bind native `std.tls` TLS 1.3 listener (`wss://` and HTTPS polling) |
| `EngineIoServer.Start()` | Spawn accept loop and single-owner hub |
| `EngineIoServer.Events()` / `Commands()` | Application event receiver / command sender |
| `EngineIoServer.Stats()` | Snapshot `EngineIoStats` (zeros when closed/timed out) |
| `EngineIoServer.Close()` | Idempotent shutdown: close listener and sessions |
| `SmartEngineIoAdapter` (`New`, `ListenAndStart`, `ServeHttp`, `HijackHandler`, `Close`) | Opt-in `smart-http ^0.1.0` host for Engine.IO polling + WebSocket upgrade via `Hijack` (`maxKeepAliveRequests = 0`, RFC 9112 smuggling defense, pooled `RequestCtx` zeroization) |
| `EngineIoOptions.Default()` / `Validate()` | Defaults and strict range checks |
| `EngineIoPacket` + codecs | `EncodePacketText`, `DecodePacketText`, `EncodePollingPayload`, `DecodePollingPayload` |
| `EngineIoSession` | Pure session state, sid `GenerateSid`, `BuildOpenPayload`, heartbeat predicates |
| HTTP wire helpers | `ReadHttpRequest`, `WriteHttpResponse`, `ParseQuery`, `QueryGet`, `SplitPathQuery`, `ErrorResponse` |

### Events

| Event | Fields | Meaning |
| :--- | :--- | :--- |
| `Connected` | `session`, `sid`, `transport` | New polling or WebSocket session established |
| `MessageText` | `session`, `text` | Incoming Engine.IO text message (`4...`) |
| `MessageBinary` | `session`, `data` | Incoming binary message (WS binary frame or polling `b` base64) |
| `Disconnected` | `session`, `reason` | Session closed (`client close`, `ping timeout`, `server close`, `payload too large`, `bad payload`, `message too large`, `protocol error`, ...) |

### Commands

| Command | Effect |
| :--- | :--- |
| `SendText { session, text }` | Send `4<text>` (WS immediately; polling outbox; `Upgrading` queued until upgrade completes) |
| `SendBinary { session, data }` | Send WS binary frame or polling `b<base64>` |
| `BroadcastText { sessions, text }` | Encode unmasked WS frame once via `ws.EncodeServerFrameInto` and fan out `WsOut.PreEncoded` to WS sessions (polling sessions queued normally) |
| `BroadcastBinary { sessions, data }` | Encode unmasked WS binary frame once and fan out `WsOut.PreEncoded` to WS sessions (polling sessions queued normally) |
| `CloseSession { session, reason }` | Close session (WS sends `1` + close frame; pending GET receives `1`) |
| `GetStats { reply }` | Request a `EngineIoStats` snapshot |
| `Shutdown` | Close all sessions (`server close`) and stop the hub |

### Options Defaults

| Field | Default | Validation |
| :--- | :--- | :--- |
| `path` | `"/socket.io/"` | must start with `/` |
| `pingIntervalMs` | `25000` | `>= 10` |
| `pingTimeoutMs` | `20000` | `>= 10` |
| `maxPayloadBytes` | `1000000` | `1024..67108864` |
| `allowPolling` / `allowWebSocket` | `true` / `true` | at least one `true` |
| `maxSessions` | `1024` | `1..65535` |
| `pollingHoldMs` | `20000` | `>= 10` |
| `upgradeTimeoutMs` | `10000` | `>= 10` |
| `maxHttpHeaderBytes` | `8192` | `256..65536` |
| `maxHttpBodyBytes` | `1000000` | `>= 1024` |
| `httpReadTimeoutMs` | `10000` | `>= 10` |
| `corsAllowOrigin` | `"*"` | `""` omits CORS header |
| `eventQueueCap` | `1024` | `16..65536` |
| `commandQueueCap` | `256` | `16..4096` |

Invalid values return `Err(EngineIoError.New(.InvalidConfig, "option <field>: <reason>"))`.

## Protocol Compatibility

- Handshake: `GET /socket.io/?EIO=4&transport=polling` → `200` with `0{"sid":"<20 chars>","upgrades":["websocket"],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}`.
- Transport paths: polling (`GET` pending/handshake, `POST` payload) and WebSocket (`Upgrade: websocket`, `2probe`/`3probe`, `5` upgrade, forwarding polling outbox).
- Server-side heartbeat: server sends `2` (ping) every `pingIntervalMs`; client replies `3` (pong); timeout closes with `ping timeout`. A v3-style client `2<data>` receives `3<data>` without resetting the heartbeat.
- Binary: WS binary frames carry raw bytes; polling uses `'b' + standard base64`, payloads joined with `0x1e`.
- HTTP errors use `{"code":<n>,"message":"<text>"}` with status 400.

| Code | Message |
| :---: | :--- |
| 0 | Transport unknown |
| 1 | Session ID unknown |
| 2 | Bad handshake method |
| 3 | Bad request |
| 4 | Forbidden |
| 5 | Unsupported protocol version |

## Performance Baselines

Measured locally with the isolated official `Lin 0.20.2` toolchain on `aarch64-macos`:

```bash
lin fetch .
lin bench . --samples 5 --time 200ms
```

| Benchmark | Median | Allocs/op | Notes |
| :--- | ---: | ---: | :--- |
| `BenchEncodeDecodePacketText` | `857.7 ns` | 1 | Text packet encode + decode, rotating 8 varied samples |
| `BenchPollingPayload16Packets` | `42.1 us` | 57 | 16 mixed text/binary packets (12 text + 4 binary) encode + decode |
| `BenchSessionTick1000` | `59.8 us` | 0 | 1,000 session heartbeat due/timeout scan, pure no-allocation core |
| `BenchPollingBinaryRoundTrip1KiB` | `28.0 us` | 11 | 1 KiB binary base64 polling round-trip (`34.9 MB/s`) |

These are honest measurements (no DCE, results accumulated into a sink and kept). The polling 16-packet benchmark is intentionally implemented with clean per-packet codec functions and sits above the ~15 us soft reference; `BenchSessionTick1000` is below the ~150 us reference with zero allocations.

## Testing & Interop

- Pure unit tests cover packet/polling golden vectors, malformed payloads, option range validation, session sid/open payload, fake-clock heartbeat and timeout, HTTP request wire parsing (including oversized headers/bodies, bad Content-Length, timeout, leftover), and error response JSON.
- Loopback tests cover polling handshake, handshake errors, post/get, hold Noop, binary both ways, payload too large, bad payload, concurrent GET, heartbeat ping/pong and timeout, direct WS, polling→WS upgrade, upgrade timeout, invalid WS sid, max sessions, server close, client-sent Open protocol error, event queue overflow, slow-consumer backpressure, and the mandatory 8-client concurrent polling→WS upgrade stress test (`TestStressPollingToWsUpgradeConcurrent`).
- Node interop (`interop/run.mjs` with `engine.io-client@6.6.3`) verifies handshake, `message` text + binary, polling echoes, `upgrade` to WebSocket, post-upgrade echo, and `quit` close, printing `INTEROP OK`.

```bash
lin fmt --check .
lin check --deny-warnings .
lin test --no-cache .
lin test --no-cache --race .
node interop/run.mjs
```

## Known Limitations

- Server only (no Engine.IO client implementation in this package).
- No WebTransport.
- No `permessage-deflate` WebSocket extension.
- No HTTP keep-alive: every HTTP response is followed by connection close (`Connection: close`), one short task per HTTP connection.
- No clustering or sticky-session support.
- Native TLS 1.3 is supported via `ListenTls(host, port, tls.TlsServerConfig)` (`std.tls`). Plain TCP WebSocket sessions split via `ws.Conn.SplitPlain()` into true blocking full-duplex reader/writer coroutines (zero 10 ms polling wakeups); TLS WebSocket sessions run in a single-owner protected loop because `TlsStream.{Read,Write}` both mutate stream state.
- No `remoteAddr` exposure: `std.net.TcpStream` does not expose peer metadata to this layer.
- Compatibility is verified only with `engine.io-client@6.x` (Engine.IO protocol v4), not arbitrary third-party clients. `engine.io-client@6` exports `Socket` (not `io`) and defaults its request path to `/engine.io/`; pass `path: "/socket.io/"` (or change `EngineIoOptions.path`) when connecting to the default server path.
- Event queue overflow is non-blocking: events that do not fit in `eventQueueCap` are dropped and counted in `EngineIoStats.droppedEvents` (per-session outbound WebSocket channel drops are also counted).
- Plain TCP WebSocket connections are fully blocking and event-driven; TLS WebSocket connections use a 10 ms read timeout in their single-owner loop. HTTP upgrade handshakes and polling responses are event-driven.
- Chunked HTTP request bodies and `Expect: 100-continue` are not supported; `Content-Length` bodies up to `maxHttpBodyBytes` are supported.
- Each HTTP connection consumes one coroutine task; very high connection churn is bounded by OS backlog and task scheduling rather than an internal connection pool.
