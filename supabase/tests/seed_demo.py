"""Demo accounts for the local stack, after `supabase db reset` (run through run.sh, like the tests).

Password for all: demo-password
  admin@example.org    library admin
  curator@example.org  member
  ann@example.org      member
  bob@example.org      member
  nora@example.org     signed in, not a member
"""
import os

from lib import SERVICE, call

PEOPLE = [("admin", "Admin", True, True), ("curator", "Map curator", True, False),
          ("ann", "Ann", True, False), ("bob", "Bob", True, False), ("nora", "Nora", False, False)]

ids = {}
for name, display, member, admin in PEOPLE:
    email = f"{name}@example.org"
    s, user = call("POST", "/auth/v1/admin/users", key=SERVICE,
                   body={"email": email, "password": "demo-password", "email_confirm": True})
    assert s in (200, 201), (s, user)
    ids[name] = user["id"]
    if member:
        s, b = call("POST", "/rest/v1/members", key=SERVICE, headers={"Prefer": "return=minimal"},
                    body={"user_id": user["id"], "email": email, "display_name": display, "is_admin": admin})
        assert s in (200, 201), (s, b)
    print(f"{email:22} {'admin' if admin else 'member' if member else 'not a member'}")
