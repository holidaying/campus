"""
演示用模拟硬件上报数据：覆盖多地点、多时段、多事件类型，便于测试看板/热区/报表/AI链路。
每条记录走 process_incoming_report，与真实 STM32 上报一致。
"""
from __future__ import annotations

from datetime import datetime, timedelta

from .services import clear_events_and_reports, process_incoming_report

# 每条：day_offset=距今天数，hour=小时，其余为传感器语义字段（与 /api/report 一致）
_DEMO_ROWS: list[dict] = [
    {"day_offset": 0, "hour": 7, "minute": 20, "device_id": "stm32-gate-01", "location": "教学楼A-东门", "people_count": 8, "bullying_score": 0.72, "violence_score": 0.25, "abnormal_behavior_score": 0.55, "follow_risk_score": 0.45, "crowd_density": 0.35},
    {"day_offset": 0, "hour": 8, "minute": 5, "device_id": "stm32-gate-01", "location": "教学楼A-东门", "people_count": 22, "bullying_score": 0.45, "violence_score": 0.3, "abnormal_behavior_score": 0.5, "follow_risk_score": 0.4, "crowd_density": 0.82},
    {"day_offset": 0, "hour": 12, "minute": 10, "device_id": "stm32-canteen", "location": "食堂二楼", "people_count": 45, "bullying_score": 0.35, "violence_score": 0.28, "abnormal_behavior_score": 0.48, "follow_risk_score": 0.35, "crowd_density": 0.88},
    {"day_offset": 0, "hour": 15, "minute": 40, "device_id": "stm32-playground", "location": "操场北侧", "people_count": 18, "bullying_score": 0.68, "violence_score": 0.72, "abnormal_behavior_score": 0.62, "follow_risk_score": 0.38, "crowd_density": 0.55},
    {"day_offset": 0, "hour": 18, "minute": 25, "device_id": "stm32-dorm", "location": "宿舍楼3栋走廊", "people_count": 6, "bullying_score": 0.55, "violence_score": 0.22, "abnormal_behavior_score": 0.42, "follow_risk_score": 0.68, "crowd_density": 0.3},
    {"day_offset": 1, "hour": 7, "minute": 50, "device_id": "stm32-lib", "location": "图书馆侧门", "people_count": 5, "bullying_score": 0.7, "violence_score": 0.2, "abnormal_behavior_score": 0.58, "follow_risk_score": 0.55, "crowd_density": 0.25},
    {"day_offset": 1, "hour": 9, "minute": 15, "device_id": "stm32-gate-01", "location": "教学楼A-东门", "people_count": 14, "bullying_score": 0.78, "violence_score": 0.4, "abnormal_behavior_score": 0.7, "follow_risk_score": 0.5, "crowd_density": 0.5},
    {"day_offset": 1, "hour": 11, "minute": 0, "device_id": "stm32-canteen", "location": "食堂二楼", "people_count": 38, "bullying_score": 0.4, "violence_score": 0.32, "abnormal_behavior_score": 0.52, "follow_risk_score": 0.42, "crowd_density": 0.8},
    {"day_offset": 1, "hour": 14, "minute": 30, "device_id": "stm32-playground", "location": "操场北侧", "people_count": 25, "bullying_score": 0.5, "violence_score": 0.75, "abnormal_behavior_score": 0.55, "follow_risk_score": 0.4, "crowd_density": 0.62},
    {"day_offset": 2, "hour": 8, "minute": 0, "device_id": "stm32-gate-02", "location": "实验楼西门", "people_count": 10, "bullying_score": 0.66, "violence_score": 0.35, "abnormal_behavior_score": 0.68, "follow_risk_score": 0.58, "crowd_density": 0.4},
    {"day_offset": 2, "hour": 10, "minute": 45, "device_id": "stm32-dorm", "location": "宿舍楼3栋走廊", "people_count": 4, "bullying_score": 0.6, "violence_score": 0.18, "abnormal_behavior_score": 0.45, "follow_risk_score": 0.65, "crowd_density": 0.22},
    {"day_offset": 2, "hour": 16, "minute": 20, "device_id": "stm32-gate-01", "location": "教学楼A-东门", "people_count": 30, "bullying_score": 0.48, "violence_score": 0.45, "abnormal_behavior_score": 0.55, "follow_risk_score": 0.48, "crowd_density": 0.77},
    {"day_offset": 3, "hour": 7, "minute": 30, "device_id": "stm32-lib", "location": "图书馆侧门", "people_count": 7, "bullying_score": 0.74, "violence_score": 0.24, "abnormal_behavior_score": 0.6, "follow_risk_score": 0.52, "crowd_density": 0.32},
    {"day_offset": 3, "hour": 13, "minute": 10, "device_id": "stm32-canteen", "location": "食堂二楼", "people_count": 50, "bullying_score": 0.38, "violence_score": 0.3, "abnormal_behavior_score": 0.5, "follow_risk_score": 0.38, "crowd_density": 0.9},
    {"day_offset": 4, "hour": 9, "minute": 40, "device_id": "stm32-playground", "location": "操场北侧", "people_count": 20, "bullying_score": 0.52, "violence_score": 0.71, "abnormal_behavior_score": 0.66, "follow_risk_score": 0.35, "crowd_density": 0.58},
    {"day_offset": 4, "hour": 19, "minute": 5, "device_id": "stm32-dorm", "location": "宿舍楼3栋走廊", "people_count": 9, "bullying_score": 0.58, "violence_score": 0.2, "abnormal_behavior_score": 0.44, "follow_risk_score": 0.62, "crowd_density": 0.28},
    {"day_offset": 5, "hour": 8, "minute": 15, "device_id": "stm32-gate-01", "location": "教学楼A-东门", "people_count": 16, "bullying_score": 0.8, "violence_score": 0.38, "abnormal_behavior_score": 0.72, "follow_risk_score": 0.55, "crowd_density": 0.48},
    {"day_offset": 5, "hour": 12, "minute": 0, "device_id": "stm32-gate-02", "location": "实验楼西门", "people_count": 12, "bullying_score": 0.42, "violence_score": 0.68, "abnormal_behavior_score": 0.6, "follow_risk_score": 0.45, "crowd_density": 0.5},
    {"day_offset": 6, "hour": 11, "minute": 30, "device_id": "stm32-canteen", "location": "食堂二楼", "people_count": 42, "bullying_score": 0.36, "violence_score": 0.26, "abnormal_behavior_score": 0.46, "follow_risk_score": 0.4, "crowd_density": 0.85},
    {"day_offset": 7, "hour": 14, "minute": 0, "device_id": "stm32-lib", "location": "图书馆侧门", "people_count": 6, "bullying_score": 0.69, "violence_score": 0.22, "abnormal_behavior_score": 0.57, "follow_risk_score": 0.6, "crowd_density": 0.28},
    {"day_offset": 8, "hour": 10, "minute": 0, "device_id": "stm32-playground", "location": "操场北侧", "people_count": 28, "bullying_score": 0.55, "violence_score": 0.73, "abnormal_behavior_score": 0.64, "follow_risk_score": 0.42, "crowd_density": 0.65},
    {"day_offset": 9, "hour": 17, "minute": 10, "device_id": "stm32-gate-01", "location": "教学楼A-东门", "people_count": 24, "bullying_score": 0.5, "violence_score": 0.42, "abnormal_behavior_score": 0.54, "follow_risk_score": 0.5, "crowd_density": 0.74},
    {"day_offset": 10, "hour": 8, "minute": 45, "device_id": "stm32-dorm", "location": "宿舍楼3栋走廊", "people_count": 5, "bullying_score": 0.62, "violence_score": 0.19, "abnormal_behavior_score": 0.43, "follow_risk_score": 0.66, "crowd_density": 0.26},
    {"day_offset": 11, "hour": 12, "minute": 30, "device_id": "stm32-canteen", "location": "食堂二楼", "people_count": 48, "bullying_score": 0.4, "violence_score": 0.29, "abnormal_behavior_score": 0.51, "follow_risk_score": 0.36, "crowd_density": 0.87},
    {"day_offset": 12, "hour": 15, "minute": 45, "device_id": "stm32-gate-02", "location": "实验楼西门", "people_count": 11, "bullying_score": 0.64, "violence_score": 0.36, "abnormal_behavior_score": 0.67, "follow_risk_score": 0.56, "crowd_density": 0.44},
    {"day_offset": 13, "hour": 9, "minute": 20, "device_id": "stm32-lib", "location": "图书馆侧门", "people_count": 8, "bullying_score": 0.76, "violence_score": 0.21, "abnormal_behavior_score": 0.61, "follow_risk_score": 0.54, "crowd_density": 0.34},
]


