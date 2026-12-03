# Gpath Pin BLE protocol

This document covers both **V2 (`fw-2.90.8+`, current)** and **V1 (`FW-2.82-BETA`, legacy)** firmwares.

---

## V2 Protocol (`fw-2.90.8+`, ESP-IDF / NimBLE)

Source: ARM64 disassembly of official **Gpath v2.2.0 (`versionCode=131`, Flutter/Dart `libapp.so`)** cross-verified against live GATT logs of `GPATH_Sensor` (`E8:3D:C1:23:15:8A`, `2.90.8`, `HW-2.0`, SN `84269`).

- **Advertising:**
  - `ADV_IND`: 128-bit service UUID `34e06fd6-23c3-47f0-90ea-def5e3d1726e` (no local name).
  - `SCAN_RSP`: local name `GPATH_Sensor`.
  - Old V1 service `4fafc201-...` and old Espressif OTA UUID `0x8018` are **removed**.
- **Security / Pairing:** Standard BLE SMP Just Works (`ConfirmOnly`, encryption). All characteristics except GAP (`0x1800`), GATT (`0x1801`), and `0xEA` Capabilities (`8be196ec-...`) require an encrypted link (`ATT 0x05` when unpaired; reading `0x2a24` Model Number triggers encrypted bonding).
- **Primary V2 Service:** `34e06fd6-23c3-47f0-90ea-def5e3d1726e`
- **NEVER write to V2 OTA Service:** `46af04dc-f4af-47e4-8d5e-d098702563bc` (`c69602e5-...` OTA Data, `d50d2751-...` OTA Info, `635b25ac-...` OTA Status) or send opcodes `0x70..0x76`.

### V2 Characteristics

| UUID | Props | Packet | Purpose |
|---|---|---|---|
| `58775354-81ea-446c-a90f-962564dc1225` | Read, Write, Notify | `0xE0`, `0xE2`, `0xE3`, `0xE5`, `0xE6`, `0xEB`, `0xED`, `0xA1..0xA4` | Command channel (Write With Response) & command replies |
| `d8a1fb32-0f18-46ed-a6bd-1d807c8a1153` | Notify | `0xD2` v2 frags | **Results Stream**: reassembled 128-byte `GPV2` live rep records (ACK with `0x65`) |
| `58e5c291-a7b2-4f17-9289-5e6b21db742e` | Notify | `0xD0` v1 frags | **Samples Stream**: `GPB1` sample windows up to 2112 B (ACK with `0x51`, credit with `0x52`; unsubscribed by Gpath Lite) |
| `8be196ec-bcd9-4fc5-a5a4-e583742c87cc` | Read | `0xEA` v2 (20 B) | Capabilities (`[4..11]` = 8-byte `bootId`, `u32@12` caps, `[19]` security flags); readable unpaired |
| `918ffb4b-d399-472f-b81f-f77f653a89bd` | Read, Notify | `0xE1` v1/v2 (20 B) | Measurement status (`[4]` state: `0=off, 1=starting, 2=preparing, 3=measuring, 4=stopping, 5=fault, 6=calibrating`; `[6..13]` opId; `[14]` signalQuality; `[17]` calRecordState; `[19]` sensorHealth) |
| `38cf7f0b-4c79-47c5-9fd5-afbd8087872f` | Read, Notify | `0xEB` v2 (20 B) | Session status (`[2]` state `0..10`, `[3]` reason, `u32@4` sessionId, `u32@8` lastRequestId, `u32@12` lastSeq, `u16@16` resultCount `<=32`, `[18]` flags, `[19]` mode) |
| `5dfec28f-e5e4-4993-801a-2c84133c222b` | Read, Notify | `0xE2` v1 (20 B) | Calibration status (`[4..11]` opId, `[12]` stage `0..8`, `[13]` pose `0..6`, `[14]` completedMask `0x3F`, `[15]` progress `0..100`, `[16]` failureReason, `[17]` flags) |
| `c88ee236-08ae-48a4-b320-e928174d919c` | Read, Notify | `0xE4` v1 (20 B) | Set status (`[2]` state: `0=waitingForQuality, 1=armed, 2=candidate, 3=active, 4=ending, 5=recovering`; `u32@4` setId; `u16@8` repCount; `u32@12` elapsedMs) |
| `fcb733ab-655b-4310-9318-1b7454d5724d` | Read, Notify | `0xE6` v1 (20 B) | Transfer status (`[2]` flags, `u16@10` MTU `23..517`) |
| `be23f205-36ab-4eb7-9b5f-2a173853bbae` | Read, Notify | `0xEC` v1 (20 B) | Power status (`[2]` flags, `[3]` battery % `0..100|0xFF`, `u16@4` mV, `[6]` sleepState `0=awake, 1=countdown, 2=preparing`) |

