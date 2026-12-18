"""REST checks of entry owners (20261120123000_entry_owners.sql) on the local Supabase stack.

Env: API_URL, ANON_KEY, SERVICE_ROLE_KEY. Creates fresh accounts (suffix from the clock), so it can
run on a stack that already has data.
"""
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


def edit_uc(token, uc_id, goal, key=None):
    body = {"p_id": uc_id, "p_title": f"Owned use case {RUN}", "p_goal": goal, "p_gap": "Gap", "p_author_name": "Someone"}
    if key:
        body["p_edit_key"] = key
    return call("POST", "/rest/v1/rpc/edit_use_case", token=token, headers=VISITOR, body=body)


ann_id, ann = account("ann")
bob_id, bob = account("bob")
adi_id, adi = account("adi", admin=True)
ann2_id, ann2 = account("ann-gmail", alias_of=ann_id)

# 1. A member who adds an entry owns it, and edits it from anywhere (no key), also via an alias account.
s, b = call("POST", "/rest/v1/rpc/add_use_case", token=ann, headers=VISITOR,
            body={"p_title": f"Owned use case {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Ann"})
check("member adds a use case through the page", s == 200, f"{s} {b}")
owned = b["id"]
s, b = call("POST", "/rest/v1/rpc/my_entries", token=ann)
check("it is listed in my_entries", s == 200 and owned in b["use_cases"], f"{s} {b}")
s, b = edit_uc(ann2, owned, "Goal, edited from my other account")
check("owner edits it without the key, from an alias account", s == 200 and b.get("version_no") == 2, f"{s} {b}")
s, b = edit_uc(bob, owned, "Bob's edit")
check("another member cannot edit it", s == 400 and "cannot edit" in str(b), f"{s} {b}")
s, b = call("GET", f"/rest/v1/entries_by_members?id=eq.{owned}", token=bob)
check("members see that it is a member's entry", s == 200 and b == [{"kind": "use_case", "id": owned}], f"{s} {b}")
s, b = call("GET", f"/rest/v1/entries_by_members?id=eq.{owned}")
check("visitors do not see a proposed entry at all", s == 200 and b == [], f"{s} {b}")

# 2. An anonymous entry: the author claims it with the key once they are a member.
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"Anonymous use case {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic"})
anon_uc, anon_key = b["id"], b["edit_key"]
s, b = call("GET", f"/rest/v1/entries_by_members?id=eq.{anon_uc}")
check("an anonymous entry has no owner", s == 200 and b == [], f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/claim_entry", token=bob, headers=VISITOR,
            body={"p_kind": "use_case", "p_id": anon_uc, "p_edit_key": "wrong"})
check("claiming needs the right key", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/claim_entry", headers=VISITOR,
            body={"p_kind": "use_case", "p_id": anon_uc, "p_edit_key": anon_key})
check("claiming needs a signed-in member", s in (400, 401, 403, 404), f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/claim_entry", token=bob, headers=VISITOR,
            body={"p_kind": "use_case", "p_id": anon_uc, "p_edit_key": anon_key})
check("member with the key claims it", s == 200 and b.get("owned") is True, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/claim_entry", token=ann, headers=VISITOR,
            body={"p_kind": "use_case", "p_id": anon_uc, "p_edit_key": anon_key})
check("a second claim is refused", s == 400 and "already has an owner" in str(b), f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/edit_use_case", headers=VISITOR,
            body={"p_id": anon_uc, "p_title": f"Anonymous use case {RUN}", "p_goal": "Still mine",
                  "p_gap": "Gap", "p_author_name": "Vic", "p_edit_key": anon_key})
check("the key still works after the claim", s == 200, f"{s} {b}")

# 3. Assigning: an admin gives an entry without owner; an owner hands over; others cannot.
# An entry without an owner, like the map's imported use cases (added signed out, so no owner).
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"Unowned use case {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "MIRA adoption map"})
map_uc = b["id"]
s, b = call("POST", "/rest/v1/rpc/assign_entry_owner", token=bob, body={"p_kind": "use_case", "p_id": map_uc, "p_member": bob_id})
check("a member cannot take an entry they do not own", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/assign_entry_owner", token=adi, body={"p_kind": "use_case", "p_id": map_uc, "p_member": ann2_id})
check("admin gives a map use case to a member (alias resolved)", s == 200 and b.get("owner_id") == ann_id, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/assign_entry_owner", token=adi, body={"p_kind": "use_case", "p_id": map_uc, "p_member": adi_id})
check("admin cannot take an entry that has an owner", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/assign_entry_owner", token=ann, body={"p_kind": "use_case", "p_id": map_uc, "p_member": bob_id})
check("owner hands it over", s == 200 and b.get("owner_id") == bob_id, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/my_entries", token=bob)
check("new owner sees it in my_entries", s == 200 and map_uc in b["use_cases"], f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/assign_entry_owner", token=bob, body={"p_kind": "use_case", "p_id": map_uc, "p_member": None})
check("owner lets it go", s == 200 and b.get("owner_id") is None, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/assign_entry_owner", token=adi, body={"p_kind": "use_case", "p_id": map_uc, "p_member": "00000000-0000-0000-0000-000000000000"})
check("cannot give an entry to a non-member", s == 400, f"{s} {b}")

# 4. Owning changes no version; members' direct adds are owned too.
s, b = call("GET", f"/rest/v1/use_cases?select=version_no&id=eq.{map_uc}", token=ann)
v_before = b[0]["version_no"]
call("POST", "/rest/v1/rpc/assign_entry_owner", token=adi, body={"p_kind": "use_case", "p_id": map_uc, "p_member": ann_id})
s, b = call("GET", f"/rest/v1/use_cases?select=version_no&id=eq.{map_uc}", token=ann)
check("assigning an owner makes no version", b[0]["version_no"] == v_before, f"{b}")
s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=representation"},
            body={"title": f"Direct map use case {RUN}", "author_name": "Ann", "level": "Use case"})
s2, b2 = call("POST", "/rest/v1/rpc/my_entries", token=ann)
check("a use case a member adds directly is theirs", s == 201 and b[0]["id"] in b2["use_cases"], f"{s} {b} {b2}")
s, b = call("POST", "/rest/v1/rpc/add_proposal", headers=VISITOR,
            body={"p_name": f"Visitor proposal {RUN}", "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic",
                  "p_has_tool": True})
s, b2 = call("GET", f"/rest/v1/entries_by_members?id=eq.{b.get('id') if isinstance(b, dict) else ''}")
check("a proposal added signed out has no owner", s == 200 and b2 == [], f"{s} {b} {b2}")

print(f"\n{sum(results)}/{len(results)} passed")
