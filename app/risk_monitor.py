"""
三条监测线规则引擎（P0）：闸机线 / 视频线 / 音频线。

设计约束：
- 阈值全部来自 ai_student_risk_config（复用后台已有的 key-value 配置表）；
- 冷却窗口复用 dedupe_min（分钟），不新建配置表；
- 不引入定时任务框架：由页面/读接口被访问时惰性调用 run_lazy_scans()，函数内保证幂等；
- 事件写入统一走 services.process_incoming_report，复用既有 AI 解释/建议/归档/角色链路；
- 视频线只做「区域级观测流水 + 频次升级」，不点名个人身份、输出严禁诊断语；
- 音频线 V2 文本信号只生成「建议心理老师关注」待复核工单，严禁结论性表述。
"""
from __future__ import annotations

import threading
from datetime import datetime, timedelta

from .database import get_connection
from .services import process_incoming_report

FMT = "%Y-%m-%d %H:%M:%S"

# 分级由低到高：用于「仅在等级升高时再次告警」的幂等控制
_TIER_RANK = {"": 0, "L1": 1, "L2": 2, "L3": 3}

# V1 声学事件 → 既有事件类别（不新增 category）
_V1_EVENT_TYPE = {
    "尖叫": "bullying",
    "哭喊": "bullying",
    "争吵": "violence",
    "摔打": "violence",
    "长时间无响应": "abnormal",
}
# V1 声学事件 → 风险等级（摔打/尖叫属即时危险，走高风险自动联动）
_V1_RISK_LEVEL = {
    "尖叫": "high",
    "摔打": "high",
    "哭喊": "medium",
    "争吵": "medium",
    "长时间无响应": "medium",
}

_SCAN_LOCK = threading.Lock()


def _to_dt(value) -> datetime | None:
    """兼容 ISO8601（带 T）与 'YYYY-MM-DD HH:MM:SS' 两种文本时间。"""
    if isinstance(value, datetime):
        return value
    s = str(value or "").strip()
    if not s:
        return None
    s = s.replace("T", " ")
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:26], fmt)
        except ValueError:
            continue
    return None


def _minutes_of_day(value) -> int:
    dt = _to_dt(value)
    if not dt:
        return -1
    return dt.hour * 60 + dt.minute


def _parse_hhmm(text: str, default: int) -> int:
    s = str(text or "").strip()
    if ":" not in s:
        return default
    try:
        h, m = s.split(":", 1)
        return max(0, min(1439, int(h) * 60 + int(m)))
    except (TypeError, ValueError):
        return default


def _parse_windows(text: str) -> list[tuple[int, int]]:
    """解析 'HH:MM-HH:MM,HH:MM-HH:MM' 为分钟区间列表。"""
    out: list[tuple[int, int]] = []
    for part in str(text or "").split(","):
        part = part.strip()
        if "-" not in part:
            continue
        a, b = part.split("-", 1)
        try:
            ah, am = a.strip().split(":", 1)
            bh, bm = b.strip().split(":", 1)
            start = int(ah) * 60 + int(am)
            end = int(bh) * 60 + int(bm)
        except (TypeError, ValueError):
            continue
        out.append((start, end))
    return out


def _in_windows(minutes: int, windows: list[tuple[int, int]]) -> bool:
    if minutes < 0:
        return False
    for start, end in windows:
        if start <= end:
            if start <= minutes <= end:
                return True
        elif minutes >= start or minutes <= end:  # 跨零点
            return True
    return False


def _load_thresholds(db_path: str) -> dict:
    """从 ai_student_risk_config 读取三条线阈值（缺失时回退默认值）。"""
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("SELECT key, value FROM ai_student_risk_config")
    raw = {r["key"]: r["value"] for r in cur.fetchall()}
    conn.close()

    def _num(key: str, default: float):
        try:
            return float(raw.get(key) or default)
        except (TypeError, ValueError):
            return float(default)

    return {
        "dedupe_min": int(_num("dedupe_min", 15)),
        "gate_t_class": int(_num("gate_t_class", 60)),
        "gate_t_evening": int(_num("gate_t_evening", 40)),
        "gate_t_weekend": int(_num("gate_t_weekend", 180)),
        "gate_evening_min": _parse_hhmm(raw.get("gate_evening_start"), 20 * 60 + 30),
        "gate_night_start": _parse_hhmm(raw.get("gate_night_start"), 22 * 60),
        "gate_night_end": _parse_hhmm(raw.get("gate_night_end"), 6 * 60 + 30),
        "gate_block_windows": _parse_windows(raw.get("gate_block_windows")),
        "solitude_window_sec": int(_num("solitude_window_sec", 90)),
        "solitude_freq_n": int(_num("solitude_freq_n", 5)),
        "solitude_window_days": int(_num("solitude_window_days", 7)),
        "solitude_sensitive_zones": [z.strip() for z in str(raw.get("solitude_sensitive_zones") or "").split(",") if z.strip()],
        "voice_v1_types": [t.strip() for t in str(raw.get("voice_v1_types") or "").split(",") if t.strip()],
        "voice_v2_keywords": [k.strip() for k in str(raw.get("voice_v2_keywords") or "").split(",") if k.strip()],
    }


def _dedup_ok(db_path: str, since_dt: datetime | None, dedupe_min: int, table: str, where: str, params: tuple) -> bool:
    """冷却窗口：同表内近 dedupe_min 分钟已有同类记录则不再重复告警。"""
    if since_dt is None:
        return True
    cutoff = (since_dt - timedelta(minutes=max(0, int(dedupe_min)))).isoformat()
    conn = get_connection(db_path)
    cur = conn.cursor()
    try:
        cur.execute(f"SELECT id FROM {table} WHERE {where} AND created_at >= ? LIMIT 1", (*params, cutoff))
        hit = cur.fetchone()
    except Exception:
        hit = None
    conn.close()
    return hit is None


