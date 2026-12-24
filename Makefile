# Build, test, pack and install. Needs: glib-compile-schemas, msgfmt, xgettext,
# gnome-extensions (GNOME Shell 51) and gjs (tests). fmt, lint and check also need Bun 1.5+.

UUID := ai-usage-limits@mgyugcha.com
DOMAIN := ai-usage-limits
SCHEMA_ID := org.gnome.shell.extensions.ai-usage-limits
SCHEMA_FILE := schemas/$(SCHEMA_ID).gschema.xml
PO_FILES := $(wildcard po/*.po)
DIST := dist
ZIP := $(DIST)/$(UUID).shell-extension.zip
GJS ?= gjs
BUN ?= bun

.PHONY: all schemas pot fmt lint check test test-es pack install uninstall clean

all: check

schemas: schemas/gschemas.compiled

schemas/gschemas.compiled: $(SCHEMA_FILE)
	glib-compile-schemas --strict schemas/

# Regenerates the template from the sources listed in po/POTFILES.
pot:
	xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ --package-name=$(DOMAIN) \
		--files-from=po/POTFILES --output=po/$(DOMAIN).pot

# Settings are in bunfig.toml. No packages are needed: both tools are built into Bun.
fmt:
	$(BUN) fmt

lint:
	$(BUN) lint --max-warnings 0
	$(BUN) fmt --check

check: schemas lint
	@for po in $(PO_FILES); do msgfmt --check --check-format -o /dev/null "$$po" || exit 1; done
	@$(MAKE) --no-print-directory test test-es

test:
	$(GJS) -m tests/run.js

# Checks the Spanish labels and rows with the catalog built from po/es.po. It runs in its own
# process: the other tests expect English. LANGUAGE needs a non-C locale (LANG) to take effect.
LOCALE_TEST := $(DIST)/locale-test
test-es:
	@mkdir -p $(LOCALE_TEST)/es/LC_MESSAGES
	msgfmt -o $(LOCALE_TEST)/es/LC_MESSAGES/$(DOMAIN).mo po/es.po
	LANGUAGE=es AI_USAGE_LIMITS_LOCALE=$(CURDIR)/$(LOCALE_TEST) $(GJS) -m tests/i18n-es.js

pack:
	@mkdir -p $(DIST)
	gnome-extensions pack --force \
		--extra-source=lib --extra-source=providers \
		--extra-source=helpers --extra-source=io --extra-source=ui \
		--extra-source=THIRD-PARTY-NOTICES.md --extra-source=LICENSE --extra-source=icons \
		--out-dir=$(DIST) .
	@echo "Packed $(ZIP)"

install: pack
	gnome-extensions install --force $(ZIP)

uninstall:
	gnome-extensions uninstall $(UUID)

clean:
	rm -rf $(DIST) schemas/gschemas.compiled