def seed_demo_data(db_path: str, ai_service, *, clear_first: bool = False) -> dict:
    """
    注入演示数据。clear_first=True 时先清空 events 与 sensor_reports。
    部分事件标记为 closed，便于统计「未关闭」等维度。
    """
    if clear_first:
        clear_events_and_reports(db_path)

    anchor = datetime.now().replace(second=0, microsecond=0)
    inserted = 0
    for i, row in enumerate(_DEMO_ROWS):
        day_offset = int(row["day_offset"])
        hour = int(row["hour"])
        minute = int(row.get("minute", 0))
        dt = anchor - timedelta(days=day_offset)
        dt = dt.replace(hour=hour, minute=minute)
        payload = {
            "device_id": row["device_id"],
            "location": row["location"],
            "people_count": row["people_count"],
            "bullying_score": row["bullying_score"],
            "violence_score": row["violence_score"],
            "abnormal_behavior_score": row["abnormal_behavior_score"],
            "follow_risk_score": row["follow_risk_score"],
            "crowd_density": row["crowd_density"],
            "event_time": dt.strftime("%Y-%m-%d %H:%M:%S"),
            "extra": {"demo": True, "seq": i},
        }
        # 约三分之一演示为已关闭事件
        status = "closed" if i % 3 == 0 else "open"
        process_incoming_report(
            db_path,
            ai_service,
            payload,
            created_at_iso=dt.isoformat(),
            event_status=status,
            notify_sms=False,
        )
        inserted += 1

    return {"inserted": inserted, "cleared": clear_first}


