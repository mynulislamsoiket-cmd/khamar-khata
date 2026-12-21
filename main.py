"""Single-farm ledger. All business dates are dates in Bangladesh."""

import hashlib
import os
import secrets
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
ZONE = ZoneInfo("Asia/Dhaka")
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def today():
    return datetime.now(ZONE).date()


def connect():
    return psycopg.connect(
        os.environ["DATABASE_URL"],
        connect_timeout=8,
        prepare_threshold=None,
        row_factory=dict_row,
    )


def database():
    with connect() as db:
        yield db


DB = Depends(database, scope="function")


def password_hash(value, salt=None):
    salt = salt or secrets.token_hex(16)
    key = hashlib.scrypt(
        value.encode(),
        salt=bytes.fromhex(salt),
        n=2**17,
        r=8,
        p=1,
        maxmem=192 * 1024**2,
    )
    return salt + "." + key.hex()


def matches(value, saved):
    return secrets.compare_digest(password_hash(value, saved.split(".")[0]), saved)


def token_digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@app.middleware("http")
async def guard(request: Request, call_next):
    if request.method not in ("GET", "HEAD") and (
        request.headers.get("x-khamar") != "1"
        or request.headers.get("sec-fetch-site") == "cross-site"
    ):
        return JSONResponse({"detail": "Invalid request origin."}, 403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; "
        "base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    )
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    field = str(exc.errors()[0]["loc"][-1]).replace("_", " ")
    return JSONResponse({"detail": f"Check {field} and try again."}, status_code=422)


@app.get("/")
def home():
    return FileResponse(ROOT / "index.html")


def user(request: Request, db=DB):
    row = db.execute(
        """SELECT s.id,s.username,s.name,s.role FROM staff s
        JOIN sessions x ON s.id=x.staff_id WHERE x.digest=%s AND x.expires>now()
        AND s.active""",
        (token_digest(request.cookies.get("sid", "")),),
    ).fetchone()
    if not row:
        raise HTTPException(401, "Please sign in again.")
    return row


SIGNED_IN = Depends(user)


def admin(person=SIGNED_IN):
    if person["role"] != "admin":
        raise HTTPException(403, "Administrator access required.")
    return person


ADMIN = Depends(admin)


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=128)


@app.post("/api/login")
def login(data: Credentials, response: Response, db=DB):
    row = db.execute(
        """SELECT *,locked_until > now() AS locked FROM staff
            WHERE username=%s FOR UPDATE""",
        (data.username.strip().lower(),),
    ).fetchone()
    if row and row["locked"]:
        raise HTTPException(429, "Too many attempts. Try again in 10 minutes.")
    valid = matches(data.password, row["password_hash"] if row else "00" * 16 + ".x")
    if not row or not valid or not row["active"]:
        if row:
            db.execute(
                """UPDATE staff SET
                locked_until=CASE WHEN failures>=4 THEN now()+interval '10 minutes' END,
                failures=(failures+1)%%5 WHERE id=%s""",
                (row["id"],),
            )
        return JSONResponse({"detail": "Incorrect login or inactive account."}, 401)
    db.execute(
        "UPDATE staff SET failures=0,locked_until=NULL WHERE id=%s", (row["id"],)
    )
    db.execute("DELETE FROM sessions WHERE expires<=now()")
    token = secrets.token_urlsafe(32)
    db.execute(
        "INSERT INTO sessions VALUES (%s,%s,now()+interval '12 hours')",
        (token_digest(token), row["id"]),
    )
    response.set_cookie(
        "sid",
        token,
        httponly=True,
        samesite="lax",
        max_age=43200,
        secure=bool(os.getenv("VERCEL")) or os.getenv("LOCAL_HTTP") != "1",
    )
    return {"ok": True}


@app.post("/api/logout")
def logout(request: Request, response: Response, db=DB):
    db.execute(
        "DELETE FROM sessions WHERE digest=%s",
        (token_digest(request.cookies.get("sid", "")),),
    )
    response.delete_cookie("sid")
    return {"ok": True}


