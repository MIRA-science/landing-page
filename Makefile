all: schema

schema:
	$(MAKE) -C $@
	mkdir -p public
	cp index.html how-the-schema-works.html site.css schema/mira.ttl schema/mira.jsonld schema/mira.shacl public/
	cp -r schema/site public/schema
	cp -r blog public/
	cp -r library public/
	cp -r privacy public/
	cp -r seminars public/
	cp -r use-cases public/
	cp -r proposals public/
	cp -r entries public/

.PHONY: all schema