def _emit_event(db_path, ai_service, *, device_id, location, event_time, override, extra, created_at_iso=None):
    """走统一事件写入链路，返回 events.id（失败返回 None，不影响主流程）。"""
    payload = {
        "device_id": device_id,
        "location": location,
        "event_time": str(event_time or datetime.now().strftime(FMT)),
        "people_count": int(override.get("people_count", 1) or 1),
        "bullying_score": 0.0,
        "violence_score": 0.0,
        "abnormal_behavior_score": 0.0,
        "follow_risk_score": 0.0,
        "crowd_density": 0.0,
        "extra": extra,
    }
    try:
        res = process_incoming_report(
            db_path,
            ai_service,
            payload,
            created_at_iso=created_at_iso,
            event_status=str(override.get("status") or "open"),
            notify_sms=(str(override.get("risk_level") or "") == "high"),
            event_override=override,
        )
        if isinstance(res, dict):
            return res.get("event_id")
    except Exception:
        return None
    return None


# —————————————————————————— 接入层写入 ——————————————————————————

def _mark_voice_processed(db_path: str, voice_id: int, event_id, status: str):
    """回写音频记录的处理结果；冷却期内未出单的记录以 event_id=-1 占位，避免重复扫描。"""
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        "UPDATE voice_events SET event_id=COALESCE(?, -1), status=? WHERE id=?",
        (event_id if event_id else None, status, voice_id),
    )
    conn.commit()
    conn.close()


def record_gate_access(db_path: str, body: dict) -> dict:
    """闸机通行流水写入：direction=out 时若无配对入校记录，由扫描生成 G1 计时。"""
    direction = str(body.get("direction") or "").strip().lower()
    if direction not in ("in", "out"):
        return {"ok": False, "message": "direction 必须为 in 或 out"}
    captured = _to_dt(body.get("captured_at") or body.get("event_time")) or datetime.now()
    student_id = body.get("student_id")
    card_no = str(body.get("card_no") or "").strip()
    if not student_id and card_no:
        conn = get_connection(db_path)
        cur = conn.cursor()
        cur.execute("SELECT student_id FROM gate_access_logs WHERE card_no=? AND student_id IS NOT NULL ORDER BY id DESC LIMIT 1", (card_no,))
        row = cur.fetchone()
        conn.close()
        if row:
            student_id = row["student_id"]
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO gate_access_logs (student_id, card_no, direction, gate_no, auth_source, captured_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (int(student_id) if student_id else None, card_no, direction,
         str(body.get("gate_no") or "未标注闸机"), str(body.get("auth_source") or "card"),
         captured.strftime(FMT), datetime.now().isoformat()),
    )
    log_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {"ok": True, "log_id": log_id, "direction": direction, "captured_at": captured.strftime(FMT)}


def record_solitude_observation(db_path: str, body: dict) -> dict:
    """视频线区域级独处观测写入（仅区域与镜头标签，不含个人身份）。"""
    zone = str(body.get("zone") or "").strip() or "未标注区域"
    observed = _to_dt(body.get("observed_at") or body.get("event_time")) or datetime.now()
    th = _load_thresholds(db_path)
    kind = str(body.get("zone_kind") or "").strip().lower()
    if kind not in ("sensitive", "normal"):
        kind = "sensitive" if zone in th["solitude_sensitive_zones"] else "normal"
    duration = int(float(body.get("duration_sec") or 0))
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO solitude_observations
        (student_ref, zone, zone_kind, time_slot, cam_label, duration_sec, confidence, escalated, observed_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        """,
        (str(body.get("student_ref") or "").strip(), zone, kind, f"{observed.hour:02d}",
         str(body.get("cam_label") or ""), duration, float(body.get("confidence") or 0),
         observed.strftime(FMT), datetime.now().isoformat()),
    )
    obs_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {"ok": True, "observation_id": obs_id, "zone": zone, "zone_kind": kind,
            "meets_window": duration >= th["solitude_window_sec"]}


def record_voice_event(db_path: str, body: dict) -> dict:
    """音频线接入：kind=V1 声学事件；kind=V2 文本信号（按关键词命中登记，待人工复核）。"""
    th = _load_thresholds(db_path)
    kind = str(body.get("kind") or "").strip().upper()
    if kind not in ("V1", "V2"):
        kind = "V2" if (body.get("text_transcript") or body.get("text")) else "V1"
    transcript = str(body.get("text_transcript") or body.get("text") or "").strip()
    event_name = str(body.get("event_type") or body.get("acoustic_type") or "").strip()
    hit_kw = [k for k in th["voice_v2_keywords"] if k and k in transcript]
    if kind == "V1":
        if not event_name:
            for t in th["voice_v1_types"]:
                if t in transcript or t in str(body.get("label") or ""):
                    event_name = t
                    break
        event_name = event_name or "长时间无响应"
        risk_level = _V1_RISK_LEVEL.get(event_name, "medium")
        mapped = _V1_EVENT_TYPE.get(event_name, "abnormal")
        keywords = event_name
    else:
        event_name = "V2"
        mapped = "abnormal"
        risk_level = "low"
        keywords = ",".join(hit_kw)
    zone = str(body.get("zone") or body.get("location") or "未标注区域").strip()
    now_iso = datetime.now().isoformat()
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO voice_events (kind, event_type, zone, device_id, text_transcript, keywords, risk_level, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
        """,
        ("V1" if kind.startswith("V1") else "V2", event_name, zone,
         str(body.get("device_id") or "mic-unknown"), transcript, keywords, risk_level, now_iso),
    )
    voice_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {"ok": True, "voice_event_id": voice_id, "kind": kind, "acoustic_type": event_name,
            "matched_keywords": hit_kw, "risk_level": risk_level}


# —————————————————————————— 闸机线扫描 ——————————————————————————

