"""REST checks of the entry lifecycle (20261214120000_entry_lifecycle.sql) on the local Supabase stack.

Env: API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL. Expects a freshly reset database (the 94 imported map
use cases are proposed); creates fresh accounts.
"""
import os
import uuid

from lib import RUN, VISITOR, account, call, check, summary

MAP = "author_name=eq.MIRA%20adoption%20map"


def count(path, token=None):
    s, b = call("GET", path, token=token, headers={"Prefer": "count=exact"})
    assert s == 200, (s, b)
    return len(b)


def stage(token, uc, to, **kw):
    body = {"p_kind": "use_case", "p_id": uc, "p_stage": to}
    body.update({f"p_{k}": v for k, v in kw.items()})
    return call("POST", "/rest/v1/rpc/set_entry_stage", token=token, headers=VISITOR, body=body)


def sponsor(token, uc, on=True):
    return call("POST", "/rest/v1/rpc/sponsor_entry", token=token, body={"p_kind": "use_case", "p_id": uc, "p_on": on})


def one(path, token=None):
    s, b = call("GET", path, token=token)
    return b[0] if s == 200 and b else None


ann_id, ann = account("ann")          # a member who writes drafts
bob_id, bob = account("bob")          # another member
adi_id, adi = account("adi", admin=True)
nora_id, nora = account("nora", member=False)   # signed in, not a member

def shown_for(kind, keys, query=""):
    """The list a browser without an account reads, with the entries whose edit keys it holds."""
    s, b = call("POST", f"/rest/v1/rpc/{kind}_shown_for?select=id{query}", body={"p_keys": keys})
    assert s == 200, (s, b)
    return [r["id"] for r in b]


# 1. The imported map use cases and proposals are proposed: members see them, visitors do not.
n_map = count(f"/rest/v1/use_cases?select=id&{MAP}", token=adi)
check("the map's use cases are imported", n_map == 94, n_map)
check("members see them all", count(f"/rest/v1/use_cases_shown?select=id&{MAP}", token=bob) == 94
      and count("/rest/v1/use_case_map?select=id&stage=eq.proposed", token=bob) >= 94)
check("visitors see none of them", count(f"/rest/v1/use_cases_shown?select=id&{MAP}") == 0
      and count("/rest/v1/use_case_map?select=id&stage=eq.proposed") == 0)
check("nor do signed-in non-members", count(f"/rest/v1/use_cases_shown?select=id&{MAP}", token=nora) == 0)
check("admins see them", count(f"/rest/v1/use_cases_shown?select=id&{MAP}", token=adi) == 94)
check("visitors see the endorsed use cases", count("/rest/v1/use_cases_shown?select=id&stage=eq.endorsed") == 5)
check("the map's tool coverage came in as proposed proposals holding a tool, published for everyone",
      count(f"/rest/v1/proposals_shown?select=id&has_tool=is.true&stage=eq.proposed&{MAP}", token=bob) == 11
      and count(f"/rest/v1/proposals_shown?select=id&published_version_no=eq.1&{MAP}") == 11)
row = one(f"/rest/v1/proposals_shown?select=use_cases&{MAP}&limit=1")
check("visitors see the tools without the internal use cases they serve", row == {"use_cases": []}, row)
row = one("/rest/v1/use_case_map?select=tools_now,covered,gap&title=eq.Curate%20a%20collection%20of%20links", token=bob)
check("a use case a tool serves counts it and is covered", row == {"tools_now": 1, "covered": True, "gap": False}, row)
row = one("/rest/v1/process_status?select=tools_now&name=eq.MIRA%20commons")
check("processes count the tools that serve them", row and row["tools_now"] == 3, row)
row = one(f"/rest/v1/use_cases_shown?select=sponsor_count,stage&{MAP}&limit=1", token=bob)
check("the lists show the stage and the sponsors", row == {"sponsor_count": 0, "stage": "proposed"}, row)

# 2. A member's own draft: theirs and the admins' only.
s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=representation"},
            body={"title": f"Ann's draft {RUN}", "author_name": "Ann", "goal": "Goal", "gap": "Gap", "stage": "draft"})
check("a member adds a draft directly", s == 201 and b[0]["stage"] == "draft", f"{s} {b}")
draft = b[0]["id"] if s == 201 else None
check("its owner sees it", count(f"/rest/v1/use_cases_shown?id=eq.{draft}", token=ann) == 1)
check("admins see it", count(f"/rest/v1/use_cases_shown?id=eq.{draft}", token=adi) == 1)
check("other members do not", count(f"/rest/v1/use_cases_shown?id=eq.{draft}", token=bob) == 0
      and count(f"/rest/v1/use_cases?id=eq.{draft}", token=bob) == 0)