# ——————————————————— 三条监测线演示数据 ———————————————————

_DEMO_STUDENTS = [
    (f"S2024{i:03d}", f"演示学生{i:02d}", f"高一({(i % 6) + 1})班", f"1380000{i:04d}")
    for i in range(1, 21)
]


def _expected_tier(out_at, now, th):
    """与 risk_monitor.scan_absence_timeouts 保持同一口径的分级推算。"""
    from .risk_monitor import _gate_threshold, _in_windows, _minutes_of_day

    t_min, _kind = _gate_threshold(out_at, th)
    duration = (now - out_at).total_seconds() / 60.0
    if duration <= t_min:
        return ""
    night = _in_windows(_minutes_of_day(now), [(th["gate_night_start"], th["gate_night_end"])])
    if duration >= 4 * t_min or night:
        return "L3"
    if duration >= 2 * t_min:
        return "L2"
    return "L1"


def _find_out_at(now, th, target_tier):
    """回推一个「恰好吃到 target_tier」的出校时刻（避开非放行时段，避免与 G2 混淆）。"""
    from .risk_monitor import _in_windows, _minutes_of_day

    for back in range(30, 3000, 5):
        cand = now - timedelta(minutes=back)
        if cand.weekday() < 5 and _in_windows(_minutes_of_day(cand), th["gate_block_windows"]):
            continue
        if _expected_tier(cand, now, th) == target_tier:
            return cand
    return now - timedelta(hours=3)