def _load_calendar_exceptions(db_path: str) -> dict:
    """校历例外日映射：'YYYY-MM-DD' → 'off'（调休放假）/ 'school'（周末补班）。"""
    conn = get_connection(db_path)
    cur = conn.cursor()
    try:
        cur.execute("SELECT calendar_date, day_type FROM calendar_exceptions")
        rows = [(str(r["calendar_date"]), str(r["day_type"])) for r in cur.fetchall()]
    except Exception:
        rows = []
    conn.close()
    return dict(rows)


def _calendar_day_type(dt: datetime, calendar: dict) -> str:
    return str((calendar or {}).get(dt.strftime("%Y-%m-%d"), "") or "")


def _gate_threshold(out_dt: datetime, th: dict, calendar: dict | None = None) -> tuple[int, str]:
    """离校超时分档阈值：校历例外优先于「按星期」的默认口径。"""
    exc = _calendar_day_type(out_dt, calendar)
    if exc == "off":
        return th["gate_t_weekend"], "例外·放假"
    if exc != "school" and out_dt.weekday() >= 5:
        return th["gate_t_weekend"], "周末"
    if _minutes_of_day(out_dt) >= th["gate_evening_min"]:
        return th["gate_t_evening"], "晚自习后"
    return th["gate_t_class"], "教学日"


def _need_g2_check(out_dt: datetime, calendar: dict | None = None) -> bool:
    """该出校时刻是否需要校验放行时段：放假/周末不校验，补班日校验。"""
    exc = _calendar_day_type(out_dt, calendar)
    if exc == "off":
        return False
    if exc == "school":
        return True
    return out_dt.weekday() < 5


def _has_leave_pass(cur, student_id: int, out_dt: datetime) -> bool:
    """存在覆盖出校时刻的请假/离校单，则不触发超时告警。"""
    cur.execute(
        """
        SELECT id FROM leave_passes
        WHERE student_id=? AND status IN ('active','returned') AND start_at<=? AND end_at>=?
        LIMIT 1
        """,
        (student_id, out_dt.strftime(FMT), out_dt.strftime(FMT)),
    )
    return cur.fetchone() is not None