@app.get("/api/me")
def me(person=SIGNED_IN, db=DB):
    return {
        "person": person,
        "today": today(),
        "farm": db.execute("SELECT * FROM farm").fetchone(),
    }


class Password(BaseModel):
    current: str = Field(max_length=128)
    password: str = Field(min_length=10, max_length=128)


@app.post("/api/password")
def change(data: Password, person=SIGNED_IN, db=DB):
    row = db.execute(
        "SELECT password_hash FROM staff WHERE id=%s FOR UPDATE", (person["id"],)
    ).fetchone()
    if not matches(data.current, row["password_hash"]):
        raise HTTPException(400, "Current password is incorrect.")
    db.execute(
        "UPDATE staff SET password_hash=%s WHERE id=%s",
        (password_hash(data.password), person["id"]),
    )
    db.execute("DELETE FROM sessions WHERE staff_id=%s", (person["id"],))
    return {"ok": True}


class Farm(BaseModel):
    name: str = Field(min_length=1, max_length=70, pattern=r"\S")
    threshold: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


@app.post("/api/farm")
def settings(data: Farm, person=ADMIN, db=DB):
    db.execute(
        "UPDATE farm SET name=%s, threshold=%s", (data.name.strip(), data.threshold)
    )
    return {"ok": True}


@app.get("/api/staff")
def staff(person=ADMIN, db=DB):
    return db.execute(
        """SELECT s.id,s.name,s.username,s.active,count(m.id) AS entries
        FROM staff s LEFT JOIN movements m ON s.id=m.author AND m.void_by IS NULL
        AND m.day=%s WHERE role='employee' GROUP BY s.id ORDER BY s.active DESC,s.name""",
        (today(),),
    ).fetchall()


class Employee(BaseModel):
    name: str = Field(min_length=1, max_length=60, pattern=r"\S")
    username: str = Field(pattern=r"^[a-zA-Z0-9._-]{3,40}$")
    active: bool = True
    password: str | None = Field(default=None, min_length=10, max_length=128)
    id: int | None = None


@app.post("/api/staff")
def edit_employee(data: Employee, person=ADMIN, db=DB):
    hashed = password_hash(data.password) if data.password else None
    values = (data.name.strip(), data.username.lower(), data.active, hashed)
    try:
        if data.id is None:
            if not hashed:
                raise HTTPException(400, "A password is required.")
            db.execute(
                """INSERT INTO staff(name,username,active,password_hash,role)
                          VALUES (%s,%s,%s,%s,'employee')""",
                values,
            )
        else:
            result = db.execute(
                """UPDATE staff SET name=%s,username=%s,active=%s,
                 password_hash=coalesce(%s,password_hash), failures=0,locked_until=NULL
                 WHERE id=%s AND role='employee'""",
                values + (data.id,),
            )
            if not result.rowcount:
                raise HTTPException(404, "Employee not found.")
            if hashed or not data.active:
                db.execute("DELETE FROM sessions WHERE staff_id=%s", (data.id,))
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "That username is already in use.")
    return {"ok": True}


class Entry(BaseModel):
    request_id: UUID
    day: date
    item: Literal["chicken", "duck", "egg", "feed"]
    kind: Literal["add", "remove", "use", "waste"]
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    note: str = Field(default="", max_length=250)


def lock_item(db, item):
    db.execute("SELECT item FROM items WHERE item=%s FOR UPDATE", (item,))


def check_balances(db, item):
    # Include subsequent entries when backdating or voiding. Same-day ties use entry order.
    negative = db.execute(
        """SELECT day FROM (
         SELECT day, sum(delta) OVER (ORDER BY day,id) AS stock FROM movements
         WHERE item=%s AND void_by IS NULL) history WHERE stock<0 LIMIT 1""",
        (item,),
    ).fetchone()
    if negative:
        raise HTTPException(
            409,
            f"Insufficient stock on {negative['day']}. Check the date and quantity.",
        )