check("visitors do not", count(f"/rest/v1/use_cases_shown?id=eq.{draft}") == 0)
s, b = call("POST", "/rest/v1/rpc/set_entry_support", headers=VISITOR,
            body={"p_voter": str(uuid.uuid4()), "p_on": True, "p_use_case_id": draft})
check("visitors cannot give it a thumbs up", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/add_entry_comment", headers=VISITOR,
            body={"p_body": "Hello", "p_author_name": "Vic", "p_use_case_id": draft})
check("nor comment on it", s == 400, f"{s} {b}")
check("its owner is not listed to visitors", count(f"/rest/v1/entries_by_members?id=eq.{draft}") == 0)
s, b = sponsor(bob, draft)
check("a member who cannot see it cannot sponsor it", s == 400, f"{s} {b}")
s, b = sponsor(adi, draft)
check("not even an admin sponsors a draft", s == 400 and "proposed" in str(b), f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{draft}", token=bob, headers={"Prefer": "return=representation"},
            body={"level": "Use case"})
check("other members cannot change its map columns", s == 200 and b == [], f"{s} {b}")
s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=minimal"},
            body={"title": f"Ann's shared draft {RUN}", "author_name": "Ann", "stage": "draft", "shared_with_members": True})
check("drafts cannot be shared any more", s == 400, f"{s} {b}")

# 3. Moving it, and sponsoring it once proposed.
v_before = one(f"/rest/v1/use_cases_shown?id=eq.{draft}&select=version_no", token=ann)["version_no"]
s, b = stage(bob, draft, "proposed")
check("another member cannot propose it", s == 400, f"{s} {b}")
s, b = stage(ann, draft, "proposed")
check("its owner proposes it", s == 200 and b == {"id": draft, "stage": "proposed", "from": "draft", "in_core": None}, f"{s} {b}")
row = one(f"/rest/v1/use_cases_shown?id=eq.{draft}&select=stage,version_no", token=bob)
check("members see it now, as proposed", row and row["stage"] == "proposed", row)
check("moving it made no version", row and row["version_no"] == v_before, row)
check("visitors and non-members still do not", count(f"/rest/v1/use_cases_shown?id=eq.{draft}") == 0
      and count(f"/rest/v1/use_cases_shown?id=eq.{draft}", token=nora) == 0)
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{draft}", token=bob, headers={"Prefer": "return=representation"},
            body={"level": "Use case"})
check("members change the map columns of a proposed use case", s == 200 and len(b) == 1, f"{s} {b}")
s, b = sponsor(ann, draft)
check("its owner cannot sponsor it", s == 400 and "own" in str(b), f"{s} {b}")
s, b = sponsor(nora, draft)
check("a non-member cannot sponsor it", s == 400, f"{s} {b}")
s, b = sponsor(bob, draft)
check("a member sponsors it", s == 200 and b["sponsor_count"] == 1, f"{s} {b}")
s, b = sponsor(adi, draft)
check("a second member sponsors it", s == 200 and b["sponsor_count"] == 2, f"{s} {b}")
s, b = call("GET", f"/rest/v1/entry_sponsors?use_case_id=eq.{draft}&select=member_id", token=bob)
check("members see who sponsors it", s == 200 and {r["member_id"] for r in b} == {adi_id, bob_id}, f"{s} {b}")
row = one(f"/rest/v1/use_cases_shown?id=eq.{draft}&select=sponsor_count", token=bob)
check("the list counts its sponsors", row == {"sponsor_count": 2}, row)
s, b = sponsor(bob, draft, False)
check("and stop sponsoring it", s == 200 and b["sponsor_count"] == 1, f"{s} {b}")
s, b = stage(ann, draft, "endorsed")
check("its owner cannot endorse it", s == 400 and "Only admins" in str(b), f"{s} {b}")
s, b = stage(adi, draft, "endorsed")
check("an admin endorses it", s == 200, f"{s} {b}")
row = one(f"/rest/v1/use_case_map?id=eq.{draft}&select=stage")
check("visitors see it now, as endorsed", row == {"stage": "endorsed"}, row)
s, b = sponsor(bob, draft)
check("an endorsed use case cannot be sponsored", s == 400, f"{s} {b}")
s, b = stage(ann, draft, "draft")
check("its owner cannot take an endorsed use case back to draft", s == 400, f"{s} {b}")
s, b = call("GET", f"/rest/v1/entry_stage_changes?use_case_id=eq.{draft}&select=from_stage,to_stage,changed_by&order=changed_at",
            token=bob)
