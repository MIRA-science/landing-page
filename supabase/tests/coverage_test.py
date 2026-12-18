"""REST checks of coverage links (20261216140000_coverage_links.sql) on the local Supabase stack.

Env: API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL. Expects a freshly reset database; creates fresh accounts.
"""
from lib import RUN, VISITOR, account, call, check, summary

ann_id, ann = account("ann")
bob_id, bob = account("bob")
adi_id, adi = account("adi", admin=True)


def one(path, token=None):
    s, b = call("GET", path, token=token)
    return b[0] if s == 200 and b else None


def periods(prop, uc):
    s, b = call("GET", f"/rest/v1/coverage_links?proposal_id=eq.{prop}&use_case_id=eq.{uc}"
                       "&select=proposal_from,proposal_to,use_case_from,use_case_to,closed,row_ids&order=created_at",
                token=adi)
    assert s == 200, (s, b)
    return b


def links_of_uc(uc, token=None):
    row = one(f"/rest/v1/use_cases_shown?id=eq.{uc}&select=proposals", token)
    return None if row is None else [(e["id"], e["status"], [r["name"] for r in e["rows"]]) for e in row["proposals"]]


def links_of_prop(prop, token=None):
    row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=use_cases", token)
    return None if row is None else [(u["id"], u["status"]) for u in row["use_cases"]]


def publish(kind, id_):
    s, b = call("POST", "/rest/v1/rpc/set_entry_published", token=adi, body={"p_kind": kind, "p_id": id_, "p_published": True})
    assert s == 200, (s, b)


def edit_uc(id_, title, key, proposals, rows=None):
    body = {"p_id": id_, "p_title": title, "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic",
            "p_proposal_ids": proposals, "p_edit_key": key}
    if rows is not None:
        body["p_row_ids"] = rows
    return call("POST", "/rest/v1/rpc/edit_use_case", headers=VISITOR, body=body)


def edit_prop(id_, name, rows, key):
    return call("POST", "/rest/v1/rpc/edit_proposal", headers=VISITOR,
                body={"p_id": id_, "p_name": name, "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic",
                      "p_has_schema": True, "p_rows": rows, "p_edit_key": key})


def cov(fn, prop, uc, key=None, token=None):
    return call("POST", f"/rest/v1/rpc/{fn}", token=token, headers=VISITOR,
                body={"p_proposal_id": prop, "p_use_case_id": uc, "p_edit_key": key})


# 1. The seeded links became periods.
row = one("/rest/v1/use_cases_shown?select=id,proposals&page_url=eq./use-cases/meta-discourse/")
check("a seeded link shows to visitors, confirmed", row and [e["status"] for e in row["proposals"]] == ["confirmed"], row)
seeded = periods(row["proposals"][0]["id"], row["id"])
check("as one open period from version 1", seeded == [{"proposal_from": 1, "proposal_to": 1, "use_case_from": 1,
                                                       "use_case_to": 1, "closed": None, "row_ids": seeded[0]["row_ids"]}],
      seeded)
s, b = call("GET", "/rest/v1/coverage_links?select=id&limit=1")
check("visitors do not read the periods", s in (401, 403) or b == [], f"{s} {b}")

# 2. A use case picks a proposal and two of its rows.
s, b = call("POST", "/rest/v1/rpc/add_proposal", headers=VISITOR,
            body={"p_name": f"Prop {RUN}", "p_purpose": "Testing", "p_status": "idea", "p_author_name": "Vic",
                  "p_has_schema": True, "p_rows": [{"name": "R1", "kind": "record_type", "standing": "adds"},
                                                   {"name": "R2", "kind": "record_type", "standing": "adds"}]})