def scan_absence_timeouts(db_path: str, ai_service=None, now: datetime | None = None) -> dict:
    """
    G1 离校未归超时：out 无配对 in 且时长超过阈值 T → L1；超 2T → L2；超 4T 或处于夜间 → L3。
    G2 非放行时段出校：教学日处于禁出时段且无请假单 → L2。
    幂等：计时行只在「分级升高且过了冷却窗口」时才生成新事件；配对后置 paired/closed。
    """
    now = now or datetime.now().replace(microsecond=0)
    th = _load_thresholds(db_path)
    since = (now - timedelta(days=7)).strftime(FMT)
    calendar = _load_calendar_exceptions(db_path)
    created = paired = waived = unwaived = alerts = 0

    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        "SELECT id, student_id, card_no, direction, gate_no, auth_source, captured_at FROM gate_access_logs WHERE captured_at>=? ORDER BY captured_at ASC",
        (since,),
    )
    logs = [dict(r) for r in cur.fetchall()]

    # 1) 配对：每个 out 之后是否出现同学生的 in
    outs = [r for r in logs if r["direction"] == "out" and r["student_id"]]
    ins_by_student: dict[int, list[datetime]] = {}
    for r in logs:
        if r["direction"] == "in" and r["student_id"]:
            ins_by_student.setdefault(int(r["student_id"]), []).append(_to_dt(r["captured_at"]))

    # 计时行索引：student_id|out_at -> 计时记录
    cur.execute(
        "SELECT id, student_id, out_at, paired, tier, status, rule_code, last_alert_at FROM absence_timers WHERE out_at>=?",
        (since,),
    )
    timers = {}
    g2_done = set()
    for r in cur.fetchall():
        d = dict(r)
        k = (d["student_id"], d["out_at"])
        if d["rule_code"] == "G2":
            g2_done.add(k)
        else:
            timers[k] = d

    for rec in outs:
        out_at = _to_dt(rec["captured_at"])
        if not out_at:
            continue
        key = (int(rec["student_id"]), out_at.strftime(FMT))
        ret = [t for t in ins_by_student.get(int(rec["student_id"]), []) if t > out_at]
        existing = timers.get(key)
        if ret:
            if existing and existing["paired"]:
                continue
            in_dt = min(ret)
            duration = round((in_dt - out_at).total_seconds() / 60.0, 1)
            if existing:
                cur.execute(
                    "UPDATE absence_timers SET in_at=?, paired=1, duration_min=?, status='closed', updated_at=? WHERE id=?",
                    (in_dt.strftime(FMT), duration, now.isoformat(), existing["id"]),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO absence_timers
                    (student_id, out_at, in_at, paired, duration_min, tier, rule_code, status, created_at, updated_at)
                    VALUES (?, ?, ?, 1, ?, '', 'G1', 'closed', ?, ?)
                    """,
                    (int(rec["student_id"]), key[1], in_dt.strftime(FMT), duration, now.isoformat(), now.isoformat()),
                )
            paired += 1
            conn.commit()
            continue

        # 2) 未归计时：建计时行（已存在则复用，保证幂等）
        if existing:
            timer_id, tier_now = existing["id"], existing["tier"] or ""
            last_alert = _to_dt(existing["last_alert_at"])
            status_now = existing["status"]
        else:
            cur.execute(
                """
                INSERT INTO absence_timers (student_id, out_at, paired, duration_min, tier, rule_code, status, created_at, updated_at)
                VALUES (?, ?, 0, 0, '', 'G1', 'open', ?, ?)
                """,
                (int(rec["student_id"]), key[1], now.isoformat(), now.isoformat()),
            )
            timer_id, tier_now, last_alert, status_now = cur.lastrowid, "", None, "open"
            timers[key] = {"id": timer_id, "tier": tier_now, "paired": 0, "status": status_now, "last_alert_at": last_alert}
            created += 1

        duration = round((now - out_at).total_seconds() / 60.0, 1)
        cur.execute("UPDATE absence_timers SET duration_min=?, updated_at=? WHERE id=?", (duration, now.isoformat(), timer_id))

        # 3) 请假单覆盖 → 不告警；撤销/销假后失豁免 → 恢复计时状态，由下一轮分级
        if _has_leave_pass(cur, int(rec["student_id"]), out_at):
            if status_now != "waived":
                cur.execute("UPDATE absence_timers SET status='waived', updated_at=? WHERE id=?", (now.isoformat(), timer_id))
                waived += 1
            conn.commit()
            continue
        if status_now == "waived":
            cur.execute("UPDATE absence_timers SET status='open', updated_at=? WHERE id=?", (now.isoformat(), timer_id))
            unwaived += 1

        t_min, day_kind = _gate_threshold(out_at, th, calendar)
        tier = ""
        if duration >= 4 * t_min or (_in_windows(_minutes_of_day(now), [(th["gate_night_start"], th["gate_night_end"])]) and duration > t_min):
            tier = "L3"
        elif duration >= 2 * t_min:
            tier = "L2"
        elif duration > t_min:
            tier = "L1"
        if not tier:
            conn.commit()
            continue

        if _TIER_RANK[tier] <= _TIER_RANK.get(tier_now or "", 0):
            conn.commit()
            continue
        # 冷却：同一条未归计时在 dedupe_min 分钟内不重复告警（按计时行自身 last_alert_at 判定，
        # 避免同一闸机下多名学生互相压制）
        if last_alert and (now - last_alert).total_seconds() / 60.0 < th["dedupe_min"]:
            cur.execute("UPDATE absence_timers SET tier=?, status='open', updated_at=? WHERE id=?", (tier, now.isoformat(), timer_id))
            conn.commit()
            continue

        risk_level = {"L1": "low", "L2": "medium", "L3": "high"}[tier]
        gate_label = str(rec["gate_no"] or "未标注闸机")
        conn.commit()
        conn.close()
        event_id = _emit_event(
            db_path, ai_service,
            device_id=f"gate-{gate_label}",
            location=f"{gate_label}｜离校未归",
            event_time=now.strftime(FMT),
            override={
                "event_type": "abnormal",
                "risk_level": risk_level,
                "risk_score": {"L1": 0.44, "L2": 0.62, "L3": 0.8}[tier],
                "priority_score": {"L1": 52, "L2": 70, "L3": 92}[tier],
                "people_count": 1,
                "alarm_reason": f"闸机线 G1：离校 {duration:.0f} 分钟仍未见入校刷卡（{day_kind}阈值 {t_min} 分钟），分级 {tier}。",
                "suggestion": "按分级联系班主任与监护人核实行踪；L3 同步安保与值班领导，回校后补销假。",
            },
            extra={"monitor_line": "gate", "rule_code": "G1", "timer_id": timer_id, "student_id": int(rec["student_id"]), "tier": tier},
            created_at_iso=now.isoformat(),
        )
        alerts += 1
        conn = get_connection(db_path)
        cur = conn.cursor()
        cur.execute(
            "UPDATE absence_timers SET tier=?, status='open', event_id=COALESCE(?, event_id), last_alert_at=?, updated_at=? WHERE id=?",
            (tier, event_id, now.isoformat(), now.isoformat(), timer_id),
        )
        conn.commit()

    # 4) G2 非放行时段出校：教学日（含补班）+ 禁出时段 + 无请假单 + 非凭证放行
    cur.execute(
        "SELECT id, student_id, gate_no, captured_at, auth_source FROM gate_access_logs WHERE direction='out' AND captured_at>=? ORDER BY captured_at DESC",
        (since,),
    )
    for r in cur.fetchall():
        d = dict(r)
        if not d["student_id"]:
            continue
        out_at = _to_dt(d["captured_at"])
        if not out_at or not _need_g2_check(out_at, calendar):
            continue
        if not _in_windows(_minutes_of_day(out_at), th["gate_block_windows"]):
            continue
        if str(d["auth_source"] or "").lower() in ("pass", "manual", "teacher"):
            continue
        if _has_leave_pass(cur, int(d["student_id"]), out_at):
            continue
        gkey = (int(d["student_id"]), out_at.strftime(FMT))
        if gkey in g2_done:
            continue
        if not _dedup_ok(db_path, out_at, th["dedupe_min"], "absence_timers", "rule_code='G2' AND student_id=?", (int(d["student_id"]),)):
            g2_done.add(gkey)
            continue
        cur.execute(
            """
            INSERT INTO absence_timers
            (student_id, out_at, in_at, paired, duration_min, tier, rule_code, status, last_alert_at, created_at, updated_at)
            VALUES (?, ?, NULL, 0, 0, 'L2', 'G2', 'open', ?, ?, ?)
            """,
            (int(d["student_id"]), out_at.strftime(FMT), now.isoformat(), now.isoformat(), now.isoformat()),
        )
        g2_id = cur.lastrowid
        g2_done.add(gkey)
        conn.commit()
        conn.close()
        gate_label = str(d["gate_no"] or "未标注闸机")
        event_id = _emit_event(
            db_path, ai_service,
            device_id=f"gate-{gate_label}",
            location=f"{gate_label}｜非放行时段出校",
            event_time=out_at.strftime(FMT),
            override={
                "event_type": "abnormal",
                "risk_level": "medium",
                "risk_score": 0.6,
                "priority_score": 68,
                "people_count": 1,
                "alarm_reason": f"闸机线 G2：{'补班日' if _calendar_day_type(out_at, calendar) == 'school' else '教学日'}非放行时段出现出校刷卡且无请假单，分级 L2。",
                "suggestion": "请闸机值班安保拦截确认，联系班主任核实放行依据并登记。",
                "status": "open",
            },
            extra={"monitor_line": "gate", "rule_code": "G2", "timer_id": g2_id, "student_id": int(d["student_id"])},
            created_at_iso=out_at.isoformat(),
        )
        alerts += 1
        conn = get_connection(db_path)
        cur = conn.cursor()
        cur.execute("UPDATE absence_timers SET event_id=COALESCE(?, event_id), updated_at=? WHERE id=?", (event_id, datetime.now().isoformat(), g2_id))
        conn.commit()

    conn.close()
    return {"created": created, "paired": paired, "waived": waived, "unwaived": unwaived, "alerts": alerts}


# —————————————————————————— 视频线扫描 ——————————————————————————

def scan_solitude_frequency(db_path: str, ai_service=None, now: datetime | None = None) -> dict:
    """
    区域级独处观测 + 频次升级：近 solitude_window_days 天内「同区域 × 同时段」独处窗口
    （duration_sec ≥ solitude_window_sec）达到 solitude_freq_n 次 → 升级「孤立倾向」提示。
    只输出区域级统计，不做跨镜识别、不点名个人身份、不给任何诊断结论。
    """
    now = now or datetime.now().replace(microsecond=0)
    th = _load_thresholds(db_path)
    since = (now - timedelta(days=th["solitude_window_days"])).strftime(FMT)
    escalated_zones = 0

    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        SELECT zone, time_slot, zone_kind, COUNT(*) AS c, MIN(observed_at) AS first_at, MAX(observed_at) AS last_at
        FROM solitude_observations
        WHERE observed_at>=? AND duration_sec>=? AND escalated=0
        GROUP BY zone, time_slot
        HAVING COUNT(*) >= ?
        ORDER BY c DESC
        """,
        (since, th["solitude_window_sec"], th["solitude_freq_n"]),
    )
    groups = [dict(r) for r in cur.fetchall()]
    conn.close()

    for g in groups:
        zone = g["zone"]
        slot = str(g["time_slot"] or "")
        cnt = int(g["c"])
        kind_cn = "敏感区域" if g["zone_kind"] == "sensitive" else "一般区域"
        conn = get_connection(db_path)
        cur = conn.cursor()
        cur.execute(
            "UPDATE solitude_observations SET escalated=1 WHERE zone=? AND time_slot=? AND observed_at>=? AND duration_sec>=? AND escalated=0",
            (zone, slot, since, th["solitude_window_sec"]),
        )
        conn.commit()
        conn.close()
        event_id = _emit_event(
            db_path, ai_service,
            device_id=f"cam-{zone}",
            location=f"{zone}｜区域独处频次",
            event_time=str(g["last_at"] or now.strftime(FMT)),
            override={
                "event_type": "abnormal",
                "risk_level": "medium",
                "risk_score": 0.6,
                "priority_score": 66,
                "people_count": 1,
                "alarm_reason": (
                    f"视频线：近 {th['solitude_window_days']} 天「{zone}」时段 {slot} 时出现单人停留 ≥{th['solitude_window_sec']} 秒 "
                    f"{cnt} 次（{kind_cn}），达到频次阈值 {th['solitude_freq_n']} 次，升级「孤立倾向」提示。"
                ),
                "suggestion": "仅作区域巡查与活动组织建议：安排教师增加该区域巡查、由班主任邀请参与集体活动；不做个人身份认定，不给出任何诊断结论。",
                "status": "open",
            },
            extra={"monitor_line": "video", "zone": zone, "time_slot": slot, "count": cnt},
            created_at_iso=now.isoformat(),
        )
        if event_id:
            escalated_zones += 1

    return {"escalated_zones": escalated_zones, "candidate_groups": len(groups)}