Standard services also present: `0x180a` (Device Info: `0x2a24` `"Gpath Pin"`, `0x2a26` `"2.90.8"`, `0x2a27` `"HW-2.0"`, `0x2a29` `"Gpath"`), `0x180f` (Battery Service: `0x2a19`).

### V2 Commands (`58775354-...`, Write With Response)

| Opcode | Length | Format (little-endian) | Reply / Effect |
|---|---|---|---|
| `0x06` | 1 B | `[0x06]` | Legacy V1 wake / `prepareMigrationToV2` (`→ 0x86`, still answered by `fw-2.90.8`). |
| `0x31` | 1 B | `[0x31]` | Start 6-pose calibration → `0xA1` (`opId`). |
| `0x32` | 9 B | `[0x32, opId(u64)]` | Cancel calibration → `0xA2`. |
| `0x33` | 1 B | `[0x33]` | Refresh calibration status → `0xE2` (20 B). |
| `0x34` | 9 B | `[0x34, opId(u64)]` | Ack/clear calibration input/result → `0xA4`. |
| `0x40` | 5 B | `[0x40, minDistMm(f32)]` | Set min rep distance (`0 < mm < 2000`) → `0xE3` (15 B). |
| `0x41` | 1 B | `[0x41]` | Read training settings → `0xE3` (15 B, `f32@7`/`f32@11` min rep distance in mm, default `50.0`). |
| `0x51` | 13 B | `[0x51, streamId(u32), windowSeq(u32), crc32(u32)]` | Acknowledge `0xD0` (`GPB1`) sample window on `58e5c291-...`. |
| `0x52` | 9 B | `[0x52, streamId(u32), creditUpTo(u32)]` | Grant `0xD0` (`GPB1`) sample-window flow-control credit (NOT for `0xD2` results!). |
| `0x54` | 1 B | `[0x54]` | Refresh transfer status → `0xE6` (20 B). |
| `0x60` | 14 B | `[0x60, requestId(u32), sampleFlags(u8), bootId(8B)]` | Start session (`sampleFlags`: `0x80=compact`, `0x00=float32`, `0x40=fixed16`). `requestId` must be `> 0xEB[8..11]`. Replies via `0xEB` (`lastRequestId == requestId`, `sessionId != 0`). |
| `0x61` | 17 B | `[0x61, requestId(u32), sessionId(u32), bootId(8B)]` | Finish/stop session (`sessionId` = `0xEB[4..7]`) → `0xEB` transitions to `stopping(6)/draining(7)` then `complete(8)/incomplete(9)/aborted(10)/idle(0)`. |
| `0x62` | 17 B | `[0x62, requestId(u32), sessionId(u32), bootId(8B)]` | Pause session. |
| `0x63` | 17 B | `[0x63, requestId(u32), sessionId(u32), bootId(8B)]` | Resume paused session → `0xEB`. |
| `0x64` | 1 B | `[0x64]` | Probe session status → `0xEB` (20 B). Used before `0x60` to sync `requestId > lastRequestId` and detect stale sessions (`state in 1..7`). |
| `0x65` | 13 B | `[0x65, sessionId(u32), resultId(u32), crc32(u32)]` | **Acknowledge `0xD2` (`GPV2`) result record** (`sessionId = GPV2[0x10..0x13]`, `resultId = GPV2[0x14..0x17]`, `crc32 = GPV2[0x7C..0x7F]`). Must ACK every CRC-valid `0xD2` record (`kind` 1..5), including while draining after `0x61`. |
| `0x66` | 9 B | `[0x66, ...]` | Symmetric result-credit opcode (validated in length map, unused by v2.2.0). |
| `0x69` | 2 B | `[0x69, appContext(u8)]` | App context lease (`0=unknown, 1=idleFg, 2=idleBg, 3=workoutFg, 4=workoutBg`) → `0xE5` (8+ B, `u32@4` lease ms). Send `0x03` during workout (renew every ~25 s) and `0x01` when idle/disconnecting. |
| `0x6B` | 1 B | `[0x6B]` | Read boot diagnostics → `0xED` (20 B). |
| `0x6C` | 17 B | `[0x6C, requestId(u32), sessionId(u32), bootId(8B)]` | End current set within a running session. |

### V2 Error Replies (`0xE0`, 3 B: `[0xE0, rejectedOpcode, errorCode]`)

