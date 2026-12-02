# Gpath Pin BLE protocol

This document covers both **V2 (`fw-2.90.8+`, current)** and **V1 (`FW-2.82-BETA`, legacy)** firmwares.

---

## V2 Protocol (`fw-2.90.8+`, ESP-IDF / NimBLE)

Source: Live GATT probing of `GPATH_Sensor` (`E8:3D:C1:23:15:8A`, `2.90.8`, `HW-2.0`, SN `84269`) and analysis of official Gpath v2.2.0 (`versionCode=131`).

- **Advertising:**
  - `ADV_IND`: 128-bit service UUID `34e06fd6-23c3-47f0-90ea-def5e3d1726e` (no local name).
  - `SCAN_RSP`: local name `GPATH_Sensor`.
  - Old V1 service `4fafc201-...` and old Espressif OTA UUID `0x8018` are **removed**.
- **Security / Pairing:** Standard BLE SMP Just Works (`ConfirmOnly`, encryption). All characteristics except GAP (`0x1800`), GATT (`0x1801`), and `0xEA` Capabilities (`8be196ec-...`) require an encrypted link (`ATT 0x05` when unpaired).
- **Primary V2 Service:** `34e06fd6-23c3-47f0-90ea-def5e3d1726e`
- **NEVER write to V2 OTA Service:** `46af04dc-f4af-47e4-8d5e-d098702563bc` or send opcodes `0x70..0x76`.

### V2 Characteristics

| UUID | Props | Packet | Purpose |
|---|---|---|---|
| `58775354-81ea-446c-a90f-962564dc1225` | Read, Write, Notify | `0x86`, `0xE0`, `0xE3`, `0xE5`, `0xE6`, `0xE8`, `0xE9`, `0xEB` | Command channel & command replies |
| `918ffb4b-d399-472f-b81f-f77f653a89bd` | Read, Notify | `0xE1` (20B) | Session status (`u16@2` connSeq, `u8@4` state: 0 idle/1 zeroing/2 settling/3 active/4 stopping, `u16@6` sessionSeq, `u8@14..16` zeroing/activity flags, `u8@17` calibration record state) |
| `5dfec28f-e5e4-4993-801a-2c84133c222b` | Read, Notify | `0xE2` (20B) | Calibration status (`u64@4` calId, `u8@12` stage, `u8@13` pose, `u8@17` flags) |
| `c88ee236-08ae-48a4-b320-e928174d919c` | Read, Notify | `0xE4` (20B) | Measurement / active set status (`u8@2` state, `u32@4` setId, `u16@8` repCount, `u32@12` elapsedMs) |
| `58e5c291-a7b2-4f17-9289-5e6b21db742e` | Notify | `0xD0` frags | Secondary stream / high-rate raw samples (client subscribes to both `58e5c291-...` and `d8a1fb32-...`) |
| `fcb733ab-655b-4310-9318-1b7454d5724d` | Read, Notify | `0xE6` (20B) | Link health (`u16@10` MTU) |
| `38cf7f0b-4c79-47c5-9fd5-afbd8087872f` | Read, Notify | `0xEB` (20B) | Transfer status |
| `d8a1fb32-0f18-46ed-a6bd-1d807c8a1153` | Notify | `0xD2` frags | **Verified on fw-2.90.8**: carries reassembled 128-byte `V2Result` (`GPV2`) live rep records! |
| `8be196ec-bcd9-4fc5-a5a4-e583742c87cc` | Read | `0xEA` (20B) | Capabilities (`bytes[4..11]` = 8-byte `bootId`, `u32@12` featureMask); readable unpaired |
| `be23f205-36ab-4eb7-9b5f-2a173853bbae` | Read, Notify | `0xEC` (20B) | Power status (`u8@2` flags, `u8@3` battery %, `u16@4` mV) |

Standard services also present: `0x180a` (Device Info: `0x2a26` `"2.90.8"`, `0x2a27` `"HW-2.0"`), `0x180f` (Battery Service: `0x2a19`).

### V2 Commands (`58775354-...`, Write with Response)

