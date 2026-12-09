"""#1936 (the owner's pick, Dec 8: clock time per row): audit events written in one
transaction keep the order they were written in, by created_at.

Card: protects=audit_events.created_at defaults to clock_timestamp() (migration
0140_audit_clock_time and the AuditEvent model), so three events recorded in one
transaction through oracle.audit.record read back strictly increasing in the order
written, and the downgrade puts now() back; fails_when=the default is the transaction's
start time (now()), so the three share one created_at; no_claim=the reads that order by
created_at (unchanged) or any other table's created_at (IdMixin stays now())."""

import asyncio

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import select, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import make_url

from oracle.audit import ORACLE, record
from oracle.models import AuditEvent, Tenant
from oracle.tenancy import tenant_session
from tests.conftest import API_DIR, TEST_DATABASE_URL, _reset_schema
from tests.migration_db import upgrade

REVISION = "0140_audit_clock_time"
PREVIOUS = "0139_task_tracker_push_error"
SCRATCH_URL = (
    make_url(TEST_DATABASE_URL)
    .set(database=make_url(TEST_DATABASE_URL).database + "_migrations_audit_clock")
    .render_as_string(hide_password=False)
)


async def test_events_of_one_transaction_keep_their_written_order(tenant_id):
    """Three events recorded in one transaction read back strictly increasing by created_at."""
    async with tenant_session(tenant_id) as s:
        written = [await record(s, ORACLE, f"example.step_{n}", "example") for n in range(3)]
        await s.commit()
        ids = [e.id for e in written]

    async with tenant_session(tenant_id) as s:
        rows = (
            await s.execute(
                select(AuditEvent.id, AuditEvent.created_at).where(AuditEvent.id.in_(ids))
            )
        ).all()
    times = dict(rows)
    stamps = [times[i] for i in ids]
    assert stamps[0] < stamps[1] < stamps[2], stamps


def _cfg() -> Config:
    cfg = Config(str(API_DIR / "alembic.ini"))
    cfg.attributes["database_url"] = SCRATCH_URL
    return cfg


def _default() -> str:
    async def go():
        from sqlalchemy.ext.asyncio import create_async_engine

        engine = create_async_engine(SCRATCH_URL)
        try:
            async with engine.connect() as conn:
                return (
                    await conn.execute(
                        text(
                            "SELECT column_default FROM information_schema.columns "
                            "WHERE table_name = 'audit_events' AND column_name = 'created_at'"
                        )
                    )
                ).scalar_one()
        finally:
            await engine.dispose()

    return asyncio.run(go())


@pytest.fixture
def scratch_db():
    asyncio.run(_reset_schema(SCRATCH_URL))
    yield
    asyncio.run(_reset_schema(SCRATCH_URL))


def _model_default(model) -> str:
    """The created_at default a database made from the models gets, as Postgres DDL."""
    arg = model.__table__.c.created_at.server_default.arg
    return str(arg.compile(dialect=postgresql.dialect()))


def test_model_default_matches_the_migration():
    """AuditEvent's model default is clock_timestamp(); IdMixin tables keep now()."""
    assert _model_default(AuditEvent) == "clock_timestamp()"
    assert _model_default(Tenant) == "now()"


def test_chains_on_the_single_head():
    """The migration chains after the branch's own single head."""
    script = ScriptDirectory.from_config(_cfg())
    assert script.get_revision(REVISION).down_revision == PREVIOUS


def test_upgrade_and_downgrade(scratch_db):
    """The upgrade sets clock_timestamp(); the downgrade puts now() back; both run twice."""
    upgrade(_cfg(), REVISION)
    assert _default() == "clock_timestamp()" == _model_default(AuditEvent)
    command.downgrade(_cfg(), PREVIOUS)
    assert _default() == "now()"
    upgrade(_cfg(), REVISION)
    assert _default() == "clock_timestamp()"
