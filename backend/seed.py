import json
from sqlalchemy.orm import Session

from models import BadHabit, Habit, UserSettings

DEFAULT_BANNER_REMINDERS = [
    "Never waste time.",
    "No bad habits — every slip costs points.",
    "Show up daily, even on hard days.",
]

DEFAULT_BAD_HABITS = [
    {"name": "Doomscrolling / Wasted Time", "penalty_points": 10},
    {"name": "Missed Gym on Scheduled Day", "penalty_points": 15},
    {"name": "Junk Food / Unplanned Sugar", "penalty_points": 10},
    {"name": "Slept Late", "penalty_points": 10},
    {"name": "Skipped Top 3 Task", "penalty_points": 15},
    {"name": "Unnecessary Class Absence", "penalty_points": 10},
]

DEFAULT_HABITS = [
    {"name": "DSA Practice", "category": "Career", "sort_order": 1},
    {"name": "Core Revision", "category": "Academics", "sort_order": 2},
    {"name": "Project Shipping", "category": "Build", "sort_order": 3},
    {"name": "No Sugar", "category": "Health", "sort_order": 4},
]


def seed_database(db: Session) -> None:
    """
    Clean idempotent seeding.
    Runs safely on every startup without duplicating rows or resurrecting
    user-deleted items after initial setup.
    """
    changed = False

    settings = db.query(UserSettings).filter(UserSettings.id == 1).first()
    if settings is None:
        settings = UserSettings(
            id=1,
            height_cm=178.0,
            starting_weight_kg=75.0,
            target_weight_kg=70.0,
            banner_reminders=json.dumps(DEFAULT_BANNER_REMINDERS),
            enable_bonus_points=False,
            bonus_gym_points=5,
            bonus_top3_points=5,
            default_attendance_target=75.0,
        )
        db.add(settings)
        changed = True

    if db.query(BadHabit).count() == 0:
        for item in DEFAULT_BAD_HABITS:
            db.add(
                BadHabit(
                    name=item["name"],
                    penalty_points=item["penalty_points"],
                    is_default=True,
                    active=True,
                )
            )
        changed = True

    if db.query(Habit).count() == 0:
        for item in DEFAULT_HABITS:
            db.add(
                Habit(
                    name=item["name"],
                    category=item["category"],
                    sort_order=item["sort_order"],
                    active=True,
                )
            )
        changed = True

    if changed:
        db.commit()


if __name__ == "__main__":
    from database import Base, SessionLocal, engine

    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    try:
        seed_database(session)
        print("Database seeded successfully.")
    finally:
        session.close()