# —————————————————————————— 音频线扫描 ——————————————————————————

def scan_voice_events(db_path: str, ai_service=None, now: datetime | None = None) -> dict:
    """
    V1 声学事件 → 即时安全告警（映射既有 bullying/violence/abnormal 类别）。
    V2 文本信号 → 仅生成「建议心理老师关注」待复核工单，严禁结论性表述。
    幂等：每条音频记录只生成一次事件（event_id 回填）；冷却窗口内同区域同类信号不重复出单。
    """
    now = now or datetime.now().replace(microsecond=0)
    th = _load_thresholds(db_path)
    v1 = v2 = skipped = 0

    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        "SELECT id, kind, event_type, zone, device_id, text_transcript, keywords, risk_level, created_at FROM voice_events WHERE event_id IS NULL ORDER BY id ASC LIMIT 40"
    )
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()

    for r in rows:
        kind = str(r["kind"] or "V1").upper()
        created_dt = _to_dt(r["created_at"]) or now
        zone = str(r["zone"] or "未标注区域")
        if kind.startswith("V2"):
            transcript = str(r["text_transcript"] or "")
            kws = [k for k in th["voice_v2_keywords"] if k and k in transcript] or [k for k in str(r["keywords"] or "").split(",") if k]
            if not _dedup_ok(db_path, created_dt, th["dedupe_min"], "voice_events", "kind='V2' AND event_id>0 AND zone=?", (zone,)):
                _mark_voice_processed(db_path, r["id"], None, "closed")
                skipped += 1
                continue
            event_id = _emit_event(
                db_path, ai_service,
                device_id=str(r["device_id"] or "mic-unknown"),
                location=f"{zone}｜语音文本信号",
                event_time=created_dt.strftime(FMT),
                override={
                    "event_type": "abnormal",
                    "risk_level": "low",
                    "risk_score": 0.38,
                    "priority_score": 40,
                    "people_count": 1,
                    "status": "open",
                    "alarm_reason": (
                        f"音频线 V2 文本信号：区域「{zone}」命中表述关键词 {len(kws)} 个（{('、'.join(kws)) or '未列明'}），"
                        "建议心理老师关注，待人工复核。本条仅为信号提示，不构成任何诊断结论。"
                    ),
                    "suggestion": "由心理老师按校内关怀流程安排一次非评判性谈话，并与班主任、监护人沟通；复核前不向学生或家长转述原始表述。",
                },
                extra={"monitor_line": "voice", "voice_id": r["id"], "kind": "V2", "zone": zone},
                created_at_iso=created_dt.isoformat(),
            )
            v2 += 1 if event_id else 0
            final_status = "复核中"
        else:
            acoustic = str(r["event_type"] or "")
            mapped = _V1_EVENT_TYPE.get(acoustic, "abnormal")
            risk_level = str(r["risk_level"] or _V1_RISK_LEVEL.get(acoustic, "medium"))
            if not _dedup_ok(db_path, created_dt, th["dedupe_min"], "voice_events", "kind='V1' AND event_id>0 AND zone=? AND event_type=?", (zone, acoustic)):
                _mark_voice_processed(db_path, r["id"], None, "closed")
                skipped += 1
                continue
            event_id = _emit_event(
                db_path, ai_service,
                device_id=str(r["device_id"] or "mic-unknown"),
                location=f"{zone}｜声学事件",
                event_time=created_dt.strftime(FMT),
                override={
                    "event_type": mapped,
                    "risk_level": risk_level,
                    "risk_score": 0.78 if risk_level == "high" else 0.55,
                    "priority_score": 88 if risk_level == "high" else 60,
                    "people_count": 2 if acoustic in ("争吵", "摔打") else 1,
                    "alarm_reason": f"音频线 V1 声学事件：区域「{zone}」识别到{acoustic}，触发即时安全告警。",
                    "suggestion": "就近安保与值班教师立即到场确认；同步班主任，处置后登记并回写音频复核结果。",
                    "status": "open",
                },
                extra={"monitor_line": "voice", "voice_id": r["id"], "kind": "V1", "acoustic": acoustic, "zone": zone},
                created_at_iso=created_dt.isoformat(),
            )
            v1 += 1 if event_id else 0
            final_status = "open"

        _mark_voice_processed(db_path, r["id"], event_id, final_status)

    return {"v1_alerts": v1, "v2_tickets": v2, "cooled": skipped}