check("members read the moves, and who made them",
      s == 200 and [(r["from_stage"], r["to_stage"], r["changed_by"]) for r in b]
      == [("draft", "proposed", ann_id), ("proposed", "endorsed", adi_id)], f"{s} {b}")
s, b = call("GET", f"/rest/v1/entry_stage_changes?use_case_id=eq.{draft}")
check("visitors do not", s in (401, 403) or b == [], f"{s} {b}")

# 4. A visitor's entry: members see it, and so does the browser that holds its edit key. Rejected and
# duplicate entries stay with members.
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"Visitor's idea {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic"})
vic, vic_key = b["id"], b["edit_key"]
check("a visitor's use case is proposed at once", one(f"/rest/v1/use_cases_shown?id=eq.{vic}&select=stage", token=bob) == {"stage": "proposed"})
check("visitors do not see it in the list", count(f"/rest/v1/use_cases_shown?id=eq.{vic}") == 0)
check("the browser holding its key does", shown_for("use_cases", [vic_key], f"&id=eq.{vic}") == [vic])
check("another key shows nothing", shown_for("use_cases", ["not-the-key"], f"&id=eq.{vic}") == []
      and shown_for("use_cases", [], f"&id=eq.{vic}") == [])
check("a key does not show other proposed entries", shown_for("use_cases", [vic_key], "&stage=eq.proposed") == [vic])
check("a malformed list of keys counts as none", shown_for("use_cases", {"k": vic_key}, f"&id=eq.{vic}") == [])
s, b = call("POST", "/rest/v1/rpc/add_entry_comment", token=bob,
            body={"p_body": "Interesting", "p_author_name": "Bob", "p_use_case_id": vic})
check("a member comments on it", s == 200, f"{s} {b}")
check("the browser holding its key reads the comments", len(shown_for("comments", [vic_key], f"&use_case_id=eq.{vic}")) == 1
      and count(f"/rest/v1/comments_shown?use_case_id=eq.{vic}") == 0)
s, b = stage(None, vic, "draft", edit_key=vic_key)
check("its key alone cannot take it back to draft", s == 400, f"{s} {b}")
s, b = stage(None, vic, "rejected", edit_key=vic_key, reason="I changed my mind")
check("its key cannot reject it", s == 400, f"{s} {b}")
s, b = stage(adi, vic, "rejected")
check("rejecting needs a reason", s == 400 and "Reason" in str(b), f"{s} {b}")
s, b = stage(adi, vic, "rejected", reason="Out of scope for MIRA.")
row = one(f"/rest/v1/use_cases_shown?id=eq.{vic}&select=stage,stage_reason", token=bob)
check("an admin rejects it with a reason; members see both",
      s == 200 and row == {"stage": "rejected", "stage_reason": "Out of scope for MIRA."}, f"{s} {b} {row}")
check("visitors do not see a rejected entry", count(f"/rest/v1/use_cases_shown?id=eq.{vic}") == 0)
check("its browser still does", shown_for("use_cases", [vic_key], f"&id=eq.{vic}") == [vic])
s, b = stage(adi, vic, "duplicate")
check("a duplicate needs its original", s == 400, f"{s} {b}")
s, b = stage(adi, vic, "duplicate", duplicate_of=vic)
check("a use case cannot duplicate itself", s == 400, f"{s} {b}")
s, b = stage(adi, vic, "duplicate", duplicate_of=draft)
row = one(f"/rest/v1/use_cases_shown?id=eq.{vic}&select=stage,duplicate_of,stage_reason", token=bob)
check("an admin marks it a duplicate", s == 200 and row == {"stage": "duplicate", "duplicate_of": draft, "stage_reason": None},
      f"{s} {b} {row}")
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"Another idea {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic"})
s, b = stage(adi, b["id"], "duplicate", duplicate_of=vic)
check("nor duplicate a duplicate", s == 400, f"{s} {b}")

# 5. Direct writes cannot skip the lifecycle.
s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=minimal"},
            body={"title": f"Straight to endorsed {RUN}", "author_name": "Ann", "stage": "endorsed"})