| Code | Name | Meaning |
|---|---|---|
| `0x01` | `unsupported` | Unsupported opcode / feature |
| `0x02` | `invalidLength` | Wrong payload length for opcode |
| `0x03` | `busy` | Busy / previous session still active or draining |
| `0x04` | `hardware` | Hardware error |
| `0x05` | `notSubscribed` | Required notify characteristic not subscribed |
| `0x06` | `calibrationRequired` | One-time 6-pose calibration required in official Gpath app |
| `0x07` | `calibrationFailed` | Calibration failed |
| `0x08` | `storageError` | Flash/storage error |
| `0x09` | `invalidOperation` | Invalid parameter / `bootId` mismatch / stale `requestId` / wrong `sessionId` or no active stream |
| `0x0A` | `unauthorized` | Unencrypted / unbonded link |
| `0x0B` | `lowBattery` | Battery too low |

### V2 Session Status (`0xEB`, 20 B) & Lifecycle

- `0xEB[2]` states: `0=idle`, `1=starting`, `2=running`, `3=pausing`, `4=paused`, `5=resuming`, `6=stopping`, `7=draining`, `8=complete`, `9=incomplete`, `10=aborted`.
- **Workout-level session (`0x60` once per workout)**:
  - **Pre-start**: Send `0x64` (skipped if a fresh `<5 s` idle/terminal `0xEB` is already known) → sync `requestId > 0xEB[8..11]` → if `sessionId != 0 && state in 1..7`, send `0x61(reqId, sessionId, bootId)` and wait for terminal state `{0, 8, 9, 10}`.
  - **Warm-up / Start**: On connect (`openV2GattSession`), kick off a background `0x60(reqId, 0x80, bootId)` warm-up so the Pin's one-time ~3.7 s IMU settle (`0xE1: 0→1→2→3`, `0xE4: 0→1 armed`, `0xEB: 1→2 running`) completes while the user sets up. If the user taps Start while warm-up is still in flight, join the same promise (never send a duplicate `0x60`). Once warm (`sessionId > 0 && E1 == 3 && EB == 2 && E4 >= 1`), starting Set #1..N is **instant (0 ms)** after snapshotting `v2SetStartSeq = max(eb.lastSeq, lastAckedSeq)` to filter any rest-period stray `0xD2` records (still ACKed with `0x65`).
  - **Between sets (NO `0x6C`, NO `0x61`)**: Live `fw-2.90.8` testing (`2026-12-03 07:56:41`) proved that sending **`0x6C`** (`endCurrentSet`) drops `0xE4` into `state=0x00 (waitingForQuality)` where it fails to re-arm for the next set, whereas leaving the `0x60` workout session running untouched allows the Pin to seamlessly auto-segment `E4: setId=1 → 0x01 (armed) → setId=2 → 0x01 (armed) → setId=3`. Therefore `stopSetOnPin()` keeps the `0x60` session untouched, continues ACKing rest-period `0xD2` records with `0x65`, and isolates sets cleanly via `!setActive` + `v2SetStartSeq`.
  - **AppContext `0xE5` note**: Live `0x69 0x03` (`workoutFg`) replies `e5 01 03 02 00 00 00 00 ...` (`ctx=3`, `flags=0x02`, `leaseMs=0`), while `0x69 0x01` (`idleFg`) replies `flags=0x03`, `leaseMs=60000`. Lease renewal is therefore strictly timestamp-based (every 25 s in keepalive / >40 s pre-start), never gated on `leaseMs > 0`.
  - **Finish Workout / Disconnect / Manual Re-zero (`0x61`)**: Send **`0x61(reqId, sessionId, bootId)`** only when ending the workout (`finishWorkout` / `disconnectPin`, followed by `0x69 0x01`) or manually re-zeroing (`rezeroPin`: `0x61` → `0x60`). Continue ACKing every incoming `0xD2` record (through `kind=5` `terminal`) with 13 B `0x65`.
  - **Verified live `GPV2` concentric rep (`2026-12-03 07:56:35`, `fw-2.90.8`, `v2-r5` `ack65=42/0err`, `jono=0`)**: `flags=0x0003` (`bit 0 = qualified`), `subKind=1`, `meanVel=1.03 m/s`, `peakVel=1.73 m/s`, `rom=45.0 cm`, `mpv=1.18 m/s`, `propAcc=4.12 m/s²` (full 5-rep set: `1.03, 0.59, 0.39, 0.92, 0.91 m/s`).

### V2 Live Rep Results (`0xD2` on `d8a1fb32-...`, 128 bytes reassembled `GPV2`)