| Opcode | Length | Format (little-endian) | Reply / Effect |
|---|---|---|---|
| `0x06` | 1 B | `[0x06]` | Application-ready / awake handshake → `0x86` (1 B). **Required before `0x69` and `0x60`.** |
| `0x41` | 1 B | `[0x41]` | Read training settings → `0xE3` (15 B, `f32@7`/`f32@11` min rep distance in mm, default 50 mm). |
| `0x52` | 9 B | `[0x52, setId(u32), recSeq(u32)]` | Acknowledge received `0xD2` result record. **Rejected (`E0 52 09`) by fw-2.90.8 — see observations below.** |
| `0x54` | 1 B | `[0x54]` | Link health query → `0xE6` (20 B). |
| `0x60` | 14 B | `[0x60, reqId(u32), modeFlags(u8), bootId(8B)]` | Start session/set. `modeFlags`: `0x40` (v3, `E0 60 09` on fw-2.90.8), `0x80` (v2, starts session: `E1` 0→1→2→3 + `E4` 0→1 armed after ~3.9 s), or `0x00` (v1). `bootId` is raw `0xEA[4..11]`. |
| `0x61` | 17 B | `[0x61, reqId(u32), sessionId(u32), bootId(8B)]` | **Confirmed**: stops active session when `sessionId` matches `0xEB u32@4` (`E1 → 0x04 → 0x00`, `E4 → 0x00`, plus `0xE8`/`0xE9` on `cmd`). Client still falls back across prioritized IDs on `E0 61 09`. |
| `0x64` | 1 B | `[0x64]` | Transfer status query → `0xEB` (20 B). |
| `0x69` | 2 B | `[0x69, appContext(u8)]` | App context lease (`0x01` = workout, 60 s lease; `0x02` = idle) → `0xE5` (20 B, `u32@4` lease ms). Renew every ~25 s during workout. |

Error replies have format `[0xE0, opcode, status]` (3 B):
- `0x03`: Not ready / busy (send `0x06` first, or retry).
- `0x06`: Calibration required (after migrating from V1 to `fw-2.90.8`, the Pin requires a one-time 6-face calibration in the official Gpath app).
- `0x09`: Invalid parameter / `bootId` mismatch / unsupported mode flag / no active set.

### fw-2.90.8 field observations (2026-12-02, Gpath Lite BLE logs)

- `0x60` mode `0x40` → `E0 60 09` (unsupported). `0x60` mode `0x80` starts a **session** (not a single `0xE4` `setId`):
  - `0xEB` immediately initializes `u32@4 = sessionId` (e.g. `4`), `u32@8 = streamId` (e.g. `0x1b = 27`, constant for the session), `lastSeq = 0`, `pending = 0`.
  - `0xE1` transitions `state = 0 → 1 → 2` (with zeroing bitmask `byte[15]: 0x46 → 0x42 → 0x40 → 0x00`, ~3 s) → `state = 3` (ACTIVE SESSION, ~3.9 s after `0x60`).
  - `0xE4` transitions `0x00 → 0x01` (ARMED, `setId = 0`) and stays at `0x01/0` until bar movement begins.
  - Inside an active session, the Pin **autonomously segments movement bouts** into sequential `0xE4` `setId`s (e.g. `30 → 0 → 31 → 0 → 32`) without additional `0x60` commands.
- `0xE4` during a movement bout: state `0x02` (start) → `0x03` (active) ↔ `0x04` (pause/rest, matching `E1 byte[16] = 0x04`), `u16@8` = rep count (`1, 2, 3 …`), `u32@12` = elapsed ms since bout start. Armed/idle = `0x01`/`0x00` with `setId = 0`.
- `0xEB` transfer status (20 B): `u8@1` = ver (`2`), `u8@2` = state (`1` idle, `2` sending), `u32@4` = `sessionId` (matches `0xD2` `u32@0x10`), `u32@8` = constant session/stream ID (e.g. `0x1b`), `u32@12` = `lastCreatedSeq`, `u16@16` = `pendingCount` (decrements by 1 on head drop/ACK), `u16@18` = flags (`0` normal, `4` on first timeout/drop, `6` resending after drop).
- `0xD2` live rep records arrive on **`d8a1fb32-0f18-46ed-a6bd-1d807c8a1153`** (`char=samples`, 136 B single-fragment notifications on iOS/Bluefy). Field `0x10` is `sessionId` (`0xEB u32@4`) and field `0x18` is `0xE4`'s `setId`. On session start the Pin emits `kind = 4` (`seq = 1`, `valid = 0`).
- Unacknowledged records are retransmitted **4 times at ~2 s intervals (~8 s/record)** before expiring and advancing the queue head; meanwhile new reps (`seq = 10..19`) accumulate behind the stuck head, and `E0 60 03` (busy) persists while the queue is blocked.
- `0x52` ACK length & format constraints (verified across 2026-12-02 logs):
  - **5 B** (all 12 singles from `rec.raw[0x00..0x2C]` + `fragSeq`) → `E0 52 02` (invalid length).
  - **17 B** → `E0 52 02` (invalid length).
  - **21 B** → rejected at Bluefy/CoreBluetooth ATT layer (`write-err: 2`, >20 B write limit; never reaches Pin).
  - **9 B** (all 132 pairs solely from `rec.raw[0x00..0x2C]` + `fragSeq`) → `E0 52 09` (passes length check, fails param validation).
  - **Correct format still being discovered**: `v2-r3` eliminates disproven 5 B / `0x00..0x2C` pairs and probes untested 9 B (`eb8`, `eb4`, `reqId`, `crc32`, `e1Sess`, `e1Conn`, constant/type prefixes, `0x04`/`0x60`, mixed-width headers, `startUs`) and 13 B (`bootId`, `req+sess+recSeq`, `sess+recSeq+crc`) candidates (max 3 tries/record).