def _last_school_day(now, back_days=1):
    """最近的教学日（跳过周六周日）。"""
    d = now - timedelta(days=back_days)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def seed_risk_monitor_data(db_path: str, ai_service) -> dict:
    """
    注入闸机 / 视频 / 音频三条线演示数据，并立即触发一次惰性扫描生成事件。
    幂等：students 表已有数据时直接跳过，重复执行不会翻倍。
    """
    from .database import get_connection
    from .risk_monitor import FMT, _load_thresholds, run_lazy_scans

    conn = get_connection(db_path)
    cur = conn.cursor()
    cur.execute("SELECT COUNT(*) AS c FROM students")
    if int(cur.fetchone()["c"]) > 0:
        conn.close()
        return {"skipped": True, "students": 0, "gate_logs": 0, "solitude": 0, "voice_events": 0}

    now = datetime.now().replace(second=0, microsecond=0)
    th = _load_thresholds(db_path)
    now_iso = datetime.now().isoformat()

    # 1) 学生主档
    sid: dict[str, int] = {}
    for no, name, cls, phone in _DEMO_STUDENTS:
        cur.execute(
            "INSERT OR IGNORE INTO students (student_no, name, grade_class, guardian_phone, created_at) VALUES (?, ?, ?, ?, ?)",
            (no, name, cls, phone, now_iso),
        )
    cur.execute("SELECT id, student_no FROM students")
    for r in cur.fetchall():
        sid[r["student_no"]] = int(r["id"])
    students_cnt = len(sid)

    def _add_gate(student_no, direction, captured, gate="东门闸机", auth="card"):
        cur.execute(
            """
            INSERT INTO gate_access_logs (student_id, card_no, direction, gate_no, auth_source, captured_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (sid.get(student_no), f"C{student_no}", direction, gate, auth, captured.strftime(FMT), now_iso),
        )
        return 1

    gate_cnt = 0
    # 2) G1 离校未归：L1 / L2 / L3 各一名学生，均无配对入校
    tier_students = ["S2024001", "S2024002", "S2024003"]
    for no, tier in zip(tier_students, ("L1", "L2", "L3")):
        out_at = _find_out_at(now, th, tier)
        gate_cnt += _add_gate(no, "out", out_at, "东门闸机")

    # 3) G2 非放行时段出校：上一教学日 09:30 / 15:10 出校，随后被安保劝返回校（已配对，只出 G2）
    day = _last_school_day(now)
    g2_cases = [("S2024004", day.replace(hour=9, minute=30)), ("S2024005", day.replace(hour=15, minute=10))]
    for no, out_at in g2_cases:
        gate_cnt += _add_gate(no, "out", out_at, "西门闸机")
        gate_cnt += _add_gate(no, "in", out_at + timedelta(minutes=8), "西门闸机")

    # 4) 已请假并按时销假：出校 30 分钟后回校，请假单覆盖出校时刻
    leave_cnt = 0
    for no in ("S2024006", "S2024007", "S2024008"):
        out_at = day.replace(hour=10, minute=20)
        gate_cnt += _add_gate(no, "out", out_at, "东门闸机", auth="pass")
        gate_cnt += _add_gate(no, "in", out_at + timedelta(minutes=35), "东门闸机", auth="pass")
        cur.execute(
            """
            INSERT INTO leave_passes (student_id, reason, start_at, end_at, status, operator, created_at)
            VALUES (?, ?, ?, ?, 'returned', '班主任', ?)
            """,
            (sid[no], "医院复诊", (out_at - timedelta(minutes=20)).strftime(FMT),
             (out_at + timedelta(hours=2)).strftime(FMT), now_iso),
        )
        leave_cnt += 1

    # 5) 一名学生持有效请假单离校未归（应被判为「请假单覆盖」，不触发 G1 告警）
    out_open = now - timedelta(hours=2)
    gate_cnt += _add_gate("S2024009", "out", out_open, "东门闸机")
    cur.execute(
        "SELECT COUNT(*) AS c FROM leave_passes WHERE student_id=?",
        (sid["S2024009"],),
    )
    if int(cur.fetchone()["c"]) == 0:
        cur.execute(
            """
            INSERT INTO leave_passes (student_id, reason, start_at, end_at, status, operator, created_at)
            VALUES (?, ?, ?, ?, 'active', '年级组长', ?)
            """,
            (sid["S2024009"], "家校共育谈话", (out_open - timedelta(minutes=30)).strftime(FMT),
             (out_open + timedelta(hours=6)).strftime(FMT), now_iso),
        )
        leave_cnt += 1

    # 6) 视频线：敏感区域 × 夜间时段 达到频次阈值；一般区域作为未达阈值对照
    solitude_cnt = 0
    sensitive_zone = (th["solitude_sensitive_zones"] or ["楼梯间死角"])[0]
    for day_back in range(1, 8):
        d = _last_school_day(now, day_back).replace(hour=21, minute=10 + day_back)
        cur.execute(
            """
            INSERT INTO solitude_observations
            (student_ref, zone, zone_kind, time_slot, cam_label, duration_sec, confidence, escalated, observed_at, created_at)
            VALUES (?, ?, 'sensitive', '21', ?, ?, ?, 0, ?, ?)
            """,
            (f"匿名-A{day_back}", sensitive_zone, f"cam-{sensitive_zone}", 95 + day_back * 6,
             round(0.62 + day_back * 0.03, 2), d.strftime(FMT), now_iso),
        )
        solitude_cnt += 1
    for day_back in range(1, 4):
        d = _last_school_day(now, day_back).replace(hour=15, minute=5)
        cur.execute(
            """
            INSERT INTO solitude_observations
            (student_ref, zone, zone_kind, time_slot, cam_label, duration_sec, confidence, escalated, observed_at, created_at)
            VALUES (?, ?, 'normal', '15', ?, ?, ?, 0, ?, ?)
            """,
            (f"匿名-B{day_back}", "图书馆侧门", "cam-library-02", 120, 0.71, d.strftime(FMT), now_iso),
        )
        solitude_cnt += 1

    # 7) 音频线：V1 声学事件 2 条（区域不同，避开冷却窗口），V2 文本信号 1 条（待复核）
    voice_cnt = 0
    v1_rows = [
        ("V1", "尖叫", "宿舍楼3栋走廊", "mic-dorm-03", "（声学事件，无转写文本）", now - timedelta(hours=3)),
        ("V1", "争吵", "操场北侧", "mic-playground-01", "（声学事件，无转写文本）", now - timedelta(hours=5)),
        ("V2", "V2", "图书馆侧门", "mic-lib-02", "最近总是觉得撑不下去，也不想待在这里了。", now - timedelta(hours=4)),
    ]
    for kind, etype, zone, dev, text, ts in v1_rows:
        kws = ""
        if kind == "V2":
            kws = ",".join([k for k in th["voice_v2_keywords"] if k and k in text])
        cur.execute(
            """
            INSERT INTO voice_events (kind, event_type, zone, device_id, text_transcript, keywords, risk_level, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
            """,
            (kind, etype, zone, dev, text, kws, "high" if etype == "尖叫" else "medium", ts.isoformat()),
        )
        voice_cnt += 1

    conn.commit()
    conn.close()

    scan = run_lazy_scans(db_path, ai_service)
    return {
        "skipped": False,
        "students": students_cnt,
        "gate_logs": gate_cnt,
        "leave_passes": leave_cnt,
        "solitude": solitude_cnt,
        "voice_events": voice_cnt,
        "scan": scan,
    }
