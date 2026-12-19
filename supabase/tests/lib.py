"""Helpers for the REST checks: call the local API as a visitor or an account, and record checks."""
import json
import os
import time
import urllib.error
import urllib.request

API, ANON, SERVICE = os.environ["API_URL"], os.environ["ANON_KEY"], os.environ["SERVICE_ROLE_KEY"]
RUN = str(time.time_ns() // 1000)
VISITOR = {"x-forwarded-for": f"198.51.100.{int(RUN) % 250}"}
results = []


def call(method, path, token=None, body=None, key=ANON, headers=None):
    h = {"apikey": key, "Content-Type": "application/json", "Authorization": f"Bearer {token or key}"}
    h.update(headers or {})
    req = urllib.request.Request(API + path, method=method, headers=h,
                                 data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req) as r:
            text = r.read().decode()
            return r.status, json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        try:
            return e.code, json.loads(text)
        except ValueError:
            return e.code, text


def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


def account(name, member=True, admin=False, alias_of=None):
    email = f"{name}-{RUN}@example.org"
    s, user = call("POST", "/auth/v1/admin/users", key=SERVICE,
                   body={"email": email, "password": "test-password-123", "email_confirm": True})
    assert s in (200, 201), (s, user)
    if member:
        row = {"user_id": user["id"], "email": email, "display_name": name, "is_admin": admin}
        if alias_of:
            row["alias_of"] = alias_of
        s, b = call("POST", "/rest/v1/members", key=SERVICE, headers={"Prefer": "return=minimal"}, body=row)
        assert s in (200, 201), (s, b)
    s, tok = call("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": "test-password-123"})
    assert s == 200, (s, tok)
    return user["id"], tok["access_token"]


def summary():
    print(f"\n{sum(results)}/{len(results)} passed")
