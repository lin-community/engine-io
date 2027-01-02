# engine-io

[English](README.md) | 简体中文

纯 Lin 实现的 Engine.IO 协议 v4 服务端传输层：HTTP 长轮询、WebSocket、握手、服务端心跳（ping/pong）、二进制消息以及 polling 到 WebSocket 升级。它是 `socket-io` 的传输底层，也可被其它实时协议直接复用。

- 包名：`lin-community/engine-io` `0.1.9`
- 依赖：`lin-community/ws >=0.5.0`、`lin-community/smart-http ^0.1.0`（可选 `SmartEngineIoAdapter`）与标准库（`std.net`、`std.tls`、`std.http`、`std.encoding`、`std.time`、`std.rand`）
- 纯 Lin：零 FFI、零 `unsafe`、零第三方原生库
- 协议：Engine.IO protocol **v4**（`engine.io-client@6.x`，已用 `engine.io-client@6.6.3` 互通验证）

## 安装

```toml
[dependencies]
"lin-community/engine-io" = ">=0.1.9"
```

```bash
lin add lin-community/engine-io --version ">=0.1.9"
```

## 快速开始

### 服务端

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

### 客户端（使用 `ws.Connect` 直连 WebSocket）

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

## API 概览

| 类型 / 函数 | 作用 |
| :--- | :--- |
| `EngineIoServer.New(opts)` | 校验选项并创建有界通道 |
| `EngineIoServer.Listen(host, port)` / `Port()` | 绑定 TCP 监听（`127.0.0.1`、`0.0.0.0`、主机名） |
| `EngineIoServer.ListenTls(host, port, cfg)` | 绑定原生 `std.tls` TLS 1.3 监听（支持 `wss://` 与 HTTPS polling） |
| `EngineIoServer.Start()` | 启动 accept 循环与单 owner hub |
| `EngineIoServer.Events()` / `Commands()` | 应用层事件接收器 / 命令发送器 |
| `EngineIoServer.Stats()` | 获取 `EngineIoStats` 快照（关闭或超时返回全 0） |
| `EngineIoServer.Close()` | 幂等关闭：关闭 listener 与会话 |
| `SmartEngineIoAdapter`（`New`、`ListenAndStart`、`ServeHttp`、`HijackHandler`、`Close`） | 可选 `smart-http ^0.1.0` 宿主适配器，通过 `Hijack` 桥接 Engine.IO 长轮询与 WebSocket 升级（默认 `maxKeepAliveRequests = 0`、RFC 9112 走私防御与池化 `RequestCtx` 零化） |
| `EngineIoOptions.Default()` / `Validate()` | 默认值与严格范围校验 |
| `EngineIoPacket` 与编解码 | `EncodePacketText`、`DecodePacketText`、`EncodePollingPayload`、`DecodePollingPayload` |
| `EngineIoSession` | 纯会话状态、`GenerateSid`、`BuildOpenPayload`、心跳判定 |
| HTTP 线层辅助 | `ReadHttpRequest`、`WriteHttpResponse`、`ParseQuery`、`QueryGet`、`SplitPathQuery`、`ErrorResponse` |

### 事件（`EngineIoEvent`）

| 事件 | 字段 | 含义 |
| :--- | :--- | :--- |
| `Connected` | `session`、`sid`、`transport` | 新 polling 或 WebSocket 会话建立 |
| `MessageText` | `session`、`text` | 收到 Engine.IO 文本消息（`4...`） |
| `MessageBinary` | `session`、`data` | 收到二进制消息（WS 二进制帧或 polling `b` base64） |
| `Disconnected` | `session`、`reason` | 会话关闭（`client close`、`ping timeout`、`server close`、`payload too large`、`bad payload`、`message too large`、`protocol error` 等） |

### 命令（`EngineIoCommand`）

| 命令 | 行为 |
| :--- | :--- |
| `SendText { session, text }` | 发送 `4<text>`（WS 立即发送；polling 进 outbox；`Upgrading` 期间排队到升级完成） |
| `SendBinary { session, data }` | 发送 WS 二进制帧或 polling `b<base64>` |
| `BroadcastText { sessions, text }` | 通过 `ws.EncodeServerFrameInto` 一次编码并通过 `WsOut.PreEncoded` 扇出到 WS 会话（polling 会话照常入队） |
| `BroadcastBinary { sessions, data }` | 一次编码二进制 WS 帧并扇出到 WS 会话（polling 会话照常入队） |
| `CloseSession { session, reason }` | 关闭会话（WS 先发 `1` 再发 close 帧；挂起 GET 收到 `1`） |
| `GetStats { reply }` | 请求 `EngineIoStats` 快照 |
| `Shutdown` | 关闭全部会话（`server close`）并停止 hub |

### 选项默认值

| 字段 | 默认值 | 校验范围 |
| :--- | :--- | :--- |
| `path` | `"/socket.io/"` | 必须以 `/` 开头 |
| `pingIntervalMs` | `25000` | `>= 10` |
| `pingTimeoutMs` | `20000` | `>= 10` |
| `maxPayloadBytes` | `1000000` | `1024..67108864` |
| `allowPolling` / `allowWebSocket` | `true` / `true` | 至少一个为 `true` |
| `maxSessions` | `1024` | `1..65535` |
| `pollingHoldMs` | `20000` | `>= 10` |
| `upgradeTimeoutMs` | `10000` | `>= 10` |
| `maxHttpHeaderBytes` | `8192` | `256..65536` |
| `maxHttpBodyBytes` | `1000000` | `>= 1024` |
| `httpReadTimeoutMs` | `10000` | `>= 10` |
| `corsAllowOrigin` | `"*"` | `""` 表示不输出 CORS 头 |
| `eventQueueCap` | `1024` | `16..65536` |
| `commandQueueCap` | `256` | `16..4096` |

