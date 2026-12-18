"""REST checks of publishing (20261217120000_entry_publishing.sql) on the local Supabase stack.

Env: API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL. Expects a freshly reset database; creates fresh accounts.
"""
import uuid

from lib import RUN, VISITOR, account, call, check, summary

MAP = "author_name=eq.MIRA%20adoption%20map"

ann_id, ann = account("ann")          # a member
bob_id, bob = account("bob")          # another member
adi_id, adi = account("adi", admin=True)


def one(path, token=None):
    s, b = call("GET", path, token=token)
    return b[0] if s == 200 and b else None


def shown_for(kind, keys, query=""):
    s, b = call("POST", f"/rest/v1/rpc/{kind}_shown_for?{query}", body={"p_keys": keys})
    assert s == 200, (s, b)
    return b


def publish(token, kind, id_, on=True):
    return call("POST", "/rest/v1/rpc/set_entry_published", token=token,
                body={"p_kind": kind, "p_id": id_, "p_published": on})


def stage(token, kind, id_, to, **kw):
    body = {"p_kind": kind, "p_id": id_, "p_stage": to}
    body.update({f"p_{k}": v for k, v in kw.items()})
    return call("POST", "/rest/v1/rpc/set_entry_stage", token=token, headers=VISITOR, body=body)


def edit_uc(token, id_, title, key=None, proposals=(), rows=None):
    body = {"p_id": id_, "p_title": title, "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic",
            "p_proposal_ids": list(proposals), "p_edit_key": key}
    if rows is not None:
        body["p_row_ids"] = rows
    return call("POST", "/rest/v1/rpc/edit_use_case", token=token, headers=VISITOR, body=body)


def edit_prop(token, id_, name, rows, key=None):
    return call("POST", "/rest/v1/rpc/edit_proposal", token=token, headers=VISITOR,
                body={"p_id": id_, "p_name": name, "p_purpose": "Testing", "p_status": "idea",
                      "p_author_name": "Vic", "p_has_schema": True, "p_rows": rows, "p_edit_key": key})


def uc_list(token=None, id_=None, select="title,version_no,published_version_no"):
    return one(f"/rest/v1/use_cases_shown?id=eq.{id_}&select={select}", token=token)


# 1. What starts internal, and what is published.
row = one(f"/rest/v1/use_cases_shown?select=published_version_no&{MAP}&limit=1", token=bob)
check("the map's imported use cases are internal", row == {"published_version_no": None}, row)
s, b = call("GET", "/rest/v1/use_cases_shown?select=published_version_no,version_no&stage=eq.endorsed")
check("the endorsed ones are published at their version",
      s == 200 and len(b) == 5 and all(r["published_version_no"] == r["version_no"] for r in b), f"{s} {b}")

# 2. A visitor's use case waits for review.
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"First title {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic"})
vic, key = b["id"], b["edit_key"]
check("visitors do not see it", uc_list(None, vic) is None)
check("members see it, unpublished", uc_list(bob, vic) == {"title": f"First title {RUN}", "version_no": 1,
                                                           "published_version_no": None}, uc_list(bob, vic))
check("its browser sees it", [r["id"] for r in shown_for("use_cases", [key], f"id=eq.{vic}")] == [vic])
s, b = publish(bob, "use_case", vic)
check("a member cannot publish it", s == 400 and "admins" in str(b), f"{s} {b}")
s, b = publish(None, "use_case", vic)
check("nor can a visitor", s in (400, 401, 403, 404), f"{s} {b}")
s, b = publish(adi, "use_case", vic)
check("an admin publishes it", s == 200 and b["published_version_no"] == 1 and bool(b["published_at"]), f"{s} {b}")
check("visitors see it now", uc_list(None, vic) == {"title": f"First title {RUN}", "version_no": 1,
                                                    "published_version_no": 1}, uc_list(None, vic))