# —————————————————————————— 惰性扫描入口 ——————————————————————————

def run_lazy_scans(db_path: str, ai_service=None) -> dict:
    """页面/读接口被访问时调用；同一进程内串行，重复调用不产生重复事件。"""
    if not _SCAN_LOCK.acquire(blocking=False):
        return {"skipped": "扫描进行中"}
    try:
        now = datetime.now().replace(microsecond=0)
        return {
            "gate": scan_absence_timeouts(db_path, ai_service, now=now),
            "video": scan_solitude_frequency(db_path, ai_service, now=now),
            "voice": scan_voice_events(db_path, ai_service, now=now),
            "scanned_at": now.isoformat(),
        }
    finally:
        _SCAN_LOCK.release()


# —————————————————————————— 读接口 ——————————————————————————

def list_absence_timers(db_path: str, limit: int = 100) -> dict:
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        SELECT a.*, s.student_no, s.name, s.grade_class, s.guardian_phone
        FROM absence_timers a LEFT JOIN students s ON s.id = a.student_id
        ORDER BY datetime(a.out_at) DESC LIMIT ?
        """,
        (min(300, max(1, int(limit or 100))),),
    )
    rows = [dict(r) for r in cur.fetchall()]
    cur.execute("SELECT COUNT(*) AS c FROM absence_timers WHERE status='open' AND paired=0")
    open_cnt = int(cur.fetchone()["c"])
    cur.execute("SELECT COUNT(*) AS c FROM absence_timers WHERE rule_code='G2'")
    g2_cnt = int(cur.fetchone()["c"])
    conn.close()
    return {"ok": True, "items": rows, "open": open_cnt, "g2": g2_cnt}


def list_solitude_observations(db_path: str, limit: int = 200) -> dict:
    th = _load_thresholds(db_path)
    since = (datetime.now() - timedelta(days=th["solitude_window_days"])).strftime(FMT)
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("SELECT * FROM solitude_observations ORDER BY datetime(observed_at) DESC, id DESC LIMIT ?", (min(500, max(1, int(limit or 200))),))
    rows = [dict(r) for r in cur.fetchall()]
    cur.execute(
        """
        SELECT zone, time_slot, zone_kind, COUNT(*) AS c
        FROM solitude_observations
        WHERE datetime(observed_at)>=datetime(?) AND duration_sec>=?
        GROUP BY zone, time_slot ORDER BY c DESC
        """,
        (since, th["solitude_window_sec"]),
    )
    groups = [dict(r) for r in cur.fetchall()]
    conn.close()
    return {
        "ok": True,
        "items": rows,
        "groups": groups,
        "thresholds": {
            "window_sec": th["solitude_window_sec"],
            "freq_n": th["solitude_freq_n"],
            "window_days": th["solitude_window_days"],
            "sensitive_zones": th["solitude_sensitive_zones"],
        },
    }


def list_voice_events(db_path: str, limit: int = 100) -> dict:
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("SELECT * FROM voice_events ORDER BY id DESC LIMIT ?", (min(300, max(1, int(limit or 100))),))
    rows = [dict(r) for r in cur.fetchall()]
    cur.execute("SELECT kind, COUNT(*) AS c FROM voice_events GROUP BY kind")
    counts = {r["kind"]: int(r["c"]) for r in cur.fetchall()}
    cur.execute("SELECT COUNT(*) AS c FROM voice_events WHERE kind='V2' AND status<>'closed'")
    pending = int(cur.fetchone()["c"])
    conn.close()
    return {"ok": True, "items": rows, "counts": counts, "pending_review": pending}


# —————————————————————————— 请假单与校历例外（班主任录入） ——————————————————————————

LEAVE_STATUS_CN = {"active": "生效中", "returned": "已销假", "cancelled": "已撤销"}
DAY_TYPE_CN = {"off": "调休放假", "school": "周末补班"}


def teacher_class_scope(db_path: str, username: str, role: str):
    """班主任可见班级范围：管理员返回 None（全校不限），教师返回其负责的班级列表，未分配时为空列表。"""
    if str(role or "") == "admin":
        return None
    conn = get_connection(db_path)
    cur = conn.cursor()
    try:
        cur.execute("SELECT class_name FROM class_teachers WHERE teacher_username=?", (str(username or ""),))
        rows = [str(r["class_name"]) for r in cur.fetchall()]
    except Exception:
        rows = []
    conn.close()
    return rows


def _scope_clause(scope, column: str) -> tuple[str, list]:
    """拼装班级范围过滤条件：scope=None 不限；空列表按「1=0」拒绝，避免越权看到全校学生。"""
    if scope is None:
        return "", []
    names = [str(s) for s in scope if str(s or "").strip()]
    if not names:
        return "1 = 0", []
    return f"{column} IN ({', '.join(['?'] * len(names))})", names


def list_class_teachers(db_path: str) -> dict:
    """班级归属维护视图：全校班级 + 学生数 + 当前班主任，以及可选教师账号清单。"""
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        SELECT s.grade_class AS class_name, COUNT(*) AS student_count,
               MAX(t.teacher_username) AS teacher_username
        FROM students s LEFT JOIN class_teachers t ON t.class_name = s.grade_class
        GROUP BY s.grade_class HAVING s.grade_class <> '' ORDER BY s.grade_class
        """
    )
    items = [dict(r) for r in cur.fetchall()]
    cur.execute("SELECT id, username, display_name, role FROM users WHERE role='teacher' ORDER BY username")
    teachers = [{"username": r["username"], "display_name": str(r["display_name"] or r["username"])} for r in cur.fetchall()]
    conn.close()
    return {"ok": True, "items": items, "teachers": teachers}


