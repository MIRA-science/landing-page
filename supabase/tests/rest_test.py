"""REST-level checks of the adoption-map migrations on a local Supabase stack.

Env: API_URL, ANON_KEY, SERVICE_ROLE_KEY (from `supabase status -o env`).
Creates three accounts (member, admin, non-member), makes the first two members, then calls the
API as each of them and as a signed-out visitor. Prints one line per check.
"""
import json
import time
import subprocess
import os
import urllib.error
import urllib.request

API, ANON, SERVICE = os.environ["API_URL"], os.environ["ANON_KEY"], os.environ["SERVICE_ROLE_KEY"]
results = []

RUN = str(time.time_ns() // 1000)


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


def account(email, member=False, admin=False, name=None):
    status, user = call("POST", "/auth/v1/admin/users", key=SERVICE,
                        body={"email": email, "password": "test-password-123", "email_confirm": True})
    assert status in (200, 201), (status, user)
    if member:
        status, body = call("POST", "/rest/v1/members", key=SERVICE, headers={"Prefer": "return=minimal"},
                            body={"user_id": user["id"], "email": email, "display_name": name, "is_admin": admin})
        assert status in (200, 201), (status, body)
    status, tok = call("POST", "/auth/v1/token?grant_type=password",
                       body={"email": email, "password": "test-password-123"})
    assert status == 200, (status, tok)
    return user["id"], tok["access_token"]


ann_id, ann = account(f"ann-{RUN}@example.org", member=True, name="Ann")
adi_id, adi = account(f"adi-{RUN}@example.org", member=True, admin=True, name="Adi")
nina_id, nina = account(f"nina-{RUN}@example.org")
VISITOR = {"x-forwarded-for": "203.0.113.7"}

# Visitors
# The map's use cases are drafts (lifecycle migration): visitors do not see them; members do once sponsored.
s, b = call("GET", "/rest/v1/use_cases_shown?select=id&author_name=eq.MIRA%20adoption%20map")
check("visitor reads use_cases_shown, without the map's proposed use cases", s == 200 and b == [], f"{s} {len(b) if isinstance(b, list) else b}")
s, b = call("GET", "/rest/v1/use_case_map?select=title,composed_of,tools_now,gap&title=eq.Assess%20the%20research%20of%20a%20department%20or%20university",
            token=adi)
check("use_case_map keeps the ordered steps", s == 200 and len(b) == 1 and len(b[0]["composed_of"]) == 3, f"{s} {b}")
s, b = call("GET", "/rest/v1/personas?select=name")
check("visitor reads personas", s == 200 and len(b) == 18, f"{s} {b}")
s, b = call("GET", "/rest/v1/use_cases?select=id")
check("visitor cannot read use_cases directly", s in (401, 403), f"{s} {b}")
s, b = call("GET", "/rest/v1/leads?select=organization")
check("visitor cannot read leads", s in (401, 403), f"{s} {b}")
s, b = call("POST", "/rest/v1/personas", body={"name": "spam"})
check("visitor cannot add a persona", s in (401, 403), f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": "A visitor use case", "p_goal": "Do X", "p_gap": "Cannot record Y", "p_author_name": "Vic"})
check("visitor adds a use case through the page function", s == 200 and "edit_key" in b, f"{s} {b}")
visitor_uc, visitor_key = (b["id"], b["edit_key"]) if s == 200 else (None, None)
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": "No goal", "p_goal": "", "p_gap": "gap", "p_author_name": "Vic"})
check("a goal is optional, as on the map", s == 200 and "edit_key" in b, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/register_interest", headers=VISITOR,
            body={"p_name": "Pat", "p_email": "pat@uni.edu", "p_interest": "Map my lab notes", "p_link": "https://pat.example"})
check("visitor asks to join", s == 200 and b == {"registered": True}, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/register_interest", headers=VISITOR,
            body={"p_name": "Bot", "p_email": "b@b.co", "p_interest": "x", "p_trap": "filled"})
check("spam trap refuses", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/interest_registrations")
check("visitor cannot list requests to join", s in (401, 403, 404), f"{s} {b}")

# Members
s, b = call("GET", "/rest/v1/members?select=user_id,display_name,is_admin", token=ann)
check("member reads names (what the library asks for)", s == 200 and len(b) >= 2, f"{s} {b}")
s, b = call("GET", "/rest/v1/members?select=email", token=ann)
check("member cannot read emails", s in (401, 403), f"{s} {b}")
s, b = call("GET", "/rest/v1/use_cases?select=id,version_no&title=eq.Relate%20your%20work%20to%20funder%20priorities", token=ann)
check("member reads use_cases", s == 200 and len(b) == 1, f"{s} {b}")
uc = b[0]["id"] if s == 200 and b else None
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{uc}", token=ann, headers={"Prefer": "return=representation"},
            body={"level": "Goal"})
check("member classifies a use case: no new version", s == 200 and b[0]["version_no"] == 1, f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{uc}", token=ann, headers={"Prefer": "return=representation"},
            body={"narrative": "Edited by Ann."})
check("member edits a use case's narrative: version 2", s == 200 and b[0]["version_no"] == 2, f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{uc}", token=ann, body={"title": "Hijacked"})
check("member cannot change a title", s in (401, 403), f"{s} {b}")
s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=representation"},
            body={"title": "A step added by Ann", "author_name": "Ann", "level": "Use case", "narrative": "Some text"})
check("member adds a use case: version 1", s == 201 and b[0]["version_no"] == 1, f"{s} {b}")
s, b = call("POST", "/rest/v1/personas", token=ann, headers={"Prefer": "return=representation"},
            body={"name": "Science journalist", "description": "Writes about research."})
check("member adds a persona", s == 201 and b[0]["created_by"] == ann_id, f"{s} {b}")
persona = b[0]["id"] if s == 201 else None
s, b = call("POST", "/rest/v1/member_personas_i_can_speak_for", token=ann, body={"user_id": ann_id, "persona_id": persona})
check("member says which persona they speak for", s == 201, f"{s} {b}")
s, b = call("POST", "/rest/v1/member_personas_i_can_speak_for", token=ann, body={"user_id": adi_id, "persona_id": persona})
check("member cannot speak for someone else", s in (401, 403), f"{s} {b}")
s, b = call("POST", "/rest/v1/member_profiles", token=ann, body={"user_id": ann_id, "organization": "X Lab", "bio": "I study things."})
check("member writes their profile", s == 201, f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/member_profiles?user_id=eq.{ann_id}", token=adi, headers={"Prefer": "return=representation"},
            body={"bio": "overwritten"})
check("another member cannot change it", s == 200 and b == [], f"{s} {b}")

# Admin
s, b = call("POST", "/rest/v1/rpc/edit_use_case", token=adi,
            body={"p_id": visitor_uc, "p_title": "A visitor use case", "p_goal": "Do X better", "p_gap": "Cannot record Y",
                  "p_author_name": "Vic"})
check("admin edit through the page function: exactly one new version", s == 200 and b.get("version_no") == 2, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/interest_registrations", token=adi)
check("admin lists requests to join", s == 200 and len(b) == 1 and b[0]["email"] == "pat@uni.edu", f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/interest_registrations", token=ann)
check("member cannot list requests to join", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/set_entry_support", headers=VISITOR,
            body={"p_voter": "b0000000-0000-0000-0000-000000000001", "p_on": True, "p_use_case_id": visitor_uc})
check("visitors cannot give a proposed entry a thumbs up: they do not see it", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/set_entry_support", token=ann, headers=VISITOR,
            body={"p_voter": "b0000000-0000-0000-0000-000000000001", "p_on": True, "p_use_case_id": visitor_uc})
check("a member's thumbs up goes to the current version", s == 200 and b.get("version_no") == 2, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/set_entry_support", headers=VISITOR,
            body={"p_voter": "b0000000-0000-0000-0000-000000000001", "p_on": True, "p_use_case_id": uc})
check("no thumbs up from visitors on a map draft", s == 400, f"{s} {b}")

# Non-member
s, b = call("POST", "/rest/v1/personas", token=nina, body={"name": "spam"})
check("signed-in non-member cannot add", s in (401, 403), f"{s} {b}")
s, b = call("GET", "/rest/v1/use_cases?select=id", token=nina)
check("signed-in non-member sees no use cases", s == 200 and b == [], f"{s} {b}")

print(f"\n{sum(results)}/{len(results)} passed")