Each notification fragment (`8 < len <= 244`) has header `[0xD2, 0x02, resultId(u32 LE), fragOffset(u16 LE), payload...]`. Reassemble to 128 bytes, verify `u32@0x14 == resultId`, and verify IEEE 802.3 CRC32 over bytes `0x00..0x7B` against `u32@0x7C`:

| Offset | Type | Meaning |
|---|---|---|
| `0x00` | `char[4]` | Magic `"GPV2"` (`47 50 56 32`) |
| `0x04` | `u8` | Version (`2`) |
| `0x05` | `u8` | Kind (`1=phaseStarted`, `2=phaseCompleted`, `3=setEvent`, `4=segment`, `5=terminal`) |
| `0x06` | `u16` | Flags (valid mask `0x0007`; **bit 0 = `qualified`**, i.e. meets min ROM & rep criteria; bits 1–2 unread — note: unqualified sub-50mm noise can have `flags=0x0002` with `bit 0 == 0`!) |
| `0x08` | `u64` | `bootId` (`!= 0`, matches `0xEA[4..11]`) |
| `0x10` | `u32` | `sessionId` (`!= 0`, matches `0xEB[4..7]`, used in `0x65` ACK) |
| `0x14` | `u32` | `resultId` / `recordSeq` (`!= 0`, monotonic +1, matches `0xD2` header `[2..5]`, used in `0x65` ACK) |
| `0x18` | `u64` | `operationId` (`!= 0`) |
| `0x20` | `u32` | `segmentId` (`!= 0` when `kind <= 2`) |
| `0x24` | `u32` | `phaseId` (`!= 0` when `kind <= 2`) |
| `0x28` | `u32` | `setId` (matches `0xE4[4..7]`) |
| `0x2C` | `u32` | `count` (`firmware_rep_count`) |
| `0x30` | `u64` | `startTime` in microseconds (`µs`) |
| `0x38` | `u64` | `endTime` in microseconds (`µs`, `>= startTime` for `kind == 2`) |
| `0x40` | `f32` | `meanVelocity` in **mm/s** (`÷ 1000.0` → m/s) |
| `0x44` | `f32` | Peak velocity in **mm/s** (`÷ 1000.0` → m/s; finite-checked, unread by v2.2.0 getters) |
| `0x48` | `f32` | `distance` (ROM) in **mm** (`÷ 10.0` → cm) |
| `0x4C` | `f32` | `mpv` (mean propulsive velocity) in **mm/s** (`÷ 1000.0` → m/s, **requires `u8@0x5E == 1`**) |
| `0x54` | `f32` | Configured min rep distance in mm (e.g. `50.0`) |
| `0x58` | `u32` | `precedingResultCount` (for `kind == 5` terminal, `== resultId - 1`) |
| `0x5C` | `u8` | `motionPhase` (`1=concentric`, `2=eccentric`) |
| `0x5D` | `u8` | `reasonCode` (`3=IMU_CONTINUITY_LOST`, `4=IMU_INVALID_INPUT`, `6=IMU_RECOVERY_TIMEOUT`) |
| `0x5E` | `u8` | `propulsiveStatus` (**`1` = valid propulsive phase**, gates both `mpv@0x4C` and `propulsiveAcceleration@0x68`) |
| `0x5F` | `u8` | `setEvent` (`0=none, 1=phasesAssociated, 2=started, 5=ended, 6=interrupted, 7=discarded`) |
| `0x68` | `f32`/`u32` | Union: `f32 propulsiveAcceleration` in **mm/s²** (`÷ 1000.0` → m/s², when `kind <= 2 && u8@0x5E == 1 && != 0`), OR `u32 firstPhaseId` (when `setEvent == phasesAssociated`) |
| `0x6C` | `u32` | `secondPhaseId` |
| `0x70` | `u32` | `problemBits` (mask `0x1F`: bit 0=`IMU_SAMPLE_GAP`, 1=`IMU_CONTINUITY_LOST`, 2=`IMU_INVALID_INPUT`, 3=`IMU_RANGE_LIMIT`, 4=`IMU_RECOVERY_TIMEOUT`) |
| `0x78` | `u32` | Terminal loss counter (`hasTerminalLoss`: `u32@0x70 != 0 || u32@0x78 != 0`) |
| `0x7C` | `u32` | IEEE 802.3 **CRC32** over `GPV2[0x00..0x7B]` (124 B, used in `0x65` ACK) |

---

## V1 Protocol (`FW-2.82-BETA`, legacy)

Source: Android btsnoop captures of the official app (`com.getgpath.gpath`) on 2026-10-28, cross-verified against the raw 80 Hz trace (`0xA4`) sent by the Pin after each set.
Device: `GPATH_Sensor`, model `GPATH-2000-BETA`, `FW-2.82-BETA`, `HW-2.0`, ESP32-based (`E8:3D:C1:23:15:8A`).