# 3. Its author edits it: the public keeps the published version.
s, b = edit_uc(None, vic, f"Spam title {RUN}", key=key)
check("its author edits it with the key", s == 200 and b["version_no"] == 2, f"{s} {b}")
row = uc_list(None, vic, "title,version_no,published_version_no,updated_at")
check("visitors still see the published version", row and row["title"] == f"First title {RUN}"
      and row["version_no"] == 1 and row["published_version_no"] == 1, row)
check("members see the edit, and that it is not published", uc_list(bob, vic) == {
      "title": f"Spam title {RUN}", "version_no": 2, "published_version_no": 1}, uc_list(bob, vic))
mine = shown_for("use_cases", [key], f"id=eq.{vic}&select=title,version_no")
check("its browser sees its edit", mine == [{"title": f"Spam title {RUN}", "version_no": 2}], mine)
row = one(f"/rest/v1/use_case_map?id=eq.{vic}&select=title,version_no")
check("the map shows visitors the published title too", row == {"title": f"First title {RUN}", "version_no": 1}, row)

# 4. Thumbs up go to the version the visitor sees.
s, b = call("POST", "/rest/v1/rpc/set_entry_support", headers=VISITOR,
            body={"p_voter": str(uuid.uuid4()), "p_on": True, "p_use_case_id": vic})
check("a visitor's thumbs up goes to the published version", s == 200 and b["version_no"] == 1
      and b["support_count"] == 1, f"{s} {b}")
check("visitors count it", uc_list(None, vic, "support_count,earlier_support_count")
      == {"support_count": 1, "earlier_support_count": 0})
check("members count it as on an earlier version", uc_list(bob, vic, "support_count,earlier_support_count")
      == {"support_count": 0, "earlier_support_count": 1})

# 5. Publishing again, admins' edits, unpublishing.
s, b = publish(adi, "use_case", vic)
check("an admin publishes the edit", s == 200 and b["published_version_no"] == 2, f"{s} {b}")
check("visitors see it", (uc_list(None, vic) or {}).get("title") == f"Spam title {RUN}")
s, b = edit_uc(adi, vic, f"Cleaned up {RUN}")
check("an admin's edit of an up-to-date entry is published with it",
      s == 200 and uc_list(None, vic) == {"title": f"Cleaned up {RUN}", "version_no": 3, "published_version_no": 3},
      f"{s} {b} {uc_list(None, vic)}")
s, b = edit_uc(None, vic, f"Again {RUN}", key=key)
s, b = edit_uc(adi, vic, f"Admin on top {RUN}")
check("but not of one with edits waiting", (uc_list(None, vic) or {}).get("version_no") == 3, uc_list(None, vic))
s, b = publish(adi, "use_case", vic, False)
check("an admin unpublishes it", s == 200 and b["published_version_no"] is None and uc_list(None, vic) is None,
      f"{s} {b}")
check("members still see it", uc_list(bob, vic) is not None)

# 6. Stages and publishing.
s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=representation"},
            body={"title": f"Ann's draft {RUN}", "author_name": "Ann", "goal": "Goal", "stage": "draft"})
draft = b[0]["id"]
s, b = publish(adi, "use_case", draft)
check("a draft cannot be published", s == 400 and "draft" in str(b), f"{s} {b}")
s, b = stage(ann, "use_case", draft, "proposed")
s, b = publish(adi, "use_case", draft)
s, b = stage(ann, "use_case", draft, "draft")
check("a published entry taken back to draft leaves the public", s == 200 and uc_list(None, draft) is None, f"{s} {b}")
s, b = stage(ann, "use_case", draft, "proposed")
check("proposed again, it is public again", uc_list(None, draft) is not None)
s, b = stage(adi, "use_case", vic, "endorsed")
check("endorsing publishes the latest version", s == 200 and uc_list(None, vic) == {
      "title": f"Admin on top {RUN}", "version_no": 5, "published_version_no": 5}, f"{s} {b} {uc_list(None, vic)}")
