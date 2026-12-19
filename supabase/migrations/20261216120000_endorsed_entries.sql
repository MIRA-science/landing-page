-- What MIRA already endorses, as entries of the proposals page: the use cases that have a page on the
-- site, and the proposals behind what the core schema already holds. Entered here rather than through
-- the page, so they start endorsed: the group endorsed them before the page existed.
--
-- - Use cases: the core (the six record types) and the four use cases with a page under /use-cases/
--   (page_url),
--   written from the actor's side (people and agents), as the pages are. The capability side is in
--   the proposals that cover them.
-- - Proposals, each covering one use case: PROV-O, RO-Crate (a convention: endorsed, not in the schema),
--   SIOC, FOAF and DCMI Terms with SourceDocument, a record's text as an entity of its own, and reified
--   relations. Their rows are the terms the use case pages list. The schemas are in the core
--   (in_core true): they live in the schema repository's mira.yaml and MIRA base.
-- - Each entry gets version 1, as the page's functions would give it, and a logged move to endorsed.
-- - Nobody owns them: an admin can assign them (assign_entry_owner).
--
-- The ids are fixed (UUID v5 of https://mira.science/seed/…), so that pages and later migrations can
-- name them.

-- Use cases -------------------------------------------------------------------------------------------

insert into public.use_cases (id, title, goal, gap, author_name, level, stage, page_url, stage_changed_at) values
  ('e9256142-4676-5f30-a3b4-93ddb68d79bb', 'The core: six record types',
   'Record findings and the reasoning around them so that people and agents can follow and reuse them: six kinds of record (Question, Claim, Evidence, Study, Protocol, Request) and the links between them.',
   null, 'MIRA', 'Use case', 'endorsed', '/how-the-schema-works.html', now()),
  ('952eab26-98d4-5504-9d13-505b0c6a590e', 'Experiment structure and data',
   'Show exactly what was done in a study and where its data lives, so that others can check the work or reuse the data.',
   null, 'MIRA', 'Use case', 'endorsed', '/use-cases/experiment-structure/', now()),
  ('fe1d2ff7-5a78-5896-80fb-335bb43ea245', 'Provenance and publication history',
   'Know who posted a finding, where it lives, when it changed, and which publication reported the work behind it; get credit for granular work.',
   null, 'MIRA', 'Use case', 'endorsed', '/use-cases/provenance-publication/', now()),
  ('656e8649-452a-5a0a-9425-67287410e86d', 'Text and data: a record and its text',
   'Write in your own words first and add structure where it helps, without formalizing everything up front and without losing the text.',
   null, 'MIRA', 'Use case', 'endorsed', '/use-cases/text-and-data/', now()),
  ('07ed33dc-6ffe-50bb-8f5a-8cec5c65c8d3', 'Meta-discourse: arguing about links',
   'Support or dispute how two findings are linked, without disputing either finding, and see who made the link.',
   null, 'MIRA', 'Use case', 'endorsed', '/use-cases/meta-discourse/', now());

-- Proposals -------------------------------------------------------------------------------------------

insert into public.proposals (id, name, purpose, status, has_schema, has_tool, has_convention, author_name,
                              stage, stage_changed_at) values
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 'PROV-O for activities and the data they produce',
   'Study and Protocol are PROV-O activities, and Evidence points at the activity behind its data and at the data itself (a PROV-O entity).',
   'in_use', true, false, false, 'MIRA', 'endorsed', now()),
  ('1a8ebd65-6dc4-5516-ac0c-d44934844e98', 'RO-Crate for packaging a study''s data',
   'Package a study''s data, code and their descriptions as an RO-Crate, and point at it from MIRA records. Endorsed, not part of the schema.',
   'in_use', false, false, true, 'MIRA', 'endorsed', now()),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 'SIOC, FOAF and DCMI Terms for who posted what, where and when',
   'Every record is a SIOC item in a container, posted by an account that belongs to an agent, with DCMI Terms dates and title; SourceDocument names the publication that reports evidence.',
   'in_use', true, false, false, 'MIRA', 'endorsed', now()),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', 'A record''s text as an entity of its own',
   'A record''s description points at its text, a SIOC item with its own content and format, rather than holding a string; the text can refer to records and have a structure of its own.',
   'in_use', true, false, false, 'MIRA', 'endorsed', now()),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 'Reified relations',
   'A link between records is itself a record (a RelationInstance, an rdf:Statement), and kinds of link and of record are defined as data, so that records can be about links.',
   'in_use', true, false, false, 'MIRA', 'endorsed', now());

insert into public.proposal_schema (proposal_id, written_as, repository, branch, in_core) values
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 'LinkML', 'https://github.com/MIRA-science/schema', 'main', true),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 'LinkML', 'https://github.com/MIRA-science/schema', 'main', true),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', 'LinkML', 'https://github.com/MIRA-science/schema', 'main', true),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 'LinkML', 'https://github.com/MIRA-science/schema', 'main', true);