Everything goes through one characteristic:

- Advertised name: `GPATH_Sensor`
- Service: `4fafc201-1fb5-459e-8fcc-c5c9c331914b`
- Characteristic: `beb5483e-36e1-4688-b7f5-ea07361b2688` (ATT value handle `0x002a`, CCCD `0x002b`)

Never write to service `0x8018` (characteristics `0x8020` and `0x8022`). It is Espressif BLE OTA (firmware update).

## Commands (phone → Pin, write with response, 1 byte)

| Byte | Reply | Meaning |
|---|---|---|
| `06` | `86` | Handshake / keep-alive. **Required.** Without it the Pin disconnects after ~4 s. Sent before and after enabling notifications. |
| `01` | `81` + float32 | Battery level in % (e.g. `80.8`). Also pushed automatically every ~30 s. |
| `03` | `83` (after ~3 s) | Start set / zero sensor. Keep the Pin still until `83` arrives. |
| `04` | `84` | Stop set. |
| `05` | `85` | End session (sent right before disconnecting). |

Handshake sequence on connect: write `06`, enable notifications, write `06`, write `01`, write `03`.

## Per-rep notifications (Pin → phone, little-endian)

At the top of each lift (concentric phase complete), four 5-byte packets (`type` + `float32`) arrive in order `03`, `05`, `04`, `02`. When the weight is lowered back down (eccentric phase complete), `06` arrives.

| Type | Unit | Exact firmware definition (verified against raw 80 Hz stream) | Official app metric |
|---|---|---|---|
| `02` | mm/s | Mean concentric velocity $\bar{v}_{\text{conc}}$ over the full upward movement `[i0..i1]` | **Movement power (m/s)** (`f02 / 1000` m/s) |
| `03` | mm/s | Mean propulsive velocity $\bar{v}_{\text{prop}}$ over the propulsive sub-phase `[i0..ip]` (where $a \ge 0$) | Propulsive velocity (`f03 / 1000` m/s) |
| `04` | mm/s² | Mean positive vertical acceleration $\bar{a}_{\text{prop}}$ over `[i0..ip]` | Used to compute **Watts** (with $m$ in kg): $P \approx m \cdot (9.80665 + 0.58 \cdot \text{f04}/1000) \cdot v$ |
| `05` | mm | Upward displacement / Range of Motion $\int v\,dt$ | **Range of motion** (`f05 / 10` cm) |
| `06` | mm/s | Mean eccentric (downward) speed $|\bar{v}_{\text{ecc}}|$ over `[e0..e1]` | **Controlled lowering (m/s)** (`f06 / 1000` m/s; green: `0.2–0.6 m/s`, red: `> 0.6 m/s`) |

Other notifications:

| Format | Meaning |
|---|---|
| `01 xx` | Movement phase state machine (`01` = lifting / concentric, `02` = transition / lowering, `03` = bottom / rest). |
| `b0` + `u32 start_ms` + `u32` | Set trace marker. |
| `b1` + `u32 start_ms` + `u32 end_ms` + `u16 reps` + `u32 samples` | Set trace header. |
| `b2`/`b4` + `u32 samples` + `f32 duration_s` | Set trace duration (`(end_ms - start_ms) / 1000`). |
| `a4` + `u16 seq` + `u16 total_pkts` + `u8 count` + `count × 34 B` | Raw 80 Hz trace (`dt_us = 12500` u16 + `8 × int32`: raw accel/gyro in cols 0..5, vertical acceleration mm/s² in col 6, vertical velocity mm/s in col 7). |
| `b3` | End of trace dump. |

## Captured 6-rep calibration session (2026-10-28 22:55, 2 × [slow, medium, fast])

| Rep | Tempo | `02` Mean vel (m/s) | `03` Movement power (m/s) | `04` Prop. accel (m/s²) | `05` ROM (cm) | `06` Lowering (m/s) |
|---|---|---|---|---|---|---|
| 1 | Slow | 0.27 | 0.31 | 0.57 | 40.3 | 0.20 |
| 2 | Medium | 0.45 | 0.49 | 1.45 | 51.4 | 0.42 |
| 3 | Fast | 0.97 | 1.00 | 5.57 | 64.3 | 0.92 |
| 4 | Slow | 0.36 | 0.37 | 0.95 | 43.6 | 0.25 |
| 5 | Medium | 0.49 | 0.50 | 2.76 | 38.9 | 0.64 |
| 6 | Fast | 0.94 | 0.95 | 6.12 | 55.6 | 1.17 |