非法值返回 `Err(EngineIoError.New(.InvalidConfig, "option <字段名>: <原因>"))`。

## 协议兼容

- 握手：`GET /socket.io/?EIO=4&transport=polling` → `200`，body 为 `0{"sid":"<20 字符>","upgrades":["websocket"],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}`。
- 传输路径：polling（`GET` 握手/挂起/取包，`POST` 发送载荷）与 WebSocket（`Upgrade: websocket`、`2probe`/`3probe`、`5` 升级、冲刷 polling outbox）。
- 服务端心跳：每 `pingIntervalMs` 发送 `2`（ping）；客户端回 `3`（pong）；超时关闭并产生 `ping timeout`。v3 风格客户端发送 `2<data>` 会收到 `3<data>`，且不重置心跳。
- 二进制：WS 二进制帧承载原始字节；polling 使用 `'b' + 标准 base64`，多包用 `0x1e` 连接。
- HTTP 错误响应为 400 + `{"code":<n>,"message":"<文本>"}`。

| 错误码 | 文本 |
| :---: | :--- |
| 0 | Transport unknown |
| 1 | Session ID unknown |
| 2 | Bad handshake method |
| 3 | Bad request |
| 4 | Forbidden |
| 5 | Unsupported protocol version |

## 性能基线

使用隔离官方 `Lin 0.20.2` 工具链在本机 `aarch64-macos` 实测：

```bash
lin fetch .
lin bench . --samples 5 --time 200ms
```

| 基准 | 中位数 | allocs/op | 说明 |
| :--- | ---: | ---: | :--- |
| `BenchEncodeDecodePacketText` | `857.7 ns` | 1 | 文本包编码 + 解码，轮转 8 组多样本 |
| `BenchPollingPayload16Packets` | `42.1 us` | 57 | 16 个混合文本/二进制包（12 文本 + 4 二进制）编码 + 解码 |
| `BenchSessionTick1000` | `59.8 us` | 0 | 1,000 会话心跳/超时扫描，纯核心零分配 |
| `BenchPollingBinaryRoundTrip1KiB` | `28.0 us` | 11 | 1 KiB 二进制 base64 polling 往返（`34.9 MB/s`） |

以上为如实测量（结果累加进 sink 并 keep，无 DCE）；16 包 polling 基准保持干净的逐包编解码实现，高于 ~15 us 参考目标；`BenchSessionTick1000` 低于 ~150 us 参考目标且零分配。

## 测试与互通

- 纯单测覆盖：包/polling golden 向量、畸形载荷、选项范围校验、会话 sid/open payload、假时钟心跳与超时、HTTP 请求线解析（超大头部/体、非法 Content-Length、超时、leftover）、错误响应 JSON。
- 环回测试覆盖：polling 握手、握手错误、POST/GET、hold Noop、双向二进制、超大载荷、非法载荷、并发 GET、心跳 ping/pong 与超时、WS 直连、polling→WS 升级、升级超时、非法 WS sid、maxSessions、服务端关闭、客户端发送 Open 协议错误、事件队列溢出、慢消费者背压，以及必测的 8 客户端并发 polling→WS 升级压测 `TestStressPollingToWsUpgradeConcurrent`。
- Node 互通（`interop/run.mjs` + `engine.io-client@6.6.3`）验证握手、`message` 文本与二进制、polling 回显、`upgrade` 到 WebSocket、升级后回显与 `quit` 关闭，并打印 `INTEROP OK`。

```bash
lin fmt --check .
lin check --deny-warnings .
lin test --no-cache .
lin test --no-cache --race .
node interop/run.mjs
```

## 已知限制

- 仅服务端（本包不实现 Engine.IO 客户端）。
- 不支持 WebTransport。
- 不支持 `permessage-deflate` WebSocket 扩展。
- 不支持 HTTP keep-alive：每个 HTTP 响应后连接关闭（`Connection: close`），每个 HTTP 连接一个轻量任务。
- 不支持集群/sticky session。
- 支持通过 `ListenTls(host, port, tls.TlsServerConfig)` 在进程内终止原生 TLS 1.3（`std.tls`）。明文 TCP WebSocket 会话通过 `ws.Conn.SplitPlain()` 拆分为真阻塞全双工读写双协程（零 10 ms 空转轮询）；TLS WebSocket 会话因 `TlsStream.{Read,Write}` 均需可变状态而保持单拥有者受保护循环。
- 不暴露 `remoteAddr`（`std.net.TcpStream` 不向本层暴露对端信息）。
- 仅验证与 `engine.io-client@6.x`（Engine.IO protocol v4）互通，不保证其它第三方客户端。`engine.io-client@6` 导出的是 `Socket`（不是 `io`），且默认请求路径为 `/engine.io/`；连接默认服务端路径时需传 `path: "/socket.io/"`（或修改 `EngineIoOptions.path`）。
- 事件队列溢出为非阻塞丢弃：超出 `eventQueueCap` 的事件被丢弃并计入 `EngineIoStats.droppedEvents`（每会话 WS 出站通道满时丢弃也计入）。
- 明文 TCP WebSocket 连接为全阻塞事件驱动；TLS WebSocket 连接在其单拥有者循环中采用 10 ms 读超时。HTTP 升级握手与 polling 响应为事件驱动。
- 不支持分块 HTTP 请求体与 `Expect: 100-continue`；支持不超过 `maxHttpBodyBytes` 的 `Content-Length` 请求体。
- 每个 HTTP 连接占用一个协程任务，极高连接抖动受 OS backlog 与任务调度约束，而非内部连接池。
