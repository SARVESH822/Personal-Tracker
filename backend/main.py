from contextlib import asynccontextmanager
import csv
import io
import json
import math
import os
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import asc, desc
from sqlalchemy.orm import Session

from database import Base, DATABASE_BACKEND, SessionLocal, engine, get_db
from models import (
    AttendanceLog,
    BadHabit,
    BadHabitLog,
    DailyReflection,
    Habit,
    HabitLog,
    SleepLog,
    Subject,
    Task,
    UserSettings,
    WeightLog,
    WorkoutLog,
)
from schemas import (
    AttendanceLogCreate,
    AttendanceLogOut,
    BadHabitCreate,
    BadHabitLogCreate,
    BadHabitLogOut,
    BadHabitOut,
    BadHabitUpdate,
    CarryOverRequest,
    HabitCreate,
    HabitOut,
    HabitToggleRequest,
    HabitUpdate,
    ReflectionCreate,
    ReflectionOut,
    SettingsOut,
    SettingsUpdate,
    ShutdownSaveRequest,
    SleepCreate,
    SleepOut,
    SubjectCreate,
    SubjectStatsOut,
    SubjectUpdate,
    TaskCreate,
    TaskOut,
    TaskUpdate,
    WeightCreate,
    WeightOut,
    WeightSummaryOut,
    WorkoutCreate,
    WorkoutOut,
    WorkoutSummaryOut,
)
from seed import DEFAULT_BANNER_REMINDERS, seed_database

NON_WORKOUT_SPLITS = {"Rest Day", "Missed"}
ABSENCE_PENALTY_NAME = "Unnecessary Class Absence"


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_database(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="Personal Tracker API",
    version="1.0.0",
    lifespan=lifespan,
)

# Configure CORS for local dev and Vercel production frontend
_raw_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
if _raw_origins == "*" or not _raw_origins:
    _origins = ["*"]
    _allow_credentials = False
else:
    _origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]
    _allow_credentials = True

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=_allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def get_or_create_settings(db: Session) -> UserSettings:
    settings = db.query(UserSettings).filter(UserSettings.id == 1).first()
    if settings is None:
        seed_database(db)
        settings = db.query(UserSettings).filter(UserSettings.id == 1).first()
    return settings


def serialize_settings(settings: UserSettings) -> SettingsOut:
    try:
        reminders = json.loads(settings.banner_reminders)
        if not isinstance(reminders, list):
            reminders = DEFAULT_BANNER_REMINDERS
    except (ValueError, TypeError):
        reminders = DEFAULT_BANNER_REMINDERS
    return SettingsOut(
        id=settings.id,
        height_cm=settings.height_cm,
        starting_weight_kg=settings.starting_weight_kg,
        target_weight_kg=settings.target_weight_kg,
        banner_reminders=reminders,
        enable_bonus_points=settings.enable_bonus_points,
        bonus_gym_points=settings.bonus_gym_points,
        bonus_top3_points=settings.bonus_top3_points,
        default_attendance_target=settings.default_attendance_target,
        updated_at=settings.updated_at,
    )


def bmi_category(bmi: float) -> str:
    if bmi < 18.5:
        return "Underweight"
    if bmi < 25.0:
        return "Normal"
    if bmi < 30.0:
        return "Overweight"
    return "Obese"


def calculate_sleep_hours(bedtime: str, wake_time: str) -> float:
    try:
        bh, bm = [int(x) for x in bedtime.split(":")]
        wh, wm = [int(x) for x in wake_time.split(":")]
    except ValueError:
        raise HTTPException(status_code=400, detail="Times must use HH:MM format.")
    if not (0 <= bh <= 23 and 0 <= bm <= 59 and 0 <= wh <= 23 and 0 <= wm <= 59):
        raise HTTPException(status_code=400, detail="Invalid clock time value.")
    bed_min = bh * 60 + bm
    wake_min = wh * 60 + wm
    diff_min = wake_min - bed_min
    if diff_min <= 0:
        diff_min += 24 * 60
    return round(diff_min / 60.0, 2)


def calculate_daily_score(db: Session, target_date: date, settings: UserSettings) -> dict:
    bad_logs = (
        db.query(BadHabitLog)
        .filter(BadHabitLog.log_date == target_date)
        .all()
    )
    total_penalty = sum(log.penalty_points for log in bad_logs)
    minutes_wasted = sum(log.minutes_wasted for log in bad_logs)

    bonus_breakdown = []
    total_bonus = 0

    workout = (
        db.query(WorkoutLog)
        .filter(WorkoutLog.log_date == target_date)
        .first()
    )
    worked_out = workout is not None and workout.split_tag not in NON_WORKOUT_SPLITS

    top3_tasks = (
        db.query(Task)
        .filter(Task.task_date == target_date, Task.is_top3.is_(True))
        .all()
    )
    top3_done = sum(1 for t in top3_tasks if t.completed)
    top3_total = len(top3_tasks)
    all_top3_done = top3_total > 0 and top3_done == top3_total

    if settings.enable_bonus_points:
        if worked_out and settings.bonus_gym_points > 0:
            total_bonus += settings.bonus_gym_points
            bonus_breakdown.append(
                {"label": f"Gym ({workout.split_tag})", "points": settings.bonus_gym_points}
            )
        if all_top3_done and settings.bonus_top3_points > 0:
            total_bonus += settings.bonus_top3_points
            bonus_breakdown.append(
                {"label": "Top 3 Completed", "points": settings.bonus_top3_points}
            )

    raw_score = 100 - total_penalty + total_bonus
    final_score = max(0, raw_score)

    return {
        "date": target_date.isoformat(),
        "base_score": 100,
        "total_penalty": total_penalty,
        "total_bonus": total_bonus,
        "bonus_enabled": settings.enable_bonus_points,
        "bonus_breakdown": bonus_breakdown,
        "score": final_score,
        "raw_score": raw_score,
        "minutes_wasted": minutes_wasted,
        "penalties_count": len(bad_logs),
        "worked_out": worked_out,
        "workout_split": workout.split_tag if workout else None,
        "top3_done": top3_done,
        "top3_total": top3_total,
    }


def compute_workout_streak(workout_map: Dict[date, str], reference_date: date) -> int:
    """
    Counts consecutive workout days ending on reference_date (or yesterday if
    today is not yet logged). 'Rest Day' preserves the streak without
    incrementing the workout count; 'Missed' or an unlogged gap breaks it.
    """
    cursor = reference_date
    if cursor not in workout_map:
        cursor = reference_date - timedelta(days=1)

    streak = 0
    while cursor in workout_map:
        split = workout_map[cursor]
        if split == "Missed":
            break
        if split not in NON_WORKOUT_SPLITS:
            streak += 1
        cursor -= timedelta(days=1)
    return streak