def set_class_teacher(db_path: str, body: dict, operator: str = "") -> dict:
    """分配/改派班主任：teacher_username 为空表示解除该班归属；改派后新班主任即时获得本班可见范围。"""
    body = body if isinstance(body, dict) else {}
    class_name = str(body.get("class_name") or "").strip()[:40]
    teacher_username = str(body.get("teacher_username") or "").strip()[:60]
    if not class_name:
        return {"ok": False, "message": "请选择班级"}
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("SELECT COUNT(*) AS c FROM students WHERE grade_class=?", (class_name,))
    if int(cur.fetchone()["c"]) <= 0:
        conn.close()
        return {"ok": False, "message": f"班级「{class_name}」暂无学生，请先导入学生主档"}
    if not teacher_username:
        cur.execute("DELETE FROM class_teachers WHERE class_name=?", (class_name,))
        n = cur.rowcount
        conn.commit()
        conn.close()
        return {"ok": True, "class_name": class_name, "teacher_username": "", "removed": n}
    cur.execute("SELECT role FROM users WHERE username=?", (teacher_username,))
    row = cur.fetchone()
    if not row:
        conn.close()
        return {"ok": False, "message": "教师账号不存在"}
    if str(row["role"]) != "teacher":
        conn.close()
        return {"ok": False, "message": "只能把班级分配给教师账号"}
    cur.execute(
        """
        INSERT INTO class_teachers (class_name, teacher_username, operator, created_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(class_name) DO UPDATE SET teacher_username=excluded.teacher_username,
                                              operator=excluded.operator, created_at=excluded.created_at
        """,
        (class_name, teacher_username, str(operator or "")[:60], datetime.now().isoformat()),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "class_name": class_name, "teacher_username": teacher_username}


def search_students(db_path: str, keyword: str = "", limit: int = 20, scope=None) -> dict:
    """录入时选人：按学号/姓名/班级模糊匹配，并按班主任班级范围收敛（仅教师与管理员可调用）。"""
    kw = str(keyword or "").strip()
    n = min(50, max(1, int(limit or 20)))
    conn = get_connection(db_path)
    cur = conn.cursor()
    where, params = [], []
    if kw:
        where.append("(name LIKE ? OR student_no LIKE ? OR grade_class LIKE ?)")
        params += [f"%{kw}%"] * 3
    cond, cond_params = _scope_clause(scope, "grade_class")
    if cond:
        where.append(cond)
        params += cond_params
    sql = "SELECT id, student_no, name, grade_class FROM students"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY student_no LIMIT ?"
    params.append(n)
    cur.execute(sql, tuple(params))
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    res = {"ok": True, "items": rows}
    if scope is not None and not scope:
        res["message"] = "你尚未被分配班级，请联系管理员在「班主任-班级归属」中分配"
    return res


def list_leave_passes(db_path: str, limit: int = 100, status: str = "", keyword: str = "", scope=None) -> dict:
    """请假/离校单列表：可按状态与学号/姓名/班级/事由筛选，并限定在班主任所负责班级内。"""
    conn = get_connection(db_path)
    cur = conn.cursor()
    where, params = [], []
    if str(status or "") in LEAVE_STATUS_CN:
        where.append("p.status=?")
        params.append(str(status))
    kw = str(keyword or "").strip()
    if kw:
        where.append("(s.name LIKE ? OR s.student_no LIKE ? OR s.grade_class LIKE ? OR p.reason LIKE ?)")
        params += [f"%{kw}%"] * 4
    cond, cond_params = _scope_clause(scope, "s.grade_class")
    if cond:
        where.append(cond)
        params += cond_params
    base = " FROM leave_passes p LEFT JOIN students s ON s.id = p.student_id"
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    sql = "SELECT p.*, s.student_no, s.name, s.grade_class" + base + clause + " ORDER BY datetime(p.start_at) DESC LIMIT ?"
    cur.execute(sql, (*params, min(300, max(1, int(limit or 100)))))
    rows = [dict(r) for r in cur.fetchall()]
    # 统计卡与列表同口径：教师只看本班，管理员看全校
    cur.execute("SELECT p.status AS status, COUNT(*) AS c" + base + clause, tuple(params))
    counts = {r["status"]: int(r["c"]) for r in cur.fetchall()}
    cur.execute("SELECT calendar_date, day_type, reason, operator FROM calendar_exceptions ORDER BY calendar_date DESC LIMIT 60")
    calendar = [dict(r) for r in cur.fetchall()]
    conn.close()
    return {"ok": True, "items": rows, "counts": counts, "status_cn": LEAVE_STATUS_CN,
            "day_type_cn": DAY_TYPE_CN, "calendar": calendar, "scope": scope}