assert s == 200, (s, b)
prop, pkey = b["id"], b["edit_key"]
r1, r2 = [r["id"] for r in one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=rows", bob)["rows"]]
s, b = call("POST", "/rest/v1/rpc/add_use_case", headers=VISITOR,
            body={"p_title": f"UC {RUN}", "p_goal": "Goal", "p_gap": "Gap", "p_author_name": "Vic",
                  "p_proposal_ids": [prop], "p_row_ids": [r1]})
assert s == 200, (s, b)
uc, ukey = b["id"], b["edit_key"]
check("picking opens a period at both sides' versions",
      periods(prop, uc) == [{"proposal_from": 1, "proposal_to": 1, "use_case_from": 1, "use_case_to": 1,
                             "closed": None, "row_ids": [r1]}], periods(prop, uc))
check("members see it confirmed", links_of_uc(uc, bob) == [(prop, "confirmed", ["R1"])], links_of_uc(uc, bob))
check("visitors see neither side yet", links_of_uc(uc) is None and links_of_prop(prop) is None)
publish("proposal", prop)
publish("use_case", uc)
check("published, visitors see the link from both sides", links_of_uc(uc) == [(prop, "confirmed", ["R1"])]
      and links_of_prop(prop) == [(uc, "confirmed")], (links_of_uc(uc), links_of_prop(prop)))

# 3. The proposal changes: the link is unconfirmed for members, still confirmed for visitors.
s, b = edit_prop(prop, f"Prop renamed {RUN}", [{"id": r1, "name": "R1", "kind": "record_type", "standing": "adds"},
                                               {"id": r2, "name": "R2", "kind": "record_type", "standing": "adds"}], pkey)
check("its author edits the proposal", s == 200 and b["version_no"] == 2, f"{s} {b}")
check("saving a proposal does not confirm its links", links_of_uc(uc, bob) == [(prop, "unconfirmed", ["R1"])],
      links_of_uc(uc, bob))
check("visitors, who see the published versions, still see it confirmed", links_of_uc(uc) == [(prop, "confirmed", ["R1"])],
      links_of_uc(uc))
s, b = cov("confirm_coverage", prop, uc)
check("a stranger cannot confirm it", s == 400 and "cannot" in str(b), f"{s} {b}")
s, b = cov("confirm_coverage", prop, uc, key=pkey)
check("the proposal's author confirms it", s == 200 and b["proposal_version"] == 2, f"{s} {b}")
check("members see it confirmed again", links_of_uc(uc, bob) == [(prop, "confirmed", ["R1"])], links_of_uc(uc, bob))
edit_prop(prop, f"Prop again {RUN}", [{"id": r1, "name": "R1", "kind": "record_type", "standing": "adds"},
                                      {"id": r2, "name": "R2", "kind": "record_type", "standing": "adds"}], pkey)
s, b = cov("confirm_coverage", prop, uc, key=ukey)
check("so can the use case's author", s == 200 and b["proposal_version"] == 3
      and links_of_uc(uc, bob) == [(prop, "confirmed", ["R1"])], f"{s} {b}")
edit_prop(prop, f"Prop thrice {RUN}", [{"id": r1, "name": "R1", "kind": "record_type", "standing": "adds"},
                                       {"id": r2, "name": "R2", "kind": "record_type", "standing": "adds"}], pkey)
s, b = edit_uc(uc, f"UC retitled {RUN}", ukey, [prop], [r1])
check("saving the use case confirms its links", s == 200 and links_of_uc(uc, bob) == [(prop, "confirmed", ["R1"])]
      and periods(prop, uc)[-1]["proposal_to"] == 4, (s, b, periods(prop, uc)))

# 4. The use case picks another row: a new period; visitors keep the published one.
s, b = edit_uc(uc, f"UC retitled {RUN}", ukey, [prop], [r1, r2])
p = periods(prop, uc)
check("changing the rows supersedes the period", s == 200 and [x["closed"] for x in p] == ["superseded", None]
      and p[1]["row_ids"] == sorted([r1, r2]) and p[1]["use_case_from"] == b["version_no"], (s, b, p))
check("members see both rows", links_of_uc(uc, bob) == [(prop, "confirmed", ["R1", "R2"])], links_of_uc(uc, bob))
check("visitors still see the published link, with one row", links_of_uc(uc) == [(prop, "confirmed", ["R1"])],
      links_of_uc(uc))

# 5. Ending a link.
s, b = edit_uc(uc, f"UC retitled {RUN}", ukey, [], [])
p = periods(prop, uc)
check("unpicking the proposal ends the link", s == 200 and p[-1]["closed"] == "ended", (s, b, p))
check("members no longer see it", links_of_uc(uc, bob) == [] and links_of_prop(prop, bob) == [],
      (links_of_uc(uc, bob), links_of_prop(prop, bob)))
check("visitors still do, until the use case's new version is published", links_of_uc(uc) == [(prop, "confirmed", ["R1"])],
      links_of_uc(uc))
publish("use_case", uc)
check("then they do not", links_of_uc(uc) == [], links_of_uc(uc))
s, b = edit_uc(uc, f"UC retitled {RUN}", ukey, [prop], [r1])
check("picking it again opens a new period", s == 200 and [x["closed"] for x in periods(prop, uc)][-1] is None
      and links_of_uc(uc, bob) == [(prop, "confirmed", ["R1"])], periods(prop, uc))
s, b = cov("end_coverage", prop, uc, key=pkey)
check("the proposal's author ends it", s == 200 and periods(prop, uc)[-1]["closed"] == "ended"
      and links_of_uc(uc, bob) == [], (s, b, periods(prop, uc)))
s, b = cov("end_coverage", prop, uc, key=pkey)
check("a link that is not there cannot be ended", s == 400, f"{s} {b}")

# 6. A row the proposal drops leaves the use cases that picked it.
VISITOR = {"x-forwarded-for": f"203.0.113.{int(RUN) % 250}"}   # a second network: the first has used its writes
edit_uc(uc, f"UC retitled {RUN}", ukey, [prop], [r1, r2])
s, b = edit_prop(prop, f"Prop thrice {RUN}", [{"id": r1, "name": "R1", "kind": "record_type", "standing": "adds"}], pkey)
p = periods(prop, uc)
check("dropping a row supersedes the period, without it", s == 200 and p[-1]["closed"] is None and p[-1]["row_ids"] == [r1]
      and p[-2]["closed"] == "superseded", (s, b, p))
row = one(f"/rest/v1/proposals_shown?id=eq.{prop}&select=rows", bob)
check("the row no longer lists the use case, nor exists", row and [r["name"] for r in row["rows"]] == ["R1"], row)

summary()