def compute_habit_stats(
    completed_dates_set: set,
    reference_date: date,
    window_days: int,
) -> dict:
    # Current streak (ending today, or yesterday if today not checked yet)
    cursor = reference_date
    if cursor not in completed_dates_set:
        cursor = reference_date - timedelta(days=1)
    current_streak = 0
    while cursor in completed_dates_set:
        current_streak += 1
        cursor -= timedelta(days=1)

    # Longest streak across all history
    longest_streak = 0
    if completed_dates_set:
        sorted_dates = sorted(completed_dates_set)
        run = 1
        longest_streak = 1
        for i in range(1, len(sorted_dates)):
            if sorted_dates[i] == sorted_dates[i - 1] + timedelta(days=1):
                run += 1
                if run > longest_streak:
                    longest_streak = run
            else:
                run = 1

    # Completion % over the requested window
    start_date = reference_date - timedelta(days=window_days - 1)
    completed_in_window = sum(
        1 for d in completed_dates_set if start_date <= d <= reference_date
    )
    completion_pct = round((completed_in_window / window_days) * 100.0, 1) if window_days > 0 else 0.0

    return {
        "current_streak": current_streak,
        "longest_streak": longest_streak,
        "completion_pct": completion_pct,
    }


def compute_subject_stats(subject: Subject, logs: List[AttendanceLog]) -> SubjectStatsOut:
    attended = sum(log.weight for log in logs if log.status == "Present")
    total = sum(log.weight for log in logs)
    missed = total - attended
    target = subject.target_pct / 100.0
    eps = 1e-9

    if total == 0:
        pct = 100.0
        status = "no_classes"
        safe_to_miss = 0
        must_attend_next = 0
    else:
        pct = round((attended / total) * 100.0, 2)
        ratio = attended / total
        if ratio + eps >= target:
            status = "safe"
            if target > 0:
                safe_to_miss = max(0, math.floor((attended / target) - total + eps))
            else:
                safe_to_miss = 0
            must_attend_next = 0
        else:
            status = "below"
            safe_to_miss = 0
            if target >= 1.0 - eps:
                must_attend_next = None  # Cannot recover to 100% once missed
            else:
                must_attend_next = max(
                    1,
                    math.ceil(((target * total) - attended) / (1.0 - target) - eps),
                )

    recent_logs = sorted(
        logs,
        key=lambda l: (l.log_date, l.id),
        reverse=True,
    )[:20]

    return SubjectStatsOut(
        id=subject.id,
        name=subject.name,
        code=subject.code,
        target_pct=subject.target_pct,
        attended_weighted=attended,
        total_weighted=total,
        missed_weighted=missed,
        percentage=pct,
        status=status,
        safe_to_miss=safe_to_miss,
        must_attend_next=must_attend_next,
        recent_logs=[AttendanceLogOut.model_validate(l) for l in recent_logs],
    )


def get_bad_habit_weekly_analytics(db: Session, end_date: date) -> dict:
    start_date = end_date - timedelta(days=6)
    logs = (
        db.query(BadHabitLog)
        .filter(BadHabitLog.log_date >= start_date, BadHabitLog.log_date <= end_date)
        .all()
    )
    total_minutes = sum(l.minutes_wasted for l in logs)
    total_points = sum(l.penalty_points for l in logs)

    freq_counter = Counter()
    points_by_habit = defaultdict(int)
    minutes_by_habit = defaultdict(int)

    for l in logs:
        freq_counter[l.habit_name_snapshot] += 1
        points_by_habit[l.habit_name_snapshot] += l.penalty_points
        minutes_by_habit[l.habit_name_snapshot] += l.minutes_wasted

    top_habit = None
    if freq_counter:
        top_name, top_count = freq_counter.most_common(1)[0]
        top_habit = {
            "name": top_name,
            "count": top_count,
            "points_lost": points_by_habit[top_name],
            "minutes_wasted": minutes_by_habit[top_name],
        }

    biggest_leak = None
    if minutes_by_habit:
        leak_name, leak_minutes = max(minutes_by_habit.items(), key=lambda item: item[1])
        if leak_minutes > 0:
            biggest_leak = {
                "name": leak_name,
                "minutes_wasted": leak_minutes,
                "hours_wasted": round(leak_minutes / 60.0, 2),
                "count": freq_counter[leak_name],
            }

    breakdown = [
        {
            "name": name,
            "count": count,
            "points_lost": points_by_habit[name],
            "minutes_wasted": minutes_by_habit[name],
        }
        for name, count in freq_counter.most_common()
    ]

    return {
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "total_incidents": len(logs),
        "total_points_lost": total_points,
        "total_minutes_wasted": total_minutes,
        "total_hours_wasted": round(total_minutes / 60.0, 2),
        "most_frequent_bad_habit": top_habit,
        "biggest_time_leak": biggest_leak,
        "breakdown": breakdown,
    }


# ---------------------------------------------------------------------------
# Health & Dashboard
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "database": DATABASE_BACKEND,
        "server_date": date.today().isoformat(),
    }


@app.get("/api/dashboard/today")
def get_today_dashboard(
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
):
    ref_date = target_date or date.today()
    settings = get_or_create_settings(db)
    score_info = calculate_daily_score(db, ref_date, settings)
    weekly_bad = get_bad_habit_weekly_analytics(db, ref_date)

    latest_weight = (
        db.query(WeightLog)
        .order_by(desc(WeightLog.log_date))
        .first()
    )
    sleep_today = (
        db.query(SleepLog)
        .filter(SleepLog.log_date == ref_date)
        .first()
    )
    pending_carryover = (
        db.query(Task)
        .filter(Task.task_date < ref_date, Task.completed.is_(False))
        .count()
    )
    all_workouts = db.query(WorkoutLog).all()
    workout_map = {w.log_date: w.split_tag for w in all_workouts}

    return {
        "date": ref_date.isoformat(),
        "banner_reminders": serialize_settings(settings).banner_reminders,
        "score": score_info,
        "latest_weight_kg": latest_weight.weight_kg if latest_weight else None,
        "target_weight_kg": settings.target_weight_kg,
        "workout_streak": compute_workout_streak(workout_map, ref_date),
        "sleep_today_hours": sleep_today.hours_slept if sleep_today else None,
        "pending_carryover_count": pending_carryover,
        "weekly_hours_wasted": weekly_bad["total_hours_wasted"],
    }


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
@app.get("/api/settings", response_model=SettingsOut)
def read_settings(db: Session = Depends(get_db)):
    return serialize_settings(get_or_create_settings(db))


@app.put("/api/settings", response_model=SettingsOut)
def update_settings(payload: SettingsUpdate, db: Session = Depends(get_db)):
    settings = get_or_create_settings(db)
    data = payload.model_dump(exclude_unset=True)

    if "banner_reminders" in data and data["banner_reminders"] is not None:
        cleaned = [s.strip() for s in data["banner_reminders"] if s and s.strip()]
        settings.banner_reminders = json.dumps(cleaned)
        del data["banner_reminders"]

    for field, value in data.items():
        setattr(settings, field, value)

    db.commit()
    db.refresh(settings)
    return serialize_settings(settings)


