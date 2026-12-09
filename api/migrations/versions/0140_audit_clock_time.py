"""Audit events take the clock time of their own row (#1936, the owner's pick, Dec 8)

- ``audit_events.created_at`` defaults to ``clock_timestamp()`` instead of ``now()`` (the
  transaction's start), so events written in one transaction keep the order they were
  written in. Only the default changes: no rewrite, existing rows keep their times.

The downgrade puts ``now()`` back.

Revision ID: 0140_audit_clock_time
Revises: 0139_task_tracker_push_error
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0140_audit_clock_time"
down_revision: str | None = "0139_task_tracker_push_error"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("ALTER TABLE audit_events ALTER COLUMN created_at SET DEFAULT clock_timestamp()")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("ALTER TABLE audit_events ALTER COLUMN created_at SET DEFAULT now()")
