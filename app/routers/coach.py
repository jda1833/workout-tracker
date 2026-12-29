from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..dependencies import get_db
from .. import models
from ..services import coach
from ..services.validation import validate_program_payload
from .uploads import ensure_week_is_unique

router = APIRouter(prefix="/coach")


class ContextBody(BaseModel):
    markdown: str


class DayLabel(BaseModel):
    key: str
    label: str


class GenerateBody(BaseModel):
    week: int
    scheme: str
    days: list[DayLabel]
    skip: list[str] = []
    sets: dict[str, int] = {}
    tm: dict[str, float] = {}
    save: bool = False


def _get_doc(db: Session, key: str):
    return db.query(models.CoachDocument).filter(models.CoachDocument.key == key).first()


def _put_doc(db: Session, key: str, content):
    doc = _get_doc(db, key)
    if doc:
        doc.content = content
    else:
        db.add(models.CoachDocument(key=key, content=content))
    db.commit()


def _load_program(db: Session):
    doc = _get_doc(db, "program")
    if not doc:
        raise HTTPException(status_code=404, detail="No program config stored yet. PUT /coach/program first.")
    return doc.content


@router.get("/program")
def get_program_config(db: Session = Depends(get_db)):
    return _load_program(db)


@router.put("/program")
def put_program_config(cfg: dict, db: Session = Depends(get_db)):
    errors = coach.validate_program_config(cfg)
    if errors:
        raise HTTPException(status_code=400, detail=errors)
    _put_doc(db, "program", cfg)
    return {"status": "saved"}


@router.get("/context")
def get_context(db: Session = Depends(get_db)):
    doc = _get_doc(db, "context")
    return {"markdown": doc.content if doc else ""}


@router.put("/context")
def put_context(body: ContextBody, db: Session = Depends(get_db)):
    _put_doc(db, "context", body.markdown)
    return {"status": "saved"}


@router.post("/generate")
def generate_week(body: GenerateBody, db: Session = Depends(get_db)):
    cfg = _load_program(db)
    try:
        data = coach.build_week(
            cfg, body.week, body.scheme,
            [(d.key, d.label) for d in body.days],
            tms=body.tm, skip=body.skip, sets_override=body.sets,
        )
    except coach.CoachError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    counts = coach.set_counts(data)
    result = {"week": data, "set_counts": counts, "total_sets": sum(c["sets"] for c in counts), "saved_id": None}
    if body.save:
        validation_errors = validate_program_payload(data)
        if validation_errors:
            raise HTTPException(status_code=400, detail=validation_errors)
        ensure_week_is_unique(db, body.week)
        program = models.Program(week=body.week, json_data=data)
        db.add(program)
        db.commit()
        db.refresh(program)
        result["saved_id"] = program.id
    return result


@router.get("/trends")
def get_trends(db: Session = Depends(get_db)):
    cfg = _load_program(db)
    programs = (
        db.query(models.Program)
        .filter(models.Program.deleted == False)
        .order_by(models.Program.week.asc())
        .all()
    )
    rows = coach.top_sets(cfg, [(p.week, p.json_data) for p in programs])
    return {"top_sets": rows, "tm_suggestions": coach.tm_suggestions(cfg, rows)}