# ---------------------------------------------------------------------------
# Weight & Body Tracker
# ---------------------------------------------------------------------------
@app.get("/api/weights", response_model=WeightSummaryOut)
def list_weights(
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
):
    settings = get_or_create_settings(db)
    rows = db.query(WeightLog).order_by(asc(WeightLog.log_date)).all()

    out_logs: List[WeightOut] = []
    for row in rows:
        window_start = row.log_date - timedelta(days=6)
        window_values = [
            r.weight_kg for r in rows if window_start <= r.log_date <= row.log_date
        ]
        avg_7d = round(sum(window_values) / len(window_values), 2) if window_values else None
        out_logs.append(
            WeightOut(
                id=row.id,
                log_date=row.log_date,
                weight_kg=row.weight_kg,
                note=row.note,
                moving_avg_7d=avg_7d,
            )
        )

    current_weight = rows[-1].weight_kg if rows else None
    bmi = None
    bmi_cat = None
    distance_to_goal = None
    weekly_delta = None

    if current_weight is not None:
        height_m = settings.height_cm / 100.0
        bmi = round(current_weight / (height_m * height_m), 1)
        bmi_cat = bmi_category(bmi)
        distance_to_goal = round(current_weight - settings.target_weight_kg, 2)

        latest_date = rows[-1].log_date
        cutoff = latest_date - timedelta(days=7)
        prior_rows = [r for r in rows if r.log_date <= cutoff]
        if prior_rows:
            ref_weight = prior_rows[-1].weight_kg
            weekly_delta = round(current_weight - ref_weight, 2)
        elif len(rows) >= 2:
            weekly_delta = round(current_weight - rows[0].weight_kg, 2)

    return WeightSummaryOut(
        logs=out_logs,
        current_weight=current_weight,
        starting_weight=settings.starting_weight_kg,
        target_weight=settings.target_weight_kg,
        height_cm=settings.height_cm,
        bmi=bmi,
        bmi_category=bmi_cat,
        distance_to_goal=distance_to_goal,
        weekly_delta=weekly_delta,
    )