check("a member cannot add a use case already endorsed", s == 400, f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{draft}", token=ann, body={"stage": "endorsed"})
check("nor change a stage directly", s in (401, 403), f"{s} {b}")

# 6. Lists that name use cases leave out the drafts a visitor cannot see.
s, b = call("POST", "/rest/v1/rpc/add_proposal", headers=VISITOR,
            body={"p_name": f"Proposal {RUN}", "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic",
                  "p_has_convention": True})
ext = b["id"]
s, b = call("POST", "/rest/v1/rpc/add_use_case", token=ann, headers=VISITOR,
            body={"p_title": f"Needs the proposal {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Ann",
                  "p_proposal_ids": [ext]})
needs = b["id"]
s, b = stage(ann, needs, "draft")
check("its owner takes a proposal back to draft", s == 200, f"{s} {b}")
row = one(f"/rest/v1/proposals_shown?id=eq.{ext}&select=use_cases", token=bob)
check("other members do not see the draft under the proposal", row == {"use_cases": []}, row)
row = one(f"/rest/v1/proposals_shown?id=eq.{ext}&select=use_cases", token=ann)
check("its owner does", row and [u["id"] for u in row["use_cases"]] == [needs], row)
s, b = call("POST", "/rest/v1/use_case_composed_of", token=ann, headers={"Prefer": "return=minimal"},
            body={"use_case_id": draft, "composed_of_id": needs, "position": 1})
check("a member puts the draft under an endorsed use case", s == 201, f"{s} {b}")
row = one(f"/rest/v1/use_case_map?id=eq.{draft}&select=composed_of")
check("visitors do not see it among the parts", row == {"composed_of": []}, row)
row = one(f"/rest/v1/use_case_map?id=eq.{draft}&select=composed_of", token=ann)
check("its owner does", row == {"composed_of": [needs]}, row)

# 7. Hiding still hides, whatever the stage.
call("POST", "/rest/v1/rpc/set_entry_hidden", token=adi, body={"p_kind": "use_case", "p_id": draft, "p_hidden": True})
check("a hidden endorsed use case leaves the lists", count(f"/rest/v1/use_case_map?id=eq.{draft}") == 0
      and count(f"/rest/v1/use_cases_shown?id=eq.{draft}", token=adi) == 0)
check("admins still read it from the table", count(f"/rest/v1/use_cases?id=eq.{draft}", token=adi) == 1)

# 8. Proposals have the same lifecycle; endorsing one with a schema says core or extension.
def pstage(token, p, to, **kw):
    body = {"p_kind": "proposal", "p_id": p, "p_stage": to}
    body.update({f"p_{k}": v for k, v in kw.items()})
    return call("POST", "/rest/v1/rpc/set_entry_stage", token=token, headers=VISITOR, body=body)


s, b = call("POST", "/rest/v1/rpc/add_proposal", headers=VISITOR,
            body={"p_name": f"Nothing ticked {RUN}", "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic"})
check("a proposal must say what it holds", s == 400 and "schema, a tool, a convention" in str(b), f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/add_proposal", token=ann, headers=VISITOR,
            body={"p_name": f"Frames {RUN}", "p_purpose": "Group records", "p_status": "experimenting",
                  "p_author_name": "Ann", "p_has_schema": True, "p_has_tool": True, "p_written_as": "LinkML",
                  "p_repository": "https://github.com/example/frames", "p_branch": "frames",
                  "p_rows": [{"name": "Frame", "kind": "record_type", "standing": "adds"}]})
check("a member adds a proposal with a schema and a tool", s == 200, f"{s} {b}")
frames = b["id"]
row = one(f"/rest/v1/proposals_shown?id=eq.{frames}&select=stage,has_schema,has_tool,branch,in_core,tool", token=bob)
check("members see it proposed, with its schema's details",
      row == {"stage": "proposed", "has_schema": True, "has_tool": True, "branch": "frames", "in_core": None, "tool": None}, row)
s, b = call("GET", "/rest/v1/tools?select=id&limit=1", token=bob)
tool = b[0]["id"]
s, b = call("PATCH", f"/rest/v1/proposals?id=eq.{frames}", headers={"Prefer": "return=representation"},
            body={"tool_id": tool})
check("visitors cannot name its tool", s in (401, 403) or b == [], f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/proposals?id=eq.{frames}", token=bob, headers={"Prefer": "return=representation"},
            body={"tool_id": tool, "helps_role": ["Author"]})
row = one(f"/rest/v1/proposals_shown?id=eq.{frames}&select=tool", token=bob)
check("a member names the map's tool", s == 200 and row["tool"]["id"] == tool, f"{s} {b} {row}")
s, b = call("PATCH", f"/rest/v1/proposals?id=eq.{frames}", token=bob, body={"name": "Renamed"})
check("but not its name", s in (401, 403), f"{s} {b}")
s, b = pstage(ann, frames, "draft")
check("its owner takes it back to draft", s == 200, f"{s} {b}")
check("visitors no longer see it", count(f"/rest/v1/proposals_shown?id=eq.{frames}") == 0)
s, b = call("POST", "/rest/v1/rpc/sponsor_entry", token=bob, body={"p_kind": "proposal", "p_id": frames, "p_on": True})
check("a member who cannot see a draft proposal cannot sponsor it", s == 400, f"{s} {b}")
s, b = pstage(ann, frames, "proposed")
s, b = call("POST", "/rest/v1/rpc/sponsor_entry", token=bob, body={"p_kind": "proposal", "p_id": frames, "p_on": True})
check("proposed again, another member sponsors it", s == 200 and b["sponsor_count"] == 1, f"{s} {b}")
s, b = pstage(adi, frames, "endorsed")
check("endorsing a proposal with a schema needs core or extension", s == 400 and "core" in str(b), f"{s} {b}")
s, b = pstage(adi, frames, "endorsed", in_core=False)
row = one(f"/rest/v1/proposals_shown?id=eq.{frames}&select=stage,in_core")
check("an admin endorses it as an extension", s == 200 and row == {"stage": "endorsed", "in_core": False}, f"{s} {b} {row}")
s, b = call("GET", f"/rest/v1/entry_stage_changes?proposal_id=eq.{frames}&select=to_stage,in_core&order=changed_at", token=bob)
check("members read its moves", s == 200 and [(r["to_stage"], r["in_core"]) for r in b]
      == [("draft", None), ("proposed", None), ("endorsed", False)], f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/add_proposal", headers=VISITOR,
            body={"p_name": f"A convention {RUN}", "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic",
                  "p_has_convention": True})
s, b = pstage(adi, b["id"], "endorsed", in_core=True)
check("a proposal without a schema is endorsed without core or extension", s == 400, f"{s} {b}")


def page(token, kind, id_, url):
    return call("POST", "/rest/v1/rpc/set_entry_page", token=token, body={"p_kind": kind, "p_id": id_, "p_page_url": url})


s, b = stage(adi, needs, "endorsed", page_url="/use-cases/frames/")
check("endorsing no longer names a page", s in (400, 404) and "page" in str(b).lower(), f"{s} {b}")
s, b = page(ann, "use_case", needs, "/use-cases/frames/")
check("a member cannot name an entry's page", s == 400 and "admins" in str(b), f"{s} {b}")
s, b = call("PATCH", f"/rest/v1/use_cases?id=eq.{needs}", token=ann, body={"page_url": "/x/"})
check("nor set it directly", s in (401, 403), f"{s} {b}")
s, b = page(adi, "use_case", needs, "/use-cases/frames/")
row = one(f"/rest/v1/use_cases_shown?id=eq.{needs}&select=stage,page_url", token=ann)
check("an admin names a page for a use case at any stage", s == 200 and row["page_url"] == "/use-cases/frames/"
      and row["stage"] != "endorsed", f"{s} {b} {row}")
s, b = page(adi, "proposal", frames, "/use-cases/frames/")
row = one(f"/rest/v1/proposals_shown?id=eq.{frames}&select=page_url")
check("a proposal can have the same page as a use case", s == 200 and row["page_url"] == "/use-cases/frames/", f"{s} {b} {row}")
row = one("/rest/v1/proposals_shown?select=use_cases&page_url=eq./use-cases/meta-discourse/")
check("a proposal lists its use cases with their pages",
      [u["page_url"] for u in row["use_cases"]] == ["/use-cases/meta-discourse/"], row)
row = one("/rest/v1/use_cases_shown?select=proposals&page_url=eq./use-cases/meta-discourse/")
check("a use case lists its proposals with their pages",
      [e["page_url"] for e in row["proposals"]] == ["/use-cases/meta-discourse/"], row)
s, b = page(adi, "proposal", frames, "javascript:alert(1)")
check("a page is a site path or an https:// address", s == 400 and "Page" in str(b), f"{s} {b}")
s, b = page(adi, "proposal", frames, "//elsewhere.example/x")
check("a page path cannot lead to another site", s == 400 and "Page" in str(b), f"{s} {b}")
s, b = page(adi, "proposal", frames, None)
row = one(f"/rest/v1/proposals_shown?id=eq.{frames}&select=page_url")
check("an admin clears a page", s == 200 and row["page_url"] is None, f"{s} {b} {row}")

# The pages under /use-cases/ and the seeded entries agree: each folder is the page of an endorsed use case
# and of the proposals that cover it, and every seeded page exists.
s, ucs = call("GET", "/rest/v1/use_cases_shown?select=title,page_url,stage,proposals&page_url=not.is.null&author_name=eq.MIRA")
s2, props = call("GET", "/rest/v1/proposals_shown?select=name,page_url&page_url=not.is.null&author_name=eq.MIRA")
site = os.environ.get("LANDING_PAGE", os.getcwd())
if os.path.isdir(os.path.join(site, "use-cases")):
    folders = {f"/use-cases/{d}/" for d in os.listdir(os.path.join(site, "use-cases"))
               if os.path.isfile(os.path.join(site, "use-cases", d, "index.html"))}
    pages = {u["page_url"] for u in ucs}
    check("every page under /use-cases/ is a seeded use case's page", folders <= pages, sorted(folders - pages))
    missing = [u for u in pages | {e["page_url"] for e in props}
               if not os.path.isfile(os.path.join(site, u.strip("/"), "index.html") if u.endswith("/") else os.path.join(site, u.strip("/")))]
    check("every seeded page exists on the site", not missing, missing)
else:
    print(f"  (skipped the /use-cases/ folder check: no use-cases/ under {site})")
check("the seeded use cases with a page are endorsed", ucs and all(u["stage"] == "endorsed" for u in ucs), ucs)
check("each seeded proposal has the page of the use case it covers",
      len(props) == 5 and all(any(e["name"] == p["name"] and e["page_url"] == u["page_url"] for u in ucs for e in u["proposals"])
                             for p in props), props)

# 9. Parts: no loops, and coverage rolls up by composition type.
def uc(title, comp=None):
    body = {"title": f"{title} {RUN}", "author_name": "Ann", "stage": "draft"}
    if comp:
        body["composition_type"] = comp
    s, b = call("POST", "/rest/v1/use_cases", token=ann, headers={"Prefer": "return=representation"}, body=body)
    assert s == 201, (s, b)
    return b[0]["id"]


def part(parent, child, pos=1):
    return call("POST", "/rest/v1/use_case_composed_of", token=ann, headers={"Prefer": "return=minimal"},
                body={"use_case_id": parent, "composed_of_id": child, "position": pos})


goal, a1, a2, m = uc("Goal", "Aspects"), uc("Part one"), uc("Part two"), uc("Means goal", "Means")
part(goal, a1, 1); part(goal, a2, 2); part(m, a1, 1); part(m, a2, 2)
s, b = part(a1, goal)
check("a use case cannot become a part of its own part", s == 400 and "itself" in str(b), f"{s} {b}")
s, b = part(a1, a1)
check("nor a part of itself", s == 400, f"{s} {b}")
s, b = call("POST", "/rest/v1/rpc/add_proposal", token=ann, headers=VISITOR,
            body={"p_name": f"Covers part one {RUN}", "p_purpose": "Testing", "p_status": "idea",
                  "p_author_name": "Ann", "p_has_convention": True})
cov = b["id"]
s, b = call("POST", "/rest/v1/rpc/edit_use_case", token=ann, headers=VISITOR,
            body={"p_id": a1, "p_title": f"Part one {RUN}", "p_goal": None, "p_gap": None,
                  "p_author_name": "Ann", "p_proposal_ids": [cov]})
check("its owner picks the proposal for the use case", s == 200, f"{s} {b}")
row = lambda i: one(f"/rest/v1/use_case_map?id=eq.{i}&select=covered,parts,parts_covered,gap", token=ann)
check("a proposal covers its use case", row(a1) == {"covered": True, "parts": 0, "parts_covered": 0, "gap": False}, row(a1))
check("aspects need all their parts", row(goal) == {"covered": False, "parts": 2, "parts_covered": 1, "gap": True}, row(goal))
check("means need any one", row(m) == {"covered": True, "parts": 2, "parts_covered": 1, "gap": False}, row(m))

summary()
