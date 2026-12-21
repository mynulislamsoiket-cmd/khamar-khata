"""Run from a trusted terminal with DATABASE_URL set."""

import argparse
import getpass
import re

from main import ROOT, connect, password_hash


def setup(db, farm, name, username, password):
    if not re.fullmatch(r"[a-z0-9._-]{3,40}", username) or len(password) not in range(
        10, 129
    ):
        raise SystemExit("Use a valid username and a password of 10–128 characters.")
    db.execute((ROOT / "schema.sql").read_text())
    db.execute("INSERT INTO farm(name) VALUES (%s) ON CONFLICT DO NOTHING", (farm,))
    db.execute(
        """INSERT INTO staff(name,username,password_hash,role)
        VALUES (%s,%s,%s,'admin')""",
        (name, username, password_hash(password)),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Initialize a farm or add an administrator"
    )
    parser.add_argument("--farm", default="Sonali Poultry Farm")
    parser.add_argument("--name", required=True)
    parser.add_argument("--username", default="admin")
    args = parser.parse_args()
    pwd = getpass.getpass("Admin password (10–128 characters): ")
    if pwd != getpass.getpass("Confirm password: "):
        raise SystemExit("Passwords do not match.")
    with connect() as db:
        setup(db, args.farm, args.name, args.username.lower(), pwd)
    print("Administrator created.")