@app.post("/api/entries")
def record(data: Entry, person=SIGNED_IN, db=DB):
    if data.day > today() or (data.day != today() and person["role"] != "admin"):
        raise HTTPException(
            400, "Employees can enter today only. Future dates are unavailable."
        )
    if data.item != "feed" and (
        data.kind == "use" or data.quantity != int(data.quantity)
    ):
        raise HTTPException(400, "Only feed supports usage and fractional quantities.")
    lock_item(db, data.item)
    result = db.execute(
        """INSERT INTO movements(request_id,day,item,kind,quantity,note,author)
        VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (request_id) DO NOTHING RETURNING id""",
        (
            data.request_id,
            data.day,
            data.item,
            data.kind,
            data.quantity,
            data.note,
            person["id"],
        ),
    ).fetchone()
    if not result:
        existing = db.execute(
            """SELECT id FROM movements WHERE request_id=%s AND
          (day,item,kind,quantity,note,author)=(%s,%s,%s,%s,%s,%s)""",
            (
                data.request_id,
                data.day,
                data.item,
                data.kind,
                data.quantity,
                data.note,
                person["id"],
            ),
        ).fetchone()
        if existing:
            return existing
        raise HTTPException(409, "This submission was already used.")
    if data.kind != "add":
        check_balances(db, data.item)
    return result


class Void(BaseModel):
    reason: str = Field(min_length=1, max_length=180, pattern=r"\S")


@app.post("/api/entries/{entry_id}/void")
def void(entry_id: int, data: Void, person=ADMIN, db=DB):
    row = db.execute("SELECT item FROM movements WHERE id=%s", (entry_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Entry not found.")
    lock_item(db, row["item"])
    changed = db.execute(
        """UPDATE movements SET void_by=%s,void_at=now(),void_reason=%s
        WHERE id=%s AND void_by IS NULL""",
        (person["id"], data.reason, entry_id),
    )
    if not changed.rowcount:
        raise HTTPException(409, "Already voided.")
    check_balances(db, row["item"])
    return {"ok": True}


@app.get("/api/summary")
def summary(day: date, days: int = Query(7, ge=1, le=366), person=SIGNED_IN, db=DB):
    if day > today() or day.toordinal() < days:
        raise HTTPException(400, "Choose today or an earlier date.")
    start = day - timedelta(days=days - 1)
    # Single statement so both opening balances and movements use the same snapshot.
    rows = db.execute(
        """SELECT CASE WHEN day<%s THEN NULL ELSE day END AS workday,
          item,kind,sum(quantity) AS qty FROM movements WHERE day<=%s AND void_by IS NULL
          GROUP BY 1,2,3 ORDER BY 1""",
        (start, day),
    ).fetchall()
    return {"rows": rows, "start": start, "day": day}


@app.get("/api/log")
def log(
    start: date,
    end: date,
    item: str = "",
    kind: str = "",
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    person=SIGNED_IN,
    db=DB,
):
    if start > end:
        raise HTTPException(400, "Check the date range.")
    return db.execute(
        """SELECT m.id,day,created_at AT TIME ZONE 'Asia/Dhaka' AS recorded,
        item,kind,quantity,note,s.name AS author,v.name AS voided,void_reason
        FROM movements m JOIN staff s ON m.author=s.id LEFT JOIN staff v ON m.void_by=v.id
        WHERE day BETWEEN %s AND %s AND (%s='' OR item=%s OR (%s='birds' AND item IN ('chicken','duck'))) AND (%s='' OR kind=%s)
        ORDER BY day DESC,m.id DESC LIMIT %s OFFSET %s""",
        (start, end, item, item, item, kind, kind, limit, offset),
    ).fetchall()


if not os.getenv("VERCEL"):
    app.mount("/", StaticFiles(directory=ROOT / "public"))