@app.post("/api/weights", response_model=WeightOut)
def upsert_weight(payload: WeightCreate, db: Session = Depends(get_db)):
    existing = db.query(WeightLog).filter(WeightLog.log_date == payload.log_date).first()
    if existing:
        existing.weight_kg = round(payload.weight_kg, 2)
        existing.note = payload.note.strip() if payload.note else None
        db.commit()
        db.refresh(existing)
        return WeightOut.model_validate(existing)

    row = WeightLog(
        log_date=payload.log_date,
        weight_kg=round(payload.weight_kg, 2),
        note=payload.note.strip() if payload.note else None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return WeightOut.model_validate(row)


@app.delete("/api/weights/{weight_id}")
def delete_weight(weight_id: int, db: Session = Depends(get_db)):
    row = db.query(WeightLog).filter(WeightLog.id == weight_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Weight log not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": weight_id}


# ---------------------------------------------------------------------------
# Gym & Workout Consistency Tracker
# ---------------------------------------------------------------------------
@app.get("/api/workouts", response_model=WorkoutSummaryOut)
def list_workouts(
    days: int = Query(default=180, ge=7, le=365),
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
):
    ref_date = target_date or date.today()
    start_date = ref_date - timedelta(days=days - 1)

    all_logs = db.query(WorkoutLog).order_by(desc(WorkoutLog.log_date)).all()
    window_logs = [w for w in all_logs if start_date <= w.log_date <= ref_date]
    workout_map = {w.log_date: w.split_tag for w in all_logs}

    workouts_this_month = sum(
        1
        for w in all_logs
        if w.log_date.year == ref_date.year
        and w.log_date.month == ref_date.month
        and w.split_tag not in NON_WORKOUT_SPLITS
    )
    missed_total = sum(1 for w in all_logs if w.split_tag == "Missed")
    rest_total = sum(1 for w in all_logs if w.split_tag == "Rest Day")
    total_workouts_window = sum(
        1 for w in window_logs if w.split_tag not in NON_WORKOUT_SPLITS
    )

    return WorkoutSummaryOut(
        logs=[WorkoutOut.model_validate(w) for w in window_logs],
        current_streak=compute_workout_streak(workout_map, ref_date),
        workouts_this_month=workouts_this_month,
        missed_days_total=missed_total,
        rest_days_total=rest_total,
        total_workouts_window=total_workouts_window,
    )


@app.post("/api/workouts", response_model=WorkoutOut)
def upsert_workout(payload: WorkoutCreate, db: Session = Depends(get_db)):
    existing = db.query(WorkoutLog).filter(WorkoutLog.log_date == payload.log_date).first()
    if existing:
        existing.split_tag = payload.split_tag
        existing.note = payload.note.strip() if payload.note else None
        db.commit()
        db.refresh(existing)
        return WorkoutOut.model_validate(existing)

    row = WorkoutLog(
        log_date=payload.log_date,
        split_tag=payload.split_tag,
        note=payload.note.strip() if payload.note else None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return WorkoutOut.model_validate(row)


@app.delete("/api/workouts/{workout_id}")
def delete_workout(workout_id: int, db: Session = Depends(get_db)):
    row = db.query(WorkoutLog).filter(WorkoutLog.id == workout_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Workout log not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": workout_id}


# ---------------------------------------------------------------------------
# Next-Day Planner & Daily Checklist
# ---------------------------------------------------------------------------
@app.get("/api/tasks", response_model=List[TaskOut])
def list_tasks(
    task_date: date = Query(...),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Task)
        .filter(Task.task_date == task_date)
        .order_by(desc(Task.is_top3), desc(Task.carried_over), asc(Task.id))
        .all()
    )
    return [TaskOut.model_validate(r) for r in rows]


@app.get("/api/tasks/unfinished-before")
def list_unfinished_before(
    target_date: date = Query(..., alias="before_date"),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Task)
        .filter(Task.task_date < target_date, Task.completed.is_(False))
        .order_by(asc(Task.task_date), desc(Task.is_top3), asc(Task.id))
        .all()
    )
    return {
        "count": len(rows),
        "tasks": [TaskOut.model_validate(r) for r in rows],
    }


@app.post("/api/tasks", response_model=TaskOut)
def create_task(payload: TaskCreate, db: Session = Depends(get_db)):
    row = Task(
        task_date=payload.task_date,
        title=payload.title,
        is_top3=payload.is_top3,
        completed=False,
        carried_over=False,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return TaskOut.model_validate(row)


@app.put("/api/tasks/{task_id}", response_model=TaskOut)
def update_task(task_id: int, payload: TaskUpdate, db: Session = Depends(get_db)):
    row = db.query(Task).filter(Task.id == task_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(row, field, value)
    db.commit()
    db.refresh(row)
    return TaskOut.model_validate(row)


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int, db: Session = Depends(get_db)):
    row = db.query(Task).filter(Task.id == task_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": task_id}


@app.post("/api/tasks/carry-over")
def carry_over_tasks(payload: CarryOverRequest, db: Session = Depends(get_db)):
    query = db.query(Task).filter(Task.completed.is_(False))
    if payload.from_date:
        query = query.filter(Task.task_date == payload.from_date)
    else:
        query = query.filter(Task.task_date < payload.to_date)

    unfinished = query.all()
    for task in unfinished:
        if task.original_date is None:
            task.original_date = task.task_date
        task.task_date = payload.to_date
        task.carried_over = True

    db.commit()
    return {
        "carried_over_count": len(unfinished),
        "tasks": [TaskOut.model_validate(t) for t in unfinished],
    }


# ---------------------------------------------------------------------------
# Long-Term Day-by-Day Habits
# ---------------------------------------------------------------------------
@app.get("/api/habits", response_model=List[HabitOut])
def list_habits(
    days: int = Query(default=30, ge=7, le=90),
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
):
    ref_date = target_date or date.today()
    habits = (
        db.query(Habit)
        .filter(Habit.active.is_(True))
        .order_by(asc(Habit.sort_order), asc(Habit.id))
        .all()
    )
    all_logs = db.query(HabitLog).filter(HabitLog.completed.is_(True)).all()
    dates_by_habit: Dict[int, set] = defaultdict(set)
    for log in all_logs:
        dates_by_habit[log.habit_id].add(log.log_date)

    result: List[HabitOut] = []
    for habit in habits:
        dset = dates_by_habit.get(habit.id, set())
        stats = compute_habit_stats(dset, ref_date, days)
        result.append(
            HabitOut(
                id=habit.id,
                name=habit.name,
                category=habit.category,
                active=habit.active,
                sort_order=habit.sort_order,
                completed_dates=sorted(dset),
                current_streak=stats["current_streak"],
                longest_streak=stats["longest_streak"],
                completion_pct=stats["completion_pct"],
            )
        )
    return result


@app.post("/api/habits", response_model=HabitOut)
def create_habit(payload: HabitCreate, db: Session = Depends(get_db)):
    exists = db.query(Habit).filter(Habit.name == payload.name).first()
    if exists:
        raise HTTPException(status_code=409, detail="Habit with this name already exists.")
    max_order = db.query(Habit).count()
    habit = Habit(
        name=payload.name,
        category=payload.category.strip() or "General",
        sort_order=max_order + 1,
        active=True,
    )
    db.add(habit)
    db.commit()
    db.refresh(habit)
    return HabitOut(
        id=habit.id,
        name=habit.name,
        category=habit.category,
        active=habit.active,
        sort_order=habit.sort_order,
        completed_dates=[],
        current_streak=0,
        longest_streak=0,
        completion_pct=0.0,
    )


@app.put("/api/habits/{habit_id}", response_model=HabitOut)
def update_habit(habit_id: int, payload: HabitUpdate, db: Session = Depends(get_db)):
    habit = db.query(Habit).filter(Habit.id == habit_id).first()
    if not habit:
        raise HTTPException(status_code=404, detail="Habit not found.")
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        conflict = (
            db.query(Habit)
            .filter(Habit.name == data["name"].strip(), Habit.id != habit_id)
            .first()
        )
        if conflict:
            raise HTTPException(status_code=409, detail="Another habit already uses that name.")
        habit.name = data["name"].strip()
    if "category" in data and data["category"] is not None:
        habit.category = data["category"].strip() or "General"
    if "active" in data and data["active"] is not None:
        habit.active = data["active"]
    if "sort_order" in data and data["sort_order"] is not None:
        habit.sort_order = data["sort_order"]
    db.commit()
    db.refresh(habit)

    dset = {
        log.log_date
        for log in db.query(HabitLog)
        .filter(HabitLog.habit_id == habit.id, HabitLog.completed.is_(True))
        .all()
    }
    stats = compute_habit_stats(dset, date.today(), 30)
    return HabitOut(
        id=habit.id,
        name=habit.name,
        category=habit.category,
        active=habit.active,
        sort_order=habit.sort_order,
        completed_dates=sorted(dset),
        current_streak=stats["current_streak"],
        longest_streak=stats["longest_streak"],
        completion_pct=stats["completion_pct"],
    )


@app.delete("/api/habits/{habit_id}")
def delete_habit(habit_id: int, db: Session = Depends(get_db)):
    habit = db.query(Habit).filter(Habit.id == habit_id).first()
    if not habit:
        raise HTTPException(status_code=404, detail="Habit not found.")
    db.delete(habit)
    db.commit()
    return {"deleted": True, "id": habit_id}


@app.post("/api/habits/{habit_id}/toggle")
def toggle_habit(habit_id: int, payload: HabitToggleRequest, db: Session = Depends(get_db)):
    habit = db.query(Habit).filter(Habit.id == habit_id).first()
    if not habit:
        raise HTTPException(status_code=404, detail="Habit not found.")

    existing = (
        db.query(HabitLog)
        .filter(HabitLog.habit_id == habit_id, HabitLog.log_date == payload.log_date)
        .first()
    )
    if payload.completed is None:
        new_state = not (existing.completed if existing else False)
    else:
        new_state = payload.completed

    if existing:
        existing.completed = new_state
    else:
        db.add(HabitLog(habit_id=habit_id, log_date=payload.log_date, completed=new_state))
    db.commit()
    return {"habit_id": habit_id, "log_date": payload.log_date.isoformat(), "completed": new_state}


# ---------------------------------------------------------------------------
# Bad Habits & Time-Leak Penalty System
# ---------------------------------------------------------------------------
@app.get("/api/bad-habits", response_model=List[BadHabitOut])
def list_bad_habits(db: Session = Depends(get_db)):
    rows = (
        db.query(BadHabit)
        .filter(BadHabit.active.is_(True))
        .order_by(asc(BadHabit.id))
        .all()
    )
    return [BadHabitOut.model_validate(r) for r in rows]


@app.post("/api/bad-habits", response_model=BadHabitOut)
def create_bad_habit(payload: BadHabitCreate, db: Session = Depends(get_db)):
    existing = db.query(BadHabit).filter(BadHabit.name == payload.name).first()
    if existing:
        if not existing.active:
            existing.active = True
            existing.penalty_points = payload.penalty_points
            db.commit()
            db.refresh(existing)
            return BadHabitOut.model_validate(existing)
        raise HTTPException(status_code=409, detail="Bad habit with this name already exists.")

    row = BadHabit(
        name=payload.name,
        penalty_points=payload.penalty_points,
        is_default=False,
        active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return BadHabitOut.model_validate(row)


@app.put("/api/bad-habits/{bad_habit_id}", response_model=BadHabitOut)
def update_bad_habit(bad_habit_id: int, payload: BadHabitUpdate, db: Session = Depends(get_db)):
    row = db.query(BadHabit).filter(BadHabit.id == bad_habit_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Bad habit not found.")
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        conflict = (
            db.query(BadHabit)
            .filter(BadHabit.name == data["name"].strip(), BadHabit.id != bad_habit_id)
            .first()
        )
        if conflict:
            raise HTTPException(status_code=409, detail="Another bad habit already uses that name.")
        row.name = data["name"].strip()
    if "penalty_points" in data and data["penalty_points"] is not None:
        row.penalty_points = data["penalty_points"]
    if "active" in data and data["active"] is not None:
        row.active = data["active"]
    db.commit()
    db.refresh(row)
    return BadHabitOut.model_validate(row)


@app.delete("/api/bad-habits/{bad_habit_id}")
def delete_bad_habit(bad_habit_id: int, db: Session = Depends(get_db)):
    row = db.query(BadHabit).filter(BadHabit.id == bad_habit_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Bad habit not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": bad_habit_id}


@app.get("/api/bad-habit-logs")
def list_bad_habit_logs(
    days: int = Query(default=30, ge=1, le=365),
    target_date: Optional[date] = Query(default=None, alias="date"),
    end_date: Optional[date] = Query(default=None),
    db: Session = Depends(get_db),
):
    ref_date = end_date or date.today()
    query = db.query(BadHabitLog)
    if target_date is not None:
        query = query.filter(BadHabitLog.log_date == target_date)
    else:
        start_date = ref_date - timedelta(days=days - 1)
        query = query.filter(BadHabitLog.log_date >= start_date, BadHabitLog.log_date <= ref_date)

    logs = query.order_by(desc(BadHabitLog.log_date), desc(BadHabitLog.id)).all()
    analytics = get_bad_habit_weekly_analytics(db, target_date or ref_date)

    return {
        "logs": [BadHabitLogOut.model_validate(l) for l in logs],
        "weekly_analytics": analytics,
    }


@app.post("/api/bad-habit-logs", response_model=BadHabitLogOut)
def create_bad_habit_log(payload: BadHabitLogCreate, db: Session = Depends(get_db)):
    bad_habit = db.query(BadHabit).filter(BadHabit.id == payload.bad_habit_id).first()
    if not bad_habit:
        raise HTTPException(status_code=404, detail="Bad habit definition not found.")

    log = BadHabitLog(
        bad_habit_id=bad_habit.id,
        habit_name_snapshot=bad_habit.name,
        penalty_points=bad_habit.penalty_points,
        log_date=payload.log_date,
        minutes_wasted=payload.minutes_wasted,
        trigger_note=payload.trigger_note.strip() if payload.trigger_note else None,
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return BadHabitLogOut.model_validate(log)


@app.delete("/api/bad-habit-logs/{log_id}")
def delete_bad_habit_log(log_id: int, db: Session = Depends(get_db)):
    log = db.query(BadHabitLog).filter(BadHabitLog.id == log_id).first()
    if not log:
        raise HTTPException(status_code=404, detail="Bad habit log not found.")
    db.delete(log)
    db.commit()
    return {"deleted": True, "id": log_id}


# ---------------------------------------------------------------------------
# Smart Weighted Attendance Calculator
# ---------------------------------------------------------------------------
@app.get("/api/subjects", response_model=List[SubjectStatsOut])
def list_subjects(db: Session = Depends(get_db)):
    subjects = db.query(Subject).order_by(asc(Subject.name)).all()
    all_logs = db.query(AttendanceLog).all()
    logs_by_subject: Dict[int, List[AttendanceLog]] = defaultdict(list)
    for log in all_logs:
        logs_by_subject[log.subject_id].append(log)

    return [compute_subject_stats(s, logs_by_subject.get(s.id, [])) for s in subjects]


@app.post("/api/subjects", response_model=SubjectStatsOut)
def create_subject(payload: SubjectCreate, db: Session = Depends(get_db)):
    exists = db.query(Subject).filter(Subject.name == payload.name).first()
    if exists:
        raise HTTPException(status_code=409, detail="Subject with this name already exists.")
    subject = Subject(
        name=payload.name,
        code=payload.code.strip() if payload.code else None,
        target_pct=round(payload.target_pct, 2),
    )
    db.add(subject)
    db.commit()
    db.refresh(subject)
    return compute_subject_stats(subject, [])


@app.put("/api/subjects/{subject_id}", response_model=SubjectStatsOut)
def update_subject(subject_id: int, payload: SubjectUpdate, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        conflict = (
            db.query(Subject)
            .filter(Subject.name == data["name"].strip(), Subject.id != subject_id)
            .first()
        )
        if conflict:
            raise HTTPException(status_code=409, detail="Another subject already uses that name.")
        subject.name = data["name"].strip()
    if "code" in data:
        subject.code = data["code"].strip() if data["code"] else None
    if "target_pct" in data and data["target_pct"] is not None:
        subject.target_pct = round(data["target_pct"], 2)
    db.commit()
    db.refresh(subject)
    logs = db.query(AttendanceLog).filter(AttendanceLog.subject_id == subject.id).all()
    return compute_subject_stats(subject, logs)


@app.delete("/api/subjects/{subject_id}")
def delete_subject(subject_id: int, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    # Also remove any penalty logs created by this subject's attendance logs
    log_ids = [
        l.id
        for l in db.query(AttendanceLog).filter(AttendanceLog.subject_id == subject_id).all()
    ]
    if log_ids:
        db.query(BadHabitLog).filter(
            BadHabitLog.source_attendance_log_id.in_(log_ids)
        ).delete(synchronize_session=False)
    db.delete(subject)
    db.commit()
    return {"deleted": True, "id": subject_id}


@app.get("/api/subjects/{subject_id}/logs", response_model=List[AttendanceLogOut])
def list_subject_logs(
    subject_id: int,
    limit: int = Query(default=30, ge=1, le=200),
    db: Session = Depends(get_db),
):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    logs = (
        db.query(AttendanceLog)
        .filter(AttendanceLog.subject_id == subject_id)
        .order_by(desc(AttendanceLog.log_date), desc(AttendanceLog.id))
        .limit(limit)
        .all()
    )
    return [AttendanceLogOut.model_validate(l) for l in logs]


@app.post("/api/attendance-logs", response_model=AttendanceLogOut)
def create_attendance_log(payload: AttendanceLogCreate, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == payload.subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")

    should_apply_penalty = payload.status == "Absent" and payload.apply_penalty
    att_log = AttendanceLog(
        subject_id=subject.id,
        log_date=payload.log_date,
        status=payload.status,
        weight=payload.weight,
        note=payload.note.strip() if payload.note else None,
        applied_penalty=should_apply_penalty,
    )
    db.add(att_log)
    db.flush()  # Populate att_log.id before linking optional penalty

    if should_apply_penalty:
        absence_habit = (
            db.query(BadHabit)
            .filter(BadHabit.name == ABSENCE_PENALTY_NAME)
            .first()
        )
        penalty_pts = absence_habit.penalty_points if absence_habit else 10
        penalty_label = absence_habit.name if absence_habit else ABSENCE_PENALTY_NAME
        db.add(
            BadHabitLog(
                bad_habit_id=absence_habit.id if absence_habit else None,
                habit_name_snapshot=penalty_label,
                penalty_points=penalty_pts,
                log_date=payload.log_date,
                minutes_wasted=0,
                trigger_note=f"Missed {subject.name} (x{payload.weight})",
                source_attendance_log_id=att_log.id,
            )
        )

    db.commit()
    db.refresh(att_log)
    return AttendanceLogOut.model_validate(att_log)


@app.delete("/api/attendance-logs/{log_id}")
def delete_attendance_log(log_id: int, db: Session = Depends(get_db)):
    att_log = db.query(AttendanceLog).filter(AttendanceLog.id == log_id).first()
    if not att_log:
        raise HTTPException(status_code=404, detail="Attendance log not found.")
    # Clean up linked bad-habit penalty if one was logged
    db.query(BadHabitLog).filter(
        BadHabitLog.source_attendance_log_id == log_id
    ).delete(synchronize_session=False)
    db.delete(att_log)
    db.commit()
    return {"deleted": True, "id": log_id}


# ---------------------------------------------------------------------------
# Sleep & Reflections
# ---------------------------------------------------------------------------
@app.get("/api/sleep", response_model=List[SleepOut])
def list_sleep(
    days: int = Query(default=30, ge=1, le=365),
    end_date: Optional[date] = Query(default=None),
    db: Session = Depends(get_db),
):
    ref_date = end_date or date.today()
    start_date = ref_date - timedelta(days=days - 1)
    rows = (
        db.query(SleepLog)
        .filter(SleepLog.log_date >= start_date, SleepLog.log_date <= ref_date)
        .order_by(desc(SleepLog.log_date))
        .all()
    )
    return [SleepOut.model_validate(r) for r in rows]


@app.post("/api/sleep", response_model=SleepOut)
def upsert_sleep(payload: SleepCreate, db: Session = Depends(get_db)):
    hours = calculate_sleep_hours(payload.bedtime, payload.wake_time)
    existing = db.query(SleepLog).filter(SleepLog.log_date == payload.log_date).first()
    if existing:
        existing.bedtime = payload.bedtime
        existing.wake_time = payload.wake_time
        existing.hours_slept = hours
        existing.energy_rating = payload.energy_rating
        db.commit()
        db.refresh(existing)
        return SleepOut.model_validate(existing)

    row = SleepLog(
        log_date=payload.log_date,
        bedtime=payload.bedtime,
        wake_time=payload.wake_time,
        hours_slept=hours,
        energy_rating=payload.energy_rating,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return SleepOut.model_validate(row)


@app.delete("/api/sleep/{sleep_id}")
def delete_sleep(sleep_id: int, db: Session = Depends(get_db)):
    row = db.query(SleepLog).filter(SleepLog.id == sleep_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Sleep log not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": sleep_id}


@app.get("/api/reflections", response_model=List[ReflectionOut])
def list_reflections(
    days: int = Query(default=30, ge=1, le=365),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(DailyReflection)
        .order_by(desc(DailyReflection.log_date))
        .limit(days)
        .all()
    )
    return [ReflectionOut.model_validate(r) for r in rows]


@app.post("/api/reflections", response_model=ReflectionOut)
def upsert_reflection(payload: ReflectionCreate, db: Session = Depends(get_db)):
    existing = (
        db.query(DailyReflection)
        .filter(DailyReflection.log_date == payload.log_date)
        .first()
    )
    if existing:
        existing.reflection_text = payload.reflection_text.strip()
        db.commit()
        db.refresh(existing)
        return ReflectionOut.model_validate(existing)

    row = DailyReflection(
        log_date=payload.log_date,
        reflection_text=payload.reflection_text.strip(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return ReflectionOut.model_validate(row)


# ---------------------------------------------------------------------------
# Evening Shutdown Mode (Batch Save)
# ---------------------------------------------------------------------------
@app.get("/api/shutdown")
def get_shutdown_snapshot(
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
):
    ref_date = target_date or date.today()
    tomorrow = ref_date + timedelta(days=1)

    weight = db.query(WeightLog).filter(WeightLog.log_date == ref_date).first()
    workout = db.query(WorkoutLog).filter(WorkoutLog.log_date == ref_date).first()
    sleep = db.query(SleepLog).filter(SleepLog.log_date == ref_date).first()
    reflection = (
        db.query(DailyReflection)
        .filter(DailyReflection.log_date == ref_date)
        .first()
    )
    bad_logs = (
        db.query(BadHabitLog)
        .filter(BadHabitLog.log_date == ref_date)
        .order_by(desc(BadHabitLog.id))
        .all()
    )
    tomorrow_top3 = (
        db.query(Task)
        .filter(Task.task_date == tomorrow, Task.is_top3.is_(True))
        .order_by(asc(Task.id))
        .all()
    )

    return {
        "date": ref_date.isoformat(),
        "tomorrow_date": tomorrow.isoformat(),
        "weight": WeightOut.model_validate(weight) if weight else None,
        "workout": WorkoutOut.model_validate(workout) if workout else None,
        "sleep": SleepOut.model_validate(sleep) if sleep else None,
        "reflection": reflection.reflection_text if reflection else "",
        "bad_habit_logs": [BadHabitLogOut.model_validate(b) for b in bad_logs],
        "tomorrow_top3": [TaskOut.model_validate(t) for t in tomorrow_top3],
    }


@app.post("/api/shutdown")
def save_evening_shutdown(payload: ShutdownSaveRequest, db: Session = Depends(get_db)):
    ref_date = payload.log_date
    tomorrow = ref_date + timedelta(days=1)
    saved_sections = []

    if payload.weight_kg is not None:
        w = db.query(WeightLog).filter(WeightLog.log_date == ref_date).first()
        if w:
            w.weight_kg = round(payload.weight_kg, 2)
            if payload.weight_note is not None:
                w.note = payload.weight_note.strip() or None
        else:
            db.add(
                WeightLog(
                    log_date=ref_date,
                    weight_kg=round(payload.weight_kg, 2),
                    note=payload.weight_note.strip() if payload.weight_note else None,
                )
            )
        saved_sections.append("weight")

    if payload.workout_split is not None:
        wk = db.query(WorkoutLog).filter(WorkoutLog.log_date == ref_date).first()
        if wk:
            wk.split_tag = payload.workout_split
            if payload.workout_note is not None:
                wk.note = payload.workout_note.strip() or None
        else:
            db.add(
                WorkoutLog(
                    log_date=ref_date,
                    split_tag=payload.workout_split,
                    note=payload.workout_note.strip() if payload.workout_note else None,
                )
            )
        saved_sections.append("workout")

    if payload.sleep is not None:
        hours = calculate_sleep_hours(payload.sleep.bedtime, payload.sleep.wake_time)
        sl = db.query(SleepLog).filter(SleepLog.log_date == ref_date).first()
        if sl:
            sl.bedtime = payload.sleep.bedtime
            sl.wake_time = payload.sleep.wake_time
            sl.hours_slept = hours
            sl.energy_rating = payload.sleep.energy_rating
        else:
            db.add(
                SleepLog(
                    log_date=ref_date,
                    bedtime=payload.sleep.bedtime,
                    wake_time=payload.sleep.wake_time,
                    hours_slept=hours,
                    energy_rating=payload.sleep.energy_rating,
                )
            )
        saved_sections.append("sleep")

    for bh_item in payload.bad_habits:
        bh = db.query(BadHabit).filter(BadHabit.id == bh_item.bad_habit_id).first()
        if bh:
            db.add(
                BadHabitLog(
                    bad_habit_id=bh.id,
                    habit_name_snapshot=bh.name,
                    penalty_points=bh.penalty_points,
                    log_date=ref_date,
                    minutes_wasted=bh_item.minutes_wasted,
                    trigger_note=bh_item.trigger_note.strip() if bh_item.trigger_note else None,
                )
            )
    if payload.bad_habits:
        saved_sections.append("bad_habits")

    if payload.reflection_text is not None:
        text = payload.reflection_text.strip()
        ref = (
            db.query(DailyReflection)
            .filter(DailyReflection.log_date == ref_date)
            .first()
        )
        if ref:
            ref.reflection_text = text
        elif text:
            db.add(DailyReflection(log_date=ref_date, reflection_text=text))
        if text:
            saved_sections.append("reflection")

    cleaned_top3 = [t.strip() for t in payload.tomorrow_top3 if t and t.strip()]
    if cleaned_top3:
        existing_titles = {
            t.title.lower()
            for t in db.query(Task)
            .filter(Task.task_date == tomorrow, Task.is_top3.is_(True))
            .all()
        }
        added_count = 0
        for title in cleaned_top3:
            if title.lower() not in existing_titles:
                db.add(
                    Task(
                        task_date=tomorrow,
                        title=title,
                        is_top3=True,
                        completed=False,
                        carried_over=False,
                    )
                )
                existing_titles.add(title.lower())
                added_count += 1
        if added_count > 0:
            saved_sections.append("tomorrow_top3")

    db.commit()
    settings = get_or_create_settings(db)
    return {
        "saved": True,
        "saved_sections": saved_sections,
        "score": calculate_daily_score(db, ref_date, settings),
    }


# ---------------------------------------------------------------------------
# Weekly Report Card (Sunday Review)
# ---------------------------------------------------------------------------
@app.get("/api/weekly-report")
def get_weekly_report(
    end_date: Optional[date] = Query(default=None),
    db: Session = Depends(get_db),
):
    ref_date = end_date or date.today()
    start_date = ref_date - timedelta(days=6)
    prev_start = start_date - timedelta(days=7)
    prev_end = start_date - timedelta(days=1)

    settings = get_or_create_settings(db)

    daily_scores = []
    for i in range(7):
        d = start_date + timedelta(days=i)
        s = calculate_daily_score(db, d, settings)
        daily_scores.append(
            {
                "date": d.isoformat(),
                "score": s["score"],
                "penalty": s["total_penalty"],
                "bonus": s["total_bonus"],
                "minutes_wasted": s["minutes_wasted"],
            }
        )
    avg_score = round(sum(x["score"] for x in daily_scores) / 7.0, 1)

    # Workouts
    all_workouts = db.query(WorkoutLog).all()
    workout_map = {w.log_date: w.split_tag for w in all_workouts}
    gym_days_week = sum(
        1
        for w in all_workouts
        if start_date <= w.log_date <= ref_date and w.split_tag not in NON_WORKOUT_SPLITS
    )
    missed_days_week = sum(
        1
        for w in all_workouts
        if start_date <= w.log_date <= ref_date and w.split_tag == "Missed"
    )
    current_streak = compute_workout_streak(workout_map, ref_date)

    # Weight change vs previous week
    curr_weights = (
        db.query(WeightLog)
        .filter(WeightLog.log_date >= start_date, WeightLog.log_date <= ref_date)
        .order_by(asc(WeightLog.log_date))
        .all()
    )
    prev_weights = (
        db.query(WeightLog)
        .filter(WeightLog.log_date >= prev_start, WeightLog.log_date <= prev_end)
        .order_by(asc(WeightLog.log_date))
        .all()
    )
    weight_change_kg = None
    weight_basis = "insufficient_data"
    if curr_weights:
        if prev_weights:
            weight_change_kg = round(curr_weights[-1].weight_kg - prev_weights[-1].weight_kg, 2)
            weight_basis = "vs_previous_week"
        elif len(curr_weights) >= 2:
            weight_change_kg = round(curr_weights[-1].weight_kg - curr_weights[0].weight_kg, 2)
            weight_basis = "within_current_week"

    # Bad habits & time leaks
    bad_analytics = get_bad_habit_weekly_analytics(db, ref_date)

    # Sleep
    sleep_rows = (
        db.query(SleepLog)
        .filter(SleepLog.log_date >= start_date, SleepLog.log_date <= ref_date)
        .all()
    )
    avg_sleep_hours = (
        round(sum(s.hours_slept for s in sleep_rows) / len(sleep_rows), 2)
        if sleep_rows
        else None
    )
    avg_energy = (
        round(sum(s.energy_rating for s in sleep_rows) / len(sleep_rows), 1)
        if sleep_rows
        else None
    )

    # Lowest attendance subject
    subjects = db.query(Subject).all()
    all_att_logs = db.query(AttendanceLog).all()
    logs_by_sub: Dict[int, List[AttendanceLog]] = defaultdict(list)
    for l in all_att_logs:
        logs_by_sub[l.subject_id].append(l)

    lowest_subject = None
    stats_with_classes = [
        compute_subject_stats(s, logs_by_sub.get(s.id, []))
        for s in subjects
        if logs_by_sub.get(s.id)
    ]
    if stats_with_classes:
        worst = min(stats_with_classes, key=lambda x: x.percentage)
        lowest_subject = {
            "id": worst.id,
            "name": worst.name,
            "percentage": worst.percentage,
            "target_pct": worst.target_pct,
            "below_target": worst.percentage + 1e-9 < worst.target_pct,
            "near_target": worst.percentage >= worst.target_pct and worst.percentage < worst.target_pct + 5.0,
            "must_attend_next": worst.must_attend_next,
            "safe_to_miss": worst.safe_to_miss,
        }

    # Top 3 completion rate
    top3_tasks = (
        db.query(Task)
        .filter(
            Task.task_date >= start_date,
            Task.task_date <= ref_date,
            Task.is_top3.is_(True),
        )
        .all()
    )
    top3_total = len(top3_tasks)
    top3_done = sum(1 for t in top3_tasks if t.completed)

    return {
        "start_date": start_date.isoformat(),
        "end_date": ref_date.isoformat(),
        "average_daily_score": avg_score,
        "daily_scores": daily_scores,
        "total_gym_days": gym_days_week,
        "missed_gym_days": missed_days_week,
        "current_streak": current_streak,
        "weight_change_kg": weight_change_kg,
        "weight_basis": weight_basis,
        "total_hours_wasted": bad_analytics["total_hours_wasted"],
        "total_minutes_wasted": bad_analytics["total_minutes_wasted"],
        "total_points_lost": bad_analytics["total_points_lost"],
        "average_sleep_hours": avg_sleep_hours,
        "sleep_nights_logged": len(sleep_rows),
        "average_energy": avg_energy,
        "lowest_attendance_subject": lowest_subject,
        "top_bad_habit": bad_analytics["most_frequent_bad_habit"],
        "biggest_time_leak": bad_analytics["biggest_time_leak"],
        "top3_completed": top3_done,
        "top3_total": top3_total,
    }


# ---------------------------------------------------------------------------
# Data Ownership & Backup Exports
# ---------------------------------------------------------------------------
@app.get("/api/export/json")
def export_all_json(db: Session = Depends(get_db)):
    settings = get_or_create_settings(db)
    payload = {
        "exported_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "settings": serialize_settings(settings).model_dump(mode="json"),
        "weights": [
            {
                "id": r.id,
                "log_date": r.log_date.isoformat(),
                "weight_kg": r.weight_kg,
                "note": r.note,
            }
            for r in db.query(WeightLog).order_by(asc(WeightLog.log_date)).all()
        ],
        "workouts": [
            {
                "id": r.id,
                "log_date": r.log_date.isoformat(),
                "split_tag": r.split_tag,
                "note": r.note,
            }
            for r in db.query(WorkoutLog).order_by(asc(WorkoutLog.log_date)).all()
        ],
        "tasks": [
            TaskOut.model_validate(r).model_dump(mode="json")
            for r in db.query(Task).order_by(asc(Task.task_date), asc(Task.id)).all()
        ],
        "habits": [
            {"id": h.id, "name": h.name, "category": h.category, "active": h.active}
            for h in db.query(Habit).order_by(asc(Habit.sort_order), asc(Habit.id)).all()
        ],
        "habit_logs": [
            {
                "id": hl.id,
                "habit_id": hl.habit_id,
                "log_date": hl.log_date.isoformat(),
                "completed": hl.completed,
            }
            for hl in db.query(HabitLog).order_by(asc(HabitLog.log_date)).all()
        ],
        "bad_habits": [
            BadHabitOut.model_validate(b).model_dump(mode="json")
            for b in db.query(BadHabit).order_by(asc(BadHabit.id)).all()
        ],
        "bad_habit_logs": [
            BadHabitLogOut.model_validate(l).model_dump(mode="json")
            for l in db.query(BadHabitLog).order_by(asc(BadHabitLog.log_date)).all()
        ],
        "subjects": [
            {"id": s.id, "name": s.name, "code": s.code, "target_pct": s.target_pct}
            for s in db.query(Subject).order_by(asc(Subject.name)).all()
        ],
        "attendance_logs": [
            AttendanceLogOut.model_validate(a).model_dump(mode="json")
            for a in db.query(AttendanceLog).order_by(asc(AttendanceLog.log_date)).all()
        ],
        "sleep_logs": [
            SleepOut.model_validate(s).model_dump(mode="json")
            for s in db.query(SleepLog).order_by(asc(SleepLog.log_date)).all()
        ],
        "reflections": [
            ReflectionOut.model_validate(r).model_dump(mode="json")
            for r in db.query(DailyReflection).order_by(asc(DailyReflection.log_date)).all()
        ],
    }

    filename = f"personal-tracker-backup-{date.today().isoformat()}.json"
    return JSONResponse(
        content=payload,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/export/csv")
def export_logs_csv(db: Session = Depends(get_db)):
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["date", "category", "item", "value", "unit", "status", "notes"])

    for r in db.query(WeightLog).order_by(asc(WeightLog.log_date)).all():
        writer.writerow([r.log_date.isoformat(), "Weight", "Body Weight", r.weight_kg, "kg", "Logged", r.note or ""])

    for r in db.query(WorkoutLog).order_by(asc(WorkoutLog.log_date)).all():
        writer.writerow([r.log_date.isoformat(), "Workout", r.split_tag, 1, "session", r.split_tag, r.note or ""])

    for t in db.query(Task).order_by(asc(Task.task_date), asc(Task.id)).all():
        tier = "Top 3" if t.is_top3 else "Checklist"
        status = "Done" if t.completed else ("Carried Over" if t.carried_over else "Pending")
        writer.writerow([t.task_date.isoformat(), "Task", t.title, 1 if t.completed else 0, tier, status, f"Original: {t.original_date}" if t.original_date else ""])

    habit_names = {h.id: h.name for h in db.query(Habit).all()}
    for hl in db.query(HabitLog).order_by(asc(HabitLog.log_date)).all():
        writer.writerow([hl.log_date.isoformat(), "Habit", habit_names.get(hl.habit_id, f"Habit {hl.habit_id}"), 1 if hl.completed else 0, "check", "Done" if hl.completed else "Skipped", ""])

    for bl in db.query(BadHabitLog).order_by(asc(BadHabitLog.log_date)).all():
        writer.writerow([bl.log_date.isoformat(), "Bad Habit", bl.habit_name_snapshot, -bl.penalty_points, f"{bl.minutes_wasted} min", "Penalty", bl.trigger_note or ""])

    sub_names = {s.id: s.name for s in db.query(Subject).all()}
    for al in db.query(AttendanceLog).order_by(asc(AttendanceLog.log_date)).all():
        writer.writerow([al.log_date.isoformat(), "Attendance", sub_names.get(al.subject_id, f"Subject {al.subject_id}"), al.weight, "weighted classes", al.status, al.note or ""])

    for sl in db.query(SleepLog).order_by(asc(SleepLog.log_date)).all():
        writer.writerow([sl.log_date.isoformat(), "Sleep", f"{sl.bedtime}-{sl.wake_time}", sl.hours_slept, "hours", f"Energy {sl.energy_rating}/5", ""])

    for ref in db.query(DailyReflection).order_by(asc(DailyReflection.log_date)).all():
        writer.writerow([ref.log_date.isoformat(), "Reflection", "Daily Note", "", "", "Logged", ref.reflection_text])

    buffer.seek(0)
    filename = f"personal-tracker-logs-{date.today().isoformat()}.csv"
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