def create_leave_pass(db_path: str, body: dict, operator: str = "", scope=None) -> dict:
    """班主任录入请假/离校单：时间段覆盖出校刷卡时刻即可豁免 G1 超时告警。"""
    body = body if isinstance(body, dict) else {}
    try:
        student_id = int(body.get("student_id"))
    except (TypeError, ValueError):
        return {"ok": False, "message": "请选择学生"}
    start_dt = _to_dt(body.get("start_at"))
    end_dt = _to_dt(body.get("end_at"))
    if not start_dt or not end_dt:
        return {"ok": False, "message": "请假起止时间不能为空且格式需为 YYYY-MM-DDTHH:MM"}
    if end_dt <= start_dt:
        return {"ok": False, "message": "结束时间必须晚于开始时间"}
    if (end_dt - start_dt).days > 30:
        return {"ok": False, "message": "单张请假单跨度不得超过 30 天"}
    reason = str(body.get("reason") or "").strip()[:200]
    if not reason:
        return {"ok": False, "message": "请填写请假事由"}

    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("SELECT id, student_no, name, grade_class FROM students WHERE id=?", (student_id,))
    stu = cur.fetchone()
    if not stu:
        conn.close()
        return {"ok": False, "message": "学生不存在，请重新选择"}
    if scope is not None and str(stu["grade_class"] or "") not in [str(s) for s in scope]:
        conn.close()
        return {"ok": False, "message": "该学生不属于你所负责的班级，请联系管理员分配班级归属"}
    cur.execute(
        """
        SELECT id, start_at, end_at FROM leave_passes
        WHERE student_id=? AND status='active' AND start_at<? AND end_at>?
        LIMIT 1
        """,
        (student_id, end_dt.strftime(FMT), start_dt.strftime(FMT)),
    )
    dup = cur.fetchone()
    if dup:
        conn.close()
        return {"ok": False, "message": f"该学生在此时间段已有生效中的请假单（#{dup['id']}），请先撤销或调整时间"}
    now_iso = datetime.now().isoformat()
    cur.execute(
        """
        INSERT INTO leave_passes (student_id, reason, start_at, end_at, status, operator, created_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?)
        """,
        (student_id, reason, start_dt.strftime(FMT), end_dt.strftime(FMT), str(operator or "")[:60], now_iso),
    )
    pass_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {"ok": True, "id": pass_id, "student_name": stu["name"], "student_no": stu["student_no"],
            "grade_class": stu["grade_class"], "start_at": start_dt.strftime(FMT), "end_at": end_dt.strftime(FMT)}


def set_leave_pass_status(db_path: str, pass_id: int, action: str, scope=None) -> dict:
    """销假（returned）与撤销（cancelled）。撤销后豁免立即失效，由重跑扫描决定是否补发告警。

    归属口径：教师只能处理自己所负责班级学生的请假单（不再限制录入人，便于班主任交接）。
    """
    if action not in ("returned", "cancelled"):
        return {"ok": False, "message": "action 必须为 returned 或 cancelled"}
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        SELECT p.id, p.student_id, p.status, p.operator, p.start_at, p.end_at, s.grade_class
        FROM leave_passes p LEFT JOIN students s ON s.id = p.student_id WHERE p.id=?
        """,
        (int(pass_id),),
    )
    row = cur.fetchone()
    if not row:
        conn.close()
        return {"ok": False, "message": "请假单不存在"}
    if scope is not None and str(row["grade_class"] or "") not in [str(s) for s in scope]:
        conn.close()
        return {"ok": False, "message": "只能处理本班学生的请假单"}
    if row["status"] == "cancelled":
        conn.close()
        return {"ok": False, "message": "该请假单已撤销，不可重复操作"}
    if action == "returned" and row["status"] != "active":
        conn.close()
        return {"ok": False, "message": "仅生效中的请假单可以销假"}
    cur.execute("UPDATE leave_passes SET status=?, operator=? WHERE id=?", (action, str(row["operator"] or "")[:60], int(pass_id)))
    conn.commit()
    cur.execute("SELECT student_id FROM leave_passes WHERE id=?", (int(pass_id),))
    sid = int(cur.fetchone()["student_id"])
    conn.close()
    return {"ok": True, "id": int(pass_id), "status": action, "student_id": sid}


def upsert_calendar_exception(db_path: str, body: dict, operator: str = "") -> dict:
    """新增/覆盖校历例外日：同一日期只保留一条。"""
    body = body if isinstance(body, dict) else {}
    day = _to_dt(body.get("calendar_date") or body.get("date"))
    if not day:
        return {"ok": False, "message": "日期格式需为 YYYY-MM-DD"}
    day_type = str(body.get("day_type") or "").strip()
    if day_type not in DAY_TYPE_CN:
        return {"ok": False, "message": "day_type 必须为 off（调休放假）或 school（周末补班）"}
    reason = str(body.get("reason") or "").strip()[:120]
    date_str = day.strftime("%Y-%m-%d")
    now_iso = datetime.now().isoformat()
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO calendar_exceptions (calendar_date, day_type, reason, operator, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(calendar_date) DO UPDATE SET day_type=excluded.day_type, reason=excluded.reason,
                                                 operator=excluded.operator, created_at=excluded.created_at
        """,
        (date_str, day_type, reason, str(operator or "")[:60], now_iso),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "calendar_date": date_str, "day_type": day_type}


def delete_calendar_exception(db_path: str, date_str: str) -> dict:
    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("DELETE FROM calendar_exceptions WHERE calendar_date=?", (str(date_str or "").strip()[:10],))
    n = cur.rowcount
    conn.commit()
    conn.close()
    if not n:
        return {"ok": False, "message": "未找到该例外日"}
    return {"ok": True, "calendar_date": str(date_str or "").strip()[:10]}