insert into public.proposal_rows (proposal_id, sort_order, name, kind, standing, core_term, note) values
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 1, 'Activity (PROV-O)', 'record_type', 'adds', 'Study, Protocol', 'Superclass of Study and Protocol; target of observationOriginActivity'),
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 2, 'Entity (PROV-O)', 'record_type', 'adds', null, 'Target of observationBase'),
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 3, 'used, generated, wasGeneratedBy (PROV-O)', 'link', 'adds', null, 'The inputs and outputs of an activity'),
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 4, 'observationOriginActivity', 'link', 'adds', null, 'Evidence → the activity behind its data'),
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 5, 'observationBase', 'link', 'adds', null, 'Evidence → the data it rests on'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 1, 'Item, Container, has_container (SIOC)', 'record_type', 'adds', null, 'A record, and the collection it belongs to: a lab''s space, a project, a notebook'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 2, 'UserAccount, creator (SIOC, DCMI Terms)', 'link', 'adds', null, 'The account that posted a record'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 3, 'Agent, account, name (FOAF)', 'record_type', 'adds', null, 'The person, group or software behind an account'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 4, 'created, modified, title (DCMI Terms)', 'field', 'adds', null, 'Dates and a short name'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 5, 'SourceDocument', 'record_type', 'adds', null, 'A publication that reports evidence (a schema.org CreativeWork)'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 6, 'sourceDocument, describesActivity', 'link', 'adds', null, 'Evidence → SourceDocument → the activity it describes'),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', 1, 'description (DCMI Terms)', 'link', 'adds', null, 'Record → its text; MIRA expects an Item'),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', 2, 'Item, content, format (SIOC, DCMI Terms)', 'record_type', 'adds', null, 'The text itself, and its media type'),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', 3, 'textRefersToNode (MIRA base)', 'link', 'adds', null, 'A text refers to a record'),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', 4, 'contains, isContainedBy (Pattern ontology)', 'link', 'adds', null, 'The structure of a document'),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 1, 'RelationInstance (MIRA base)', 'record_type', 'adds', null, 'A link, recorded as a record (an rdf:Statement)'),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 2, 'source, destination (MIRA base)', 'link', 'adds', null, 'The two ends of the link'),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 3, 'RelationDef, domain, range (MIRA base)', 'record_type', 'adds', null, 'A kind of link, defined as data'),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 4, 'NodeSchema (MIRA base)', 'record_type', 'adds', null, 'The kind of a record type: what Claim or Evidence are instances of');

insert into public.proposal_links (proposal_id, sort_order, label, url) values
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', 1, 'PROV-O', 'https://www.w3.org/TR/prov-o/'),
  ('1a8ebd65-6dc4-5516-ac0c-d44934844e98', 1, 'RO-Crate', 'https://www.researchobject.org/ro-crate/'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 1, 'SIOC', 'https://rdfs.org/sioc/spec/'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 2, 'FOAF', 'https://xmlns.com/foaf/spec/'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 3, 'DCMI Terms', 'https://www.dublincore.org/specifications/dublin-core/dcmi-terms/'),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', 1, 'RDF reification', 'https://www.w3.org/TR/rdf-schema/#ch_reificationvocab');

-- Which proposal covers which use case.
insert into public.proposal_use_cases (proposal_id, use_case_id) values
  ('4dc9c1e6-be74-5aff-94bb-92907b23b15e', '952eab26-98d4-5504-9d13-505b0c6a590e'),
  ('1a8ebd65-6dc4-5516-ac0c-d44934844e98', '952eab26-98d4-5504-9d13-505b0c6a590e'),
  ('fc8f36f5-8373-50eb-95c4-3b5d0a019aeb', 'fe1d2ff7-5a78-5896-80fb-335bb43ea245'),
  ('9fa7b2b9-2ff6-5f26-9cb7-fb6cfdfd4e97', '656e8649-452a-5a0a-9425-67287410e86d'),
  ('1d295b0c-9d1f-54e6-bd7c-7f9d4a9ea32a', '07ed33dc-6ffe-50bb-8f5a-8cec5c65c8d3');

-- Each page under /use-cases/ describes the use case and the proposals that cover it, so these proposals
-- have the page of the use case they cover.
update public.proposals e set page_url = u.page_url
  from public.proposal_use_cases l
  join public.use_cases u on u.id = l.use_case_id
 where l.proposal_id = e.id and e.author_name = 'MIRA' and u.page_url is not null;

-- Versions and the log ----------------------------------------------------------------------------------

select private.proposals_page_keep_version(e.id, null, 1, true)
  from public.proposals e where e.author_name = 'MIRA' and e.stage = 'endorsed';
select private.proposals_page_keep_version(null, u.id, 1, true)
  from public.use_cases u where u.author_name = 'MIRA' and u.stage = 'endorsed';

insert into public.entry_stage_changes (proposal_id, use_case_id, from_stage, to_stage, reason, in_core)
select e.id, null, 'proposed', 'endorsed', 'Part of MIRA before the proposals page.', ps.in_core
  from public.proposals e left join public.proposal_schema ps on ps.proposal_id = e.id
 where e.author_name = 'MIRA' and e.stage = 'endorsed'
union all
select null, u.id, 'proposed', 'endorsed', 'Part of MIRA before the proposals page.', null
  from public.use_cases u where u.author_name = 'MIRA' and u.stage = 'endorsed';