s, b = publish(adi, "use_case", vic, False)
check("an endorsed entry cannot be unpublished", s == 400 and "endorsed" in str(b), f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"Rejected unseen {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic"})
unseen = b["id"]
stage(adi, "use_case", unseen, "rejected", reason="Spam.")
check("a rejected entry never published stays hidden", uc_list(None, unseen) is None)
stage(adi, "use_case", draft, "rejected", reason="Covered elsewhere.")
row = uc_list(None, draft, "stage,stage_reason")
check("a rejected entry that was published stays public", row == {"stage": "rejected",
                                                                 "stage_reason": "Covered elsewhere."}, row)

# 7. What links entries is pinned too: picks, and a proposal's rows.
s, b = call("POST", "/rest/v1/rpc/add_proposal", headers=VISITOR,
            body={"p_name": f"Prop {RUN}", "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic",
                  "p_has_schema": True, "p_rows": [{"name": "Old row", "kind": "record_type", "standing": "adds"}]})
assert s == 200, (s, b)
prop, pkey = b["id"], b["edit_key"]
publish(adi, "proposal", prop)
row_id = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=rows")["rows"][0]["id"]
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"Picker {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic",
                  "p_proposal_ids": [prop], "p_row_ids": [row_id]})
picker, ukey = b["id"], b["edit_key"]
row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=use_cases")
check("an unpublished use case's picks are not shown to visitors", row == {"use_cases": []}, row)
publish(adi, "use_case", picker)
row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=use_cases,rows")
check("published, the proposal lists it, and its row does",
      row and [u["id"] for u in row["use_cases"]] == [picker] and [u["id"] for u in row["rows"][0]["use_cases"]] == [picker],
      row)
s, b = edit_uc(None, picker, f"Picker {RUN}", key=ukey, proposals=[], rows=[])
check("its author drops the pick", s == 200 and b["version_no"] == 2, f"{s} {b}")
row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=use_cases")
check("visitors still see the published pick under the proposal", row and [u["id"] for u in row["use_cases"]] == [picker], row)
row = uc_list(None, picker, "proposals")
check("and on the use case", row and [e["id"] for e in row["proposals"]] == [prop]
      and [r["name"] for r in row["proposals"][0]["rows"]] == ["Old row"], row)
row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=use_cases", token=bob)
check("members see the pick dropped", row == {"use_cases": []}, row)
s, b = edit_prop(None, prop, f"Renamed prop {RUN}", [{"id": row_id, "name": "New row", "kind": "record_type",
                                                    "standing": "adds"}], key=pkey)
check("the proposal's author renames it and its row", s == 200, f"{s} {b}")
row = uc_list(None, picker, "proposals")
check("visitors see the published names under the use case", row and row["proposals"][0]["name"] == f"Prop {RUN}"
      and row["proposals"][0]["rows"][0]["name"] == "Old row", row)
row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=name,rows", token=bob)
check("members see the new ones", row and row["name"] == f"Renamed prop {RUN}" and row["rows"][0]["name"] == "New row", row)

# 8. An entry added without a version kept (the map's) can still be published, and edited after.
s, b = call("GET", f"/rest/v1/use_cases_shown?select=id,title&{MAP}&limit=1", token=bob)
mapped, mapped_title = b[0]["id"], b[0]["title"]
s, b = publish(adi, "use_case", mapped)
check("an admin publishes a map use case", s == 200, f"{s} {b}")
call("POST", "/rest/v1/rpc/assign_entry_owner", token=adi, body={"p_kind": "use_case", "p_id": mapped, "p_member": ann_id})
s, b = edit_uc(ann, mapped, f"Ann's rewrite {RUN}")
check("its new owner edits it", s == 200, f"{s} {b}")
row = uc_list(None, mapped, "title")
check("visitors see it as it was published", row == {"title": mapped_title}, row)

# 9. What the page learns about the visitor.
check("the page learns a visitor is neither member nor admin",
      call("POST", "/rest/v1/rpc/entries_viewer", body={}) == (200, {"member": False, "admin": False}))
check("that a member is one", call("POST", "/rest/v1/rpc/entries_viewer", token=bob, body={}) == (200, {"member": True, "admin": False}))
check("and that an admin is both", call("POST", "/rest/v1/rpc/entries_viewer", token=adi, body={}) == (200, {"member": True, "admin": True}))

summary()
