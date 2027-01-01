from datetime import date, datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


SplitTag = Literal[
    "Push",
    "Pull",
    "Legs",
    "Upper",
    "Lower",
    "Cardio",
    "Rest Day",
    "Missed",
]

AttendanceStatus = Literal["Present", "Absent"]


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
class SettingsUpdate(BaseModel):
    height_cm: Optional[float] = Field(default=None, gt=50, le=260)
    starting_weight_kg: Optional[float] = Field(default=None, gt=20, le=400)
    target_weight_kg: Optional[float] = Field(default=None, gt=20, le=400)
    banner_reminders: Optional[List[str]] = None
    enable_bonus_points: Optional[bool] = None
    bonus_gym_points: Optional[int] = Field(default=None, ge=0, le=50)
    bonus_top3_points: Optional[int] = Field(default=None, ge=0, le=50)
    default_attendance_target: Optional[float] = Field(default=None, gt=0, le=100)


class SettingsOut(BaseModel):
    id: int
    height_cm: float
    starting_weight_kg: float
    target_weight_kg: float
    banner_reminders: List[str]
    enable_bonus_points: bool
    bonus_gym_points: int
    bonus_top3_points: int
    default_attendance_target: float
    updated_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Weights
# ---------------------------------------------------------------------------
class WeightCreate(BaseModel):
    log_date: date
    weight_kg: float = Field(..., gt=20, le=400)
    note: Optional[str] = Field(default=None, max_length=500)


class WeightOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    log_date: date
    weight_kg: float
    note: Optional[str] = None
    moving_avg_7d: Optional[float] = None


class WeightSummaryOut(BaseModel):
    logs: List[WeightOut]
    current_weight: Optional[float]
    starting_weight: float
    target_weight: float
    height_cm: float
    bmi: Optional[float]
    bmi_category: Optional[str]
    distance_to_goal: Optional[float]
    weekly_delta: Optional[float]


# ---------------------------------------------------------------------------
# Workouts
# ---------------------------------------------------------------------------
class WorkoutCreate(BaseModel):
    log_date: date
    split_tag: SplitTag
    note: Optional[str] = Field(default=None, max_length=1000)


class WorkoutOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    log_date: date
    split_tag: str
    note: Optional[str] = None


class WorkoutSummaryOut(BaseModel):
    logs: List[WorkoutOut]
    current_streak: int
    workouts_this_month: int
    missed_days_total: int
    rest_days_total: int
    total_workouts_window: int


# ---------------------------------------------------------------------------
# Tasks / Daily Planner
# ---------------------------------------------------------------------------
class TaskCreate(BaseModel):
    task_date: date
    title: str = Field(..., min_length=1, max_length=240)
    is_top3: bool = False

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty.")
        return cleaned


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=240)
    is_top3: Optional[bool] = None
    completed: Optional[bool] = None
    task_date: Optional[date] = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty.")
        return cleaned


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    task_date: date
    title: str
    is_top3: bool
    completed: bool
    carried_over: bool
    original_date: Optional[date] = None


class CarryOverRequest(BaseModel):
    to_date: date
    from_date: Optional[date] = None


# ---------------------------------------------------------------------------
# Long-term Habits
# ---------------------------------------------------------------------------
class HabitCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    category: str = Field(default="General", max_length=60)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Habit name cannot be empty.")
        return cleaned


class HabitUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    category: Optional[str] = Field(default=None, max_length=60)
    active: Optional[bool] = None
    sort_order: Optional[int] = None


class HabitToggleRequest(BaseModel):
    log_date: date
    completed: Optional[bool] = None


class HabitOut(BaseModel):
    id: int
    name: str
    category: str
    active: bool
    sort_order: int
    completed_dates: List[date]
    current_streak: int
    longest_streak: int
    completion_pct: float


# ---------------------------------------------------------------------------
# Bad Habits & Penalty Logs
# ---------------------------------------------------------------------------
class BadHabitCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=140)
    penalty_points: int = Field(..., ge=1, le=100)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Bad habit name cannot be empty.")
        return cleaned


class BadHabitUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=140)
    penalty_points: Optional[int] = Field(default=None, ge=1, le=100)
    active: Optional[bool] = None


class BadHabitOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    penalty_points: int
    is_default: bool
    active: bool


class BadHabitLogCreate(BaseModel):
    bad_habit_id: int
    log_date: date
    minutes_wasted: int = Field(default=0, ge=0, le=1440)
    trigger_note: Optional[str] = Field(default=None, max_length=500)


class BadHabitLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    bad_habit_id: Optional[int]
    habit_name_snapshot: str
    penalty_points: int
    log_date: date
    minutes_wasted: int
    trigger_note: Optional[str] = None
    source_attendance_log_id: Optional[int] = None
    created_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Subjects & Smart Weighted Attendance
# ---------------------------------------------------------------------------
class SubjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    code: Optional[str] = Field(default=None, max_length=40)
    target_pct: float = Field(default=75.0, gt=0, le=100)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Subject name cannot be empty.")
        return cleaned


class SubjectUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    code: Optional[str] = Field(default=None, max_length=40)
    target_pct: Optional[float] = Field(default=None, gt=0, le=100)


class AttendanceLogCreate(BaseModel):
    subject_id: int
    log_date: date
    status: AttendanceStatus
    weight: int = Field(default=1, ge=1, le=20)
    note: Optional[str] = Field(default=None, max_length=300)
    apply_penalty: bool = False


class AttendanceLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    subject_id: int
    log_date: date
    status: str
    weight: int
    note: Optional[str] = None
    applied_penalty: bool
    created_at: Optional[datetime] = None


class SubjectStatsOut(BaseModel):
    id: int
    name: str
    code: Optional[str]
    target_pct: float
    attended_weighted: int
    total_weighted: int
    missed_weighted: int
    percentage: float
    status: str  # "safe", "below", or "no_classes"
    safe_to_miss: int
    must_attend_next: Optional[int]
    recent_logs: List[AttendanceLogOut]


# ---------------------------------------------------------------------------
# Sleep & Reflections
# ---------------------------------------------------------------------------
class SleepCreate(BaseModel):
    log_date: date
    bedtime: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    wake_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    energy_rating: int = Field(..., ge=1, le=5)


class SleepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    log_date: date
    bedtime: str
    wake_time: str
    hours_slept: float
    energy_rating: int


class ReflectionCreate(BaseModel):
    log_date: date
    reflection_text: str = Field(default="", max_length=2000)


class ReflectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    log_date: date
    reflection_text: str
    updated_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Evening Shutdown Batch
# ---------------------------------------------------------------------------
class ShutdownBadHabitItem(BaseModel):
    bad_habit_id: int
    minutes_wasted: int = Field(default=0, ge=0, le=1440)
    trigger_note: Optional[str] = Field(default=None, max_length=500)


class ShutdownSleepItem(BaseModel):
    bedtime: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    wake_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    energy_rating: int = Field(..., ge=1, le=5)


class ShutdownSaveRequest(BaseModel):
    log_date: date
    weight_kg: Optional[float] = Field(default=None, gt=20, le=400)
    weight_note: Optional[str] = Field(default=None, max_length=500)
    workout_split: Optional[SplitTag] = None
    workout_note: Optional[str] = Field(default=None, max_length=1000)
    sleep: Optional[ShutdownSleepItem] = None
    bad_habits: List[ShutdownBadHabitItem] = Field(default_factory=list)
    reflection_text: Optional[str] = Field(default=None, max_length=2000)
    tomorrow_top3: List[str] = Field(default_factory=list)
