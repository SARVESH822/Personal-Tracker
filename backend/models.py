from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class UserSettings(Base):
    __tablename__ = "user_settings"

    id = Column(Integer, primary_key=True, index=True, default=1)
    height_cm = Column(Float, nullable=False, default=178.0)
    starting_weight_kg = Column(Float, nullable=False, default=75.0)
    target_weight_kg = Column(Float, nullable=False, default=70.0)
    banner_reminders = Column(Text, nullable=False, default="[]")  # JSON array of strings
    enable_bonus_points = Column(Boolean, nullable=False, default=False)
    bonus_gym_points = Column(Integer, nullable=False, default=5)
    bonus_top3_points = Column(Integer, nullable=False, default=5)
    default_attendance_target = Column(Float, nullable=False, default=75.0)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class WeightLog(Base):
    __tablename__ = "weight_logs"

    id = Column(Integer, primary_key=True, index=True)
    log_date = Column(Date, unique=True, index=True, nullable=False)
    weight_kg = Column(Float, nullable=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class WorkoutLog(Base):
    __tablename__ = "workout_logs"

    id = Column(Integer, primary_key=True, index=True)
    log_date = Column(Date, unique=True, index=True, nullable=False)
    split_tag = Column(String(40), nullable=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    task_date = Column(Date, index=True, nullable=False)
    title = Column(String(240), nullable=False)
    is_top3 = Column(Boolean, nullable=False, default=False)
    completed = Column(Boolean, nullable=False, default=False)
    carried_over = Column(Boolean, nullable=False, default=False)
    original_date = Column(Date, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)


class Habit(Base):
    __tablename__ = "habits"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), unique=True, nullable=False)
    category = Column(String(60), nullable=False, default="General")
    active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    logs = relationship(
        "HabitLog",
        back_populates="habit",
        cascade="all, delete-orphan",
    )


class HabitLog(Base):
    __tablename__ = "habit_logs"
    __table_args__ = (
        UniqueConstraint("habit_id", "log_date", name="uq_habit_log_date"),
    )

    id = Column(Integer, primary_key=True, index=True)
    habit_id = Column(
        Integer,
        ForeignKey("habits.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    log_date = Column(Date, index=True, nullable=False)
    completed = Column(Boolean, nullable=False, default=True)

    habit = relationship("Habit", back_populates="logs")


class BadHabit(Base):
    __tablename__ = "bad_habits"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(140), unique=True, nullable=False)
    penalty_points = Column(Integer, nullable=False, default=10)
    is_default = Column(Boolean, nullable=False, default=False)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    logs = relationship("BadHabitLog", back_populates="bad_habit")


class BadHabitLog(Base):
    __tablename__ = "bad_habit_logs"

    id = Column(Integer, primary_key=True, index=True)
    bad_habit_id = Column(
        Integer,
        ForeignKey("bad_habits.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    habit_name_snapshot = Column(String(140), nullable=False)
    penalty_points = Column(Integer, nullable=False)
    log_date = Column(Date, index=True, nullable=False)
    minutes_wasted = Column(Integer, nullable=False, default=0)
    trigger_note = Column(Text, nullable=True)
    source_attendance_log_id = Column(Integer, nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    bad_habit = relationship("BadHabit", back_populates="logs")


class Subject(Base):
    __tablename__ = "subjects"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), unique=True, nullable=False)
    code = Column(String(40), nullable=True)
    target_pct = Column(Float, nullable=False, default=75.0)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    attendance_logs = relationship(
        "AttendanceLog",
        back_populates="subject",
        cascade="all, delete-orphan",
    )


class AttendanceLog(Base):
    __tablename__ = "attendance_logs"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(
        Integer,
        ForeignKey("subjects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    log_date = Column(Date, index=True, nullable=False)
    status = Column(String(20), nullable=False)  # "Present" or "Absent"
    weight = Column(Integer, nullable=False, default=1)
    note = Column(Text, nullable=True)
    applied_penalty = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    subject = relationship("Subject", back_populates="attendance_logs")


class SleepLog(Base):
    __tablename__ = "sleep_logs"

    id = Column(Integer, primary_key=True, index=True)
    log_date = Column(Date, unique=True, index=True, nullable=False)
    bedtime = Column(String(10), nullable=False)   # "HH:MM"
    wake_time = Column(String(10), nullable=False) # "HH:MM"
    hours_slept = Column(Float, nullable=False)
    energy_rating = Column(Integer, nullable=False, default=3)  # 1..5
    created_at = Column(DateTime(timezone=True), default=utc_now)


class DailyReflection(Base):
    __tablename__ = "daily_reflections"

    id = Column(Integer, primary_key=True, index=True)
    log_date = Column(Date, unique=True, index=True, nullable=False)
    reflection_text = Column(Text, nullable=False, default="")
    created_at = Column(DateTime(timezone=True), default=utc_now)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)