- `0x61` stop **confirmed**: sending `[0x61, reqId(4), sessionId(4), bootId(8)]` with `sessionId === 0xEB u32@4` stopped the session cleanly with zero `E0 61` error (`E1 → 0x04 → 0x00`, `E4 → 0x00`, plus `0xE8`/`0xE9` replies on `cmd`). Passing `0xE4`'s auto-segmented `setId` (`32 != 4`) returned `E0 61 09` and left the session running.

### V2 Live Rep Results (`0xD2`, 128 bytes reassembled, verified from raw `GPV2` hex 2026-12-02)

Each notification fragment arrives on `d8a1fb32-0f18-46ed-a6bd-1d807c8a1153` with header `[0xD2, 0x02, seq(u32 LE), offset(u16 LE), payload...]`. Reassemble to 128 bytes and verify IEEE 802.3 CRC32 over bytes `0..123` against `u32@124`:

| Offset | Type | Meaning |
|---|---|---|
| `0x00` | `char[4]` | Magic `"GPV2"` (`47 50 56 32`) |
| `0x04` | `u8` | Version (`2`) |
| `0x05` | `u8` | Kind (`1` = phase start, `2` = phase complete, `3` = set summary, `4` = session start) |
| `0x06` | `u16` | Flags (`bit 1` / `0x0002` observed on valid `kind=2` rep records; client accepts `flags & 0x03`) |
| `0x08` | `u8[8]` | `bootId` (matches `0xEA[4..11]`) |
| `0x10` | `u32` | `sessionId` (matches `0xEB u32@4`) |
| `0x14` | `u32` | `recSeq` |
| `0x18` | `u32` | `setId` (matches `0xE4 u32@4`) |
| `0x20` | `u32` | `repIndex` |
| `0x24` | `u32` | `windowId` |
| `0x30` | `u64` | Phase start timestamp (µs) |
| `0x38` | `u64` | Phase end timestamp (µs) |
| `0x40` | `f32` | **Mean velocity in cm/s** (`÷ 100` → m/s; verified: `29.336956 cm/s × 0.8125 s = 23.836277 cm`) |
| `0x44` | `f32` | **Peak velocity in cm/s** (`÷ 100` → m/s; verified: `37.900223 cm/s → 0.379 m/s`) |
| `0x48` | `f32` | **Range of motion in cm** (already in cm; verified: `23.836275 cm`) |
| `0x4C` | `f32` | Propulsive velocity in cm/s (`÷ 100` → m/s; `0` for eccentric) |
| `0x54` | `f32` | Configured min rep distance in mm (`50.0`) |
| `0x5C` | `u8` | Phase (`1` = concentric, `2` = eccentric / lowering) |
| `0x5D` | `u8` | Signal quality / state (`0x04` observed) |
| `0x5E` | `u8` | Sub-kind (`0x05` observed on eccentric `kind=2`) |
| `0x60` | `u32` | Monotonic timestamp / counter |
| `0x68` | `f32` | Propulsive acceleration (`cm/s² ÷ 100` when `> 30`, else `m/s²`) |
| `0x7C` | `u32` | IEEE CRC32 over bytes `0x00..0x7B` |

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
